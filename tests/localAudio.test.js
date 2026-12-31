import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioSession } from '../.runtime/src/audio.js';

test('GX10 control markers between turns do not interrupt playback', () => {
  const audio = new AudioSession();
  let plays = 0;
  audio.gain = {};
  audio.context = {
    currentTime: 0,
    createBuffer: () => ({ copyToChannel() {}, duration: 0.4 }),
    createBufferSource: () => ({ connect() {}, start() { plays++; }, stop() {} }),
  };
  const packet = { type: 'audio', epoch: 1, speech_id: 'a', audio_samples_end: 1,
    sample_rate: 24000, pcm_f32_base64: 'AAAAAA==' };
  audio.play(packet);
  audio.play({ type: 'end', epoch: 1, speech_id: 'a' });
  audio.play({ ...packet, speech_id: 'b', pcm_f32_base64: 'AA==' });
  audio.play({ ...packet, speech_id: 'b' });
  assert.equal(plays, 2);
});
import { localDelegation, voiceResult } from '../.runtime/shared/delegation.js';
test('GX10 preview routes only explicit tasks, never returns results to cloud', () => {
  const t = { status: 'preview', task_id: 1, goal: ' 联网搜索 ' };
  const item = localDelegation(t, 'gx10:test');
  assert.equal(item.instruction, '联网搜索');
  assert.equal(item.delegation.delegationId, '1');
  assert.equal(localDelegation({...t, status:'cancelled'}, 'gx10:test'), undefined);
  assert.equal(voiceResult({...item.delegation, status:'completed', result:'ok'}, 'gx10:test'), undefined);
});

test('native ASR: only session-bound final transcripts can enter Pi', async () => {
  const { nativeTranscript } = await import('../.runtime/shared/delegation.js');
  const session='gx10:asr:lab', turn_id='a'.repeat(32);
  const final={type:'transcript.final',turn_id,text:'不对，明天上海。'};
  assert.deepEqual(nativeTranscript(final,session),{instruction:final.text,delegation:{voiceSessionId:session,delegationId:turn_id}});
  for(const invalid of [{type:'text'},{type:'task'},{type:'transcript.delta'},{turn_id:''},{text:' '},{text:'长'.repeat(6001)}])
    assert.equal(nativeTranscript({...final,...invalid},session),undefined);
  assert.equal(nativeTranscript(final,'gx10:legacy'),undefined);
});
