// Hidden renderer smoke check: actual Talker PCM through AudioSession, no microphone or speaker.
import { app, BrowserWindow } from 'electron';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { localCall } from '../server/localCall.js';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const clip=JSON.parse(readFileSync(new URL('../.runtime/asr-lab.json',import.meta.url),'utf8').replace(/^\uFEFF/,''))[0];
const ac = new AbortController();
app.whenReady().then(async () => {
const watchdog = setTimeout(() => app.exit(1), 230000);
const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,autoplayPolicy:'no-user-gesture-required'}});
win.webContents.setAudioMuted(true);
let relay, ready=false, ended=false, error, total=0;
async function waitFor(condition,ms=30000){
  const deadline=Date.now()+ms;
  while(!condition()) {
    if(error || Date.now()>deadline)throw Error(error || 'timeout');
    await delay(60);
  }
}
const send=m=>relay(Buffer.from(JSON.stringify(m)),false);
function receive(data){
  const m=JSON.parse(data);
  if(m.type==='ready')ready=true;
  if(m.type==='error')error=m.message;
  if(m.type==='transcript.final')send({type:'agent_result',task_id:m.turn_id,text:'你好，我是你的语音助手。'});
  if(m.type==='speech_finished')ended=true;
  if(m.type==='audio_packet' && m.packet.type==='audio'){
    total+=m.packet.samples;
    win.webContents.executeJavaScript(`window.accept(${JSON.stringify(m.packet)})`).catch(e=>error=e.message);
  }
}
try {
  await win.loadFile(fileURLToPath(new URL('./web-audio-check.html',import.meta.url)));
  await win.webContents.executeJavaScript('window.initialize()');
  relay=localCall({readyState:1,send:receive},ac.signal,err=>error=err,true);
  await waitFor(()=>ready,180000);
  const bytes=Buffer.from(clip.pcm,'base64');
  const pcm=new Float32Array((Math.ceil(bytes.length/12800)+4)*6400);
  for(let i=0;i<bytes.length/2;i++)pcm[i]=bytes.readInt16LE(i*2)/32768;
  for(let i=0;i<pcm.byteLength;i+=25600){relay(Buffer.from(pcm.buffer,i,25600),true);await delay(400);}
  let status;
  const deadline=Date.now()+30000;
  do {
    await delay(40);
    status=await win.webContents.executeJavaScript('window.poll()');
    for(const ack of status.acks)send(ack);
    if(error || Date.now()>deadline)throw Error(error || 'renderer timeout');
  }while(!ended || status.played<total);
  assert.ok(total>0 && status.played===total && status.peak>0.001);
  console.log('Electron Web Audio:',status.state,'samples',status.played,'peak',status.peak);
} catch(e){console.error(e);process.exitCode=1;}
finally {clearTimeout(watchdog);ac.abort();win.destroy();app.exit(process.exitCode||0);}

}).catch(e=>{console.error(e);app.exit(1)});
