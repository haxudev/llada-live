import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createLiveProxy } from '../server/liveProxy.js';
import { parseLiveConfig } from '../server/liveConfig.js';
const key = 'local-test-only';
async function fixture(t, options = {}) {
  const proxy = createLiveProxy({
    sessionKey: key,
    getConfig: () => ({ apiKey: 'test', baseUrl: 'https://mock.invalid/v1' }),
    consumeTicket: (v) => v === 'permit',
    fetchImpl: () => {
      throw Error('No live calls');
    },
    ...options,
  });
  t.after(() => proxy.close());
  await once(proxy.server, 'listening');
  const origin = proxy.origin();
  const connect = (token = key, from = origin) =>
    new WebSocket(origin.replace('http', 'ws') + '/api/live', {
      headers: { 'x-llada-instance': token, Origin: from },
    });
  return { origin, connect };
}
async function exchange(ws, data) {
  const received = once(ws, 'message');
  ws.send(JSON.stringify(data));
  return JSON.parse((await received)[0]);
}
test('reads nested gateway auth with a synthetic key', () => {
  assert.deepEqual(
    parseLiveConfig(
      'api_key: &paid_key test-secret\nauth:\n  openai_sdk:\n    base_url: https://mock.invalid/v1/\n',
    ),
    { apiKey: 'test-secret', baseUrl: 'https://mock.invalid/v1' },
  );
  assert.throws(() => parseLiveConfig('api_key: x'));
});
test('desktop health, single response, secret and same-origin handshake, probe is free', async (t) => {
  let requests = 0;
  const { origin, connect } = await fixture(t, {
    staticHandler: async (_, res) => {
      await Promise.resolve();
      res.end('page');
    },
    getConfig: () => {
      requests++;
      throw Error();
    },
  });
  assert.equal((await fetch(origin)).status, 403);
  const r = await fetch(origin, { headers: { 'x-llada-instance': key } });
  assert.equal(await r.text(), 'page');
  assert.ok(!r.headers.get('content-security-policy').includes('unsafe-eval'));
  assert.equal((await (await fetch(origin + '/api/health')).json()).protocol, 'webrtc');
  await assert.rejects(once(connect('bad'), 'open'), /403/);
  await assert.rejects(once(connect(key, 'https://invalid.test'), 'open'), /403/);
  const ws = connect();
  await once(ws, 'open');
  assert.deepEqual(await exchange(ws, { type: 'probe' }), { type: 'ready' });
  assert.equal((await exchange(ws, { type: 'offer', sdp: 'sdp' })).type, 'error');
  assert.equal(requests, 0);
});
test('Live sends one bounded offer with client delegation and never returns the key', async (t) => {
  let calls = 0;
  const { connect } = await fixture(t, {
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'https://mock.invalid/v1/live/sessions');
      assert.equal(options.headers['x-api-key'], 'test');
      const body = JSON.parse(options.body);
      assert.equal(body.session.model, 'gpt-live-1.2');
      assert.equal(body.session.delegation.type, 'client');
      assert.deepEqual(body.transport, { sdp: 'offer', type: 'webrtc' });
      assert.equal(body.max_duration_seconds, 300);
      return Response.json({ session: { id: 'voice1' }, transport: { sdp: 'answer' } });
    },
  });
  const ws = connect();
  await once(ws, 'open');
  const offer = { type: 'offer', ticket: 'permit', sdp: 'offer', maxDurationSeconds: 4000 };
  assert.deepEqual(await exchange(ws, offer), { type: 'answer', sdp: 'answer', sessionId: 'voice1' });
  assert.equal((await exchange(ws, offer)).type, 'error');
  assert.equal(calls, 1);
});
test('disconnect cancels outstanding config and never dispatches a delayed offer', async (t) => {
  let release,
    start,
    count = 0;
  const ready = new Promise((r) => {
    start = r;
  });
  const { connect } = await fixture(t, {
    getConfig: () =>
      new Promise((r) => {
        release = r;
        start();
      }),
    fetchImpl: () => {
      count++;
    },
  });
  const ws = connect();
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'offer', ticket: 'permit', sdp: 'abc' }));
  await ready;
  ws.close();
  await once(ws, 'close');
  const next = connect();
  await once(next, 'open');
  release({ apiKey: 'test', baseUrl: 'https://mock.invalid/v1' });
  assert.equal((await exchange(next, { type: 'probe' })).type, 'ready');
  assert.equal(count, 0);
});
