// Explicit GX10 integration test using synthetic speech; never opens the microphone.
// Requires `npm run build:agent` and research/synthetic-asr.ps1. No desktop or file tools.
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { localCall } from '../server/localCall.js';
import { nativeTranscript, speechText } from '../.runtime/shared/delegation.js';
import { Harness } from '../.runtime/server/agent/runtime.js';

const clips = JSON.parse(readFileSync(new URL('../.runtime/asr-lab.json', import.meta.url),'utf8').replace(/^\uFEFF/,''));
const abort = new AbortController();
const session = `gx10:asr:${crypto.randomUUID()}`;
const h = new Harness({db:':memory:',handsFree:true,timeoutMs:45000});
const overlap = process.argv.includes('--overlap');
const calendar = process.argv.includes('--calendar');
let relay, bad, ready, transcript, queued, samples = 0, ended, newTurn, peak = 0;
const send = obj => relay(Buffer.from(JSON.stringify(obj)), false);
async function until(test, timeout=60000) {
  const deadline=Date.now()+timeout;
  while (!test()) {
    if (bad || Date.now()>deadline) throw Error(bad || 'Timeout: '+test);
    await delay(50);
  }
}
function receive(data) {
  const m=JSON.parse(data);
  if (['task','text','error','asr.notice'].includes(m.type)) bad=m.message || `Unexpected ${m.type}`;
  if (m.type==='ready') ready=m;
  if (m.type==='transcript.final') {
    if (transcript && overlap && transcript.delegation.delegationId !== m.turn_id) {
      newTurn=m.turn_id;
      console.log('New transcript while Pi is still working:',m.text);
      return;
    }
    if (transcript) bad='duplicate final';
    transcript=nativeTranscript(m,session);
    console.log('transcript.final',m.text,m.asr_ms+'ms');
  }
  if (m.type==='agent_result_queued') queued=m.task_id;
  if (m.type==='audio_packet' && m.packet.type==='audio') {
    if (!queued) bad='Audio before Pi reply';
    const {speech_id,epoch,audio_samples_end,samples:n}=m.packet;
    const pcm=Buffer.from(m.packet.pcm_f32_base64,'base64');
    for(let i=0;i<pcm.length;i+=4) peak=Math.max(peak,Math.abs(pcm.readFloatLE(i)));
    samples+=n;
    send({type:'playback',speech_id,epoch,played_samples:audio_samples_end});
  }
  if (m.type==='speech_finished') ended=true;
}
try {
  if (process.argv.includes('--search')) await h.hub.connect('nuc');
  relay=localCall({readyState:1,send:receive},abort.signal,err=>{bad=err},true);
  await until(()=>ready,270000);
  assert.equal(ready.delegation_mode,'native_asr');
  console.log('GX10 native ASR ready');
  for (const i of (calendar ? [6] : process.argv.includes('--search') ? [0] : overlap ? [1] : [1,2,3])) {
    transcript=queued=ended=null; samples=0;
    async function speak(clip){
    const raw=Buffer.from(clip.pcm,'base64');
    const audio=new Float32Array((Math.ceil(raw.length/12800)+4)*6400);
    for(let n=0;n<raw.length/2;n++) audio[n]=raw.readInt16LE(2*n)/32768;
    for(let offset=0;offset<audio.byteLength;offset+=25600) {
      relay(Buffer.from(audio.buffer,offset,25600),true);
      await delay(400);
    }
    }
    await speak(clips[i]);
    await until(()=>transcript,12000);
    const id=await h.act({type:'submit',...transcript});
    if(overlap){ await speak(clips[2]); await until(()=>newTurn,12000); }
    await until(()=>['completed','failed'].includes(h.snapshot().tasks[0].status));
    const t=h.snapshot().tasks[0];
    assert.equal(t.id,id); assert.equal(t.status,'completed');
    console.log(t.turnKind,t.steps.filter(s=>s.kind==='tool').map(s=>s.title),t.result.slice(0,100));
    assert.equal(t.instruction,transcript.instruction);
    if(i===0) assert.ok(t.steps.some(s=>s.kind==='tool' && s.title.includes('web_search')));
    if(calendar) {
      assert.equal(t.evidence,'calendar');
      assert.match(t.result,/2027年2月6日.*丁未羊年/);
    }
    send({type:'agent_result',task_id:t.delegationId,text:speechText(t.result)});
    await until(()=>ended);
    assert.equal(queued,t.delegationId);assert.ok(samples>0);assert.ok(!bad,bad);
    assert.ok(peak>0.001); console.log('Talker samples',samples,'peak',peak); peak=0;
  }
} finally { abort.abort(); await h.close(); }
