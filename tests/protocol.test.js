import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_MS, INPUT_BYTES, INPUT_SAMPLES, decodePcmBase64, parseMessage, startMessage } from '../server/protocol.js';
import { sshTunnelArgs } from '../server/config.js';

test('start message uses the required 400 ms full-duplex contract', () => {
  const message = JSON.parse(startMessage({ chunk_ms: 400 }));
  assert.equal(message.type, 'start');
  assert.equal(message.chunk_ms, 400);
  assert.equal(message.input_mode, 'mic');
  assert.equal(CHUNK_MS, 400);
  assert.equal(INPUT_SAMPLES, 6400);
  assert.equal(INPUT_BYTES, 25600);
});

test('binary audio and JSON control messages retain their types', () => {
  const audio = Buffer.alloc(INPUT_BYTES);
  assert.equal(parseMessage(audio, true).data, audio);
  assert.deepEqual(parseMessage(Buffer.from('{"type":"ready"}')), { type: 'ready' });
  assert.throws(() => parseMessage(Buffer.from('{}')), /无效消息/);
});

test('PCM decoder rejects malformed payloads', () => {
  const pcm = new Float32Array([0, 0.5, -0.5, 1]);
  const decoded = decodePcmBase64(Buffer.from(pcm.buffer).toString('base64'));
  assert.equal(decoded.byteLength, 16);
  assert.throws(() => decodePcmBase64('AA=='), /格式无效/);
});

test('SSH tunnel targets loopback on the model host without exposing a public port', () => {
  const args = sshTunnelArgs({ localPort: 18885 });
  const forward = args[args.indexOf('-L') + 1];
  assert.equal(forward, '127.0.0.1:18885:127.0.0.1:18884');
  assert.ok(args.includes('BatchMode=yes'));
  assert.ok(args.includes('ExitOnForwardFailure=yes'));
});

test('GX10 receives the desktop calendar and native delegation contract', () => {
  const msg = JSON.parse(startMessage());
  assert.equal(msg.delegation_mode, 'preview');
  assert.ok(msg.system_prompt.includes(Intl.DateTimeFormat().resolvedOptions().timeZone));
  assert.match(msg.system_prompt, /星期/);
  assert.match(msg.system_prompt, /<delegation>.+<\/delegation>/);
  assert.match(msg.system_prompt, /不要提前回答/);
});

test('native ASR start is not a duplex preview and has no delegation prompt',async()=>{
  const {nativeAsrStart}=await import('../server/protocol.js');
  assert.deepEqual(JSON.parse(nativeAsrStart()),{type:'start',chunk_ms:400,input_mode:'mic',delegation_mode:'native_asr'});
});
