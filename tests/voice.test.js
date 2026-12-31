import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { VoiceSession } from '../.runtime/src/services/voiceSession.js';
import { Harness } from '../.runtime/server/agent/runtime.js';

test('simulated microphone, data channel and WebRTC: proper start, delegated task, hangup, final usage, background result', async (t) => {
  const { diagnosticStream } = await import('../.runtime/server/agent/modelRouter.js');
  const tasks = new Harness({ stream: diagnosticStream, db: ':memory:' });
  t.after(() => tasks.close());
  let channel,
    socket,
    info,
    stopped = false,
    received = 0;
  const events = [];
  const track = {
    enabled: true,
    stop() {
      stopped = true;
    },
  };
  const replace = (name, value) => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, name, saved);
      else delete globalThis[name];
    });
  };
  replace('window', { setTimeout, agent: { voiceTicket: async () => 'mock-ticket', delivered() {} } });
  replace('location', { host: '127.0.0.1' });
  replace(
    'Audio',
    class {
      pause() {}
    },
  );
  replace('navigator', { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track] }) } });
  replace(
    'WebSocket',
    class {
      constructor() {
        socket = this;
      }
      close() {}
      send(v) {
        assert.equal(JSON.parse(v).ticket, 'mock-ticket');
      }
    },
  );
  replace(
    'RTCPeerConnection',
    class {
      iceGatheringState = 'complete';
      close() {}
      addTrack() {}
      createOffer() {
        return { sdp: 'mock-offer' };
      }
      setLocalDescription(v) {
        this.localDescription = v;
      }
      setRemoteDescription() {}
      createDataChannel(label) {
        assert.equal(label, 'oai-events');
        channel = {
          readyState: 'open',
          send(v) {
            events.push(JSON.parse(v));
          },
          close() {
            this.readyState = 'closed';
          },
        };
        return channel;
      }
    },
  );
  const emit = (body) => channel.onmessage({ data: JSON.stringify(body) });
  const live = new VoiceSession(
    (s) => {
      info = s;
    },
    () => {},
    (d) => {
      received++;
      void tasks.act({ type: 'submit', ...d });
    },
  );
  t.after(() => live.finish(''));
  await live.start();
  socket.onopen();
  await socket.onmessage({ data: JSON.stringify({ type: 'answer', sdp: 'mock', sessionId: 'voice' }) });
  assert.equal(track.enabled, false);
  emit({ type: 'session.started' });
  assert.equal(track.enabled, true);
  assert.equal(info.phase, 'active');
  live.mute();
  assert.equal(track.enabled, false);
  emit({ type: 'session.input_transcript.delta', delta: 'sensitive' });
  assert.equal(received, 0);
  const message = { type: 'session.delegation.created', delegation: { id: 'del', instruction: 'example' } };
  emit(message);
  emit(message);
  assert.equal(received, 1);
  assert.equal(live.deliver({ ...tasks.snapshot().tasks[0], status: 'completed', result: '合成摘要' }), true);
  assert.equal(events[0].type, 'session.thinking.append');
  live.stop();
  assert.equal(events[1].type, 'session.close');
  assert.equal(channel.readyState, 'open');
  emit({ type: 'session.closed', usage: { seconds: 21 } });
  assert.match(info.message, /21 秒/);
  assert.equal(channel.readyState, 'closed');
  assert.ok(stopped);
  assert.equal(tasks.snapshot().tasks[0].status, 'waiting_approval');
  await tasks.act({ type: 'decide', id: tasks.snapshot().approvals[0].id, allow: true });
  for (let i = 0; i < 100 && tasks.snapshot().tasks[0].status !== 'completed'; i++) await delay(10);
  assert.equal(tasks.snapshot().tasks[0].status, 'completed');
});

async function mockLocal(t, native = false) {
  const { AudioSession } = await import('../.runtime/src/audio.js');
  const sent = [], deferred = [];
  let socket, info;
  function mock(obj, key, value) {
    const saved = Object.getOwnPropertyDescriptor(obj,key);
    Object.defineProperty(obj,key,{value,configurable:true});
    t.after(()=> saved ? Object.defineProperty(obj,key,saved) : delete obj[key]);
  }
  mock(globalThis,'location',{host:'127.0.0.1'});
  mock(globalThis,'window',{setTimeout: (fn,ms)=>{ if (ms===1500) deferred.push(fn); }, agent:{voiceTicket:async()=> 'local', delivered(){}}});
  mock(globalThis,'Audio',class {});
  mock(AudioSession.prototype,'start',async()=>{});
  mock(globalThis,'WebSocket',class {
    static OPEN=1;
    readyState=1;
    constructor(){socket=this;}
    send(v){sent.push(JSON.parse(v));}
    close(){}
  });
  const lines=[], items=[];
  const v = new VoiceSession(x=>info=x,x=>lines.push(x),x=>items.push(x));
  await v.start(true,native);
  t.after(()=>v.finish(''));
  const receive = obj=>socket.onmessage({data:JSON.stringify(obj)});
  const ready = ()=>receive({type:'ready',agent_result:true,delegation_mode:native?'native_asr':'preview',system_prompt:{source:'custom'}});
  ready();
  return {v,items,lines,sent,receive,ready,deferred,get info(){return info;}};
}

test('V2 suppresses old results and retries across interruption and Thinker reset', async t => {
  const client=await mockLocal(t);
  const {v,receive,ready,sent,deferred}=client;
  const start = client.info.startedAt;
  const turn = (id,supersedes=false)=>{
    receive({type:'task',task:{task_id:id,status:'preview',goal:id}});
    return {voiceSessionId:v.session,delegationId:id,id,status:'completed',result:id,supersedes};
  };
  const old = turn('old');
  v.syncLocal([old]);
  receive({type:'agent_result_busy',task_id:'old'});
  const fix = {...turn('fix',true),turnKind:'interrupt'};
  v.syncLocal([fix,old]);
  deferred[0]();
  v.syncLocal([fix,old]);
  assert.deepEqual(sent.map(x=>x.task_id || x.type),['old','interrupt']);
  const reset = {...turn('reset',true),turnKind:'reset'};
  v.syncLocal([reset,fix,old]);
  assert.equal(client.info.resetting,true);
  ready();
  assert.equal(client.info.startedAt,start);
  assert.equal(client.info.resetting,false);
  v.syncLocal([turn('new'),reset,fix,old]);
  assert.deepEqual(sent.map(x=>x.task_id || x.type),['old','interrupt','reset_context','new']);
});

test('native voice ignores semantic tasks, emits raw speech once, and preserves each accepted reply across new speech', async t=>{
  const {v,items,lines,sent,receive}=await mockLocal(t,true);
  assert.match(v.session,/^gx10:asr:/);
  receive({type:'task',task:{status:'preview',task_id:'bad',goal:'查询错误的年份'}});
  receive({type:'text',text:'未经检查的回答'});
  assert.equal(items.length,0);
  assert.equal(lines.length,0);
  function turn(turn_id,text){
    receive({type:'speech.start',turn_id});
    receive({type:'speech.end',turn_id});
    receive({type:'transcript.delta',turn_id,text});
    for(let n=0;n<2;n++) receive({type:'transcript.final',turn_id,text,asr_ms:180});
    return {id:turn_id,...items.at(-1).delegation,status:'completed',result:'Pi '+text};
  }
  const a=turn('a'.repeat(32),'查询2027年');
  const b=turn('b'.repeat(32),'不对，我说的是2026年');
  assert.deepEqual(items.map(i=>i.instruction),['查询2027年','不对，我说的是2026年']);
  assert.equal(lines[1].speaker,'你');
  v.syncLocal([b,a]);
  v.syncLocal([b,a]);
  assert.deepEqual(sent,[a,b].map(t=>({type:'agent_result',task_id:t.id,text:t.result})));
  receive({type:'agent_result_queued',task_id:b.id});
  assert.equal(lines.at(-1).speaker,'Pi');
});

test('VAD edge or empty recognition does not lose a late reply or its retry',async t=>{
  const client=await mockLocal(t,true);
  const {v,receive,items,sent,deferred}=client;
  const turn_id='c'.repeat(32);
  receive({type:'speech.start',turn_id});
  receive({type:'transcript.final',turn_id,text:'明天天气'});
  receive({type:'speech.start',turn_id:'d'.repeat(32)});
  const task={id:'task',status:'completed',...items[0].delegation,result:'天气结果'};
  v.syncLocal([task]);
  receive({type:'agent_result_busy',task_id:turn_id});
  receive({type:'speech.start',turn_id:'e'.repeat(32)});
  receive({type:'asr.notice',message:''});
  deferred[0]();
  assert.equal(sent.length,2);
  receive({type:'agent_result_queued',task_id:turn_id});
  assert.equal(client.info.queuedSpeech,1);
  assert.equal(client.info.playedSpeech ?? 0,0);
  v.local.onControl({type:'playback',speech_id:'reply1',played_samples:1920});
  v.local.onControl({type:'playback',speech_id:'reply1',played_samples:3840});
  assert.equal(client.info.playedSpeech,1);
});
