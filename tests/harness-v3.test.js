import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import sharp from 'sharp';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { Harness } from '../.runtime/server/agent/runtime.js';
import { calendarFact, planGrounding } from '../.runtime/server/agent/grounding.js';
import { gatewayUrl } from '../server/liveConfig.js';
import { startDesktopServer } from '../server/index.js';
import { speechText } from '../.runtime/shared/delegation.js';

const now = new Date(2027, 0, 1);
const turn = (h, instruction, session = 'one') =>
  h.act({
    type: 'submit',
    instruction,
    delegation: { voiceSessionId: 'gx10:asr:' + session, delegationId: crypto.randomUUID(), asrMs: 172 },
  });
async function until(check) {
  for (let i = 0; i < 500; i++) {
    const result = check();
    if (result) return result;
    await wait(10);
  }
  throw Error('timed out');
}
const approval = (h) => until(() => h.snapshot().approvals[0]);
const decide = async (h, allow) => h.act({ type: 'decide', id: (await approval(h)).id, allow });
const done = (h, id) =>
  until(() =>
    h.snapshot().tasks.find((x) => x.id === id && ['cancelled', 'failed', 'completed'].includes(x.status)),
  );
function reply(model, value) {
  const s = createAssistantMessageEventStream();
  const call = typeof value !== 'string';
  const reason = call ? 'toolUse' : 'stop';
  const message = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    stopReason: reason,
    timestamp: Date.now(),
    usage: { totalTokens: 5, cost: { total: 0 } },
    content: call
      ? value.map((prompt, i) => ({
          type: 'toolCall',
          name: 'generate_image',
          id: `call${i}`,
          arguments: { prompt },
        }))
      : [{ type: 'text', text: value }],
  };
  s.push({ type: 'start', partial: message });
  s.push({ type: 'done', reason, message });
  return s;
}
function setup(t, options = {}) {
  const h = new Harness({
    db: ':memory:',
    handsFree: true,
    stream: (model) => reply(model, '没有依据的回答'),
    ...options,
  });
  t.after(() => h.close());
  return h;
}
function search(run) {
  return {
    name: 'mcp_nuc_0_web_search',
    label: 'NUC · web_search',
    description: 'search',
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
    run,
  };
}
const hit = {
  text: JSON.stringify({
    results: [{ title: '资料', snippet: 'synthetic-snippet', url: 'https://weather.example/test' }],
  }),
  source: 'NUC',
};

test('V3: numeric and spoken Chinese years use Lunar New Year, not Jan 1 or the host ICU calendar', () => {
  for (const text of [
    '2027年是什么生肖',
    '二零二七不是羊年吗',
    '二〇二七年是猴年吗',
    '帮我做一张羊年新年的拜图',
  ]) {
    assert.match(calendarFact(text, now), /2027年2月6日.*丁未羊年.*丙午马年/);
  }
  assert.match(calendarFact('2027年2月5日农历', now), /丙午马年/);
  assert.match(calendarFact('二零二七年二月五日是什么生肖', now), /丙午马年/);
  assert.match(calendarFact('下一个羊年是哪年', new Date(2027, 3, 1)), /2039年/);
  assert.match(calendarFact('2027-02-06 农历', now), /丁未羊年正月初一/);
  assert.match(calendarFact('明天农历几号', new Date(2027, 1, 5)), /丁未羊年正月初一/);
  assert.match(calendarFact('2031年是羊年吗', now), /辛亥猪年/);
  assert.equal(calendarFact('2027年2月31日农历', now), undefined);
  assert.equal(planGrounding('帮我查一下本地文件', [], now).needSearch, false);
  assert.equal(planGrounding('不要联网，写一首关于天气的诗', [], now).needSearch, false);
  assert.equal(planGrounding('只写一段生图提示词，不要画图', [], now).image, false);
});

test('V3: challenged false answer is not recycled; calendar correction cannot be overwritten by model output', async (t) => {
  const contexts = [];
  const h = setup(t, {
    stream(model, ctx) {
      contexts.push(JSON.stringify(ctx));
      return reply(model, '2027年是猴年。');
    },
  });
  const old = await done(h, await turn(h, '新年是什么主题？'));
  assert.equal(old.evidence, 'model_only');
  const ack = await done(h, await turn(h, '嗯'));
  assert.ok(ack.backchannel);
  const fix = await done(h, await turn(h, '二零二七不是羊年吗'));
  assert.equal(fix.evidence, 'calendar');
  assert.match(fix.result, /丁未羊年/);
  const next = await done(h, await turn(h, '那二零二八年呢？'));
  assert.match(next.result, /戊申猴年/);
  assert.equal(old.review, 'superseded');
  assert.equal(contexts.length, 1);
  await done(h, await turn(h, '继续聊聊'));
  assert.doesNotMatch(contexts.at(-1), /2027年是猴年/);
  assert.match(contexts.at(-1), /丁未羊年/);
  assert.equal(h.store.tasks().find((task) => task.id === old.id).review, 'superseded');
});

test('V3: real-time search precedes inference; transcript is verbatim, sources compact, snippets not stored', async (t) => {
  const order = [];
  let context;
  const h = setup(t, {
    tools: [
      search(async (args) => {
        order.push(args.query);
        return hit;
      }),
    ],
    stream(model, ctx) {
      context = ctx;
      order.push('model');
      return reply(model, '有云。');
    },
  });
  const text = '明天上海天气怎么样';
  const task = await done(h, await turn(h, text));
  assert.deepEqual(order, [text, 'model']);
  assert.equal(context.messages.at(-1).content[0].text, text);
  assert.match(context.messages.at(-1).content[1].text, /synthetic-snippet/);
  assert.doesNotMatch(context.messages[0].content, /synthetic-snippet/);
  assert.equal(task.evidence, 'search');
  assert.ok(task.references.includes('weather.example'));
  assert.equal(task.asrMs, 172);
  assert.ok(task.steps.some((step) => step.elapsedMs >= 0));
  h.queuedSpeech(task.id);
  const saved = h.store.tasks();
  assert.ok(saved[0].queuedAt >= task.updatedAt);
  assert.doesNotMatch(JSON.stringify(saved), /synthetic-snippet/);
  const correction = await done(h, await turn(h, '二零二七是丁未年弘扬年啊怎么会不是呢你再查一下呢搜索一下'));
  assert.equal(correction.evidence, 'search');
  assert.match(correction.result, /丁未羊年/);
  assert.match(order.at(-1), /2027年 农历/);
});

test('V3: disconnected, empty, invalid or failed search never becomes a fabricated answer', async (t) => {
  for (const tool of [
    null,
    search(async () => ({ text: '{"results":[]}' })),
    search(async () => ({ text: 'not structured' })),
    search(async () => {
      throw Error('unavailable');
    }),
  ]) {
    let calls = 0;
    const h = setup(t, {
      tools: tool ? [tool] : [],
      stream(model) {
        calls++;
        return reply(model, '我查过了');
      },
    });
    const task = await done(h, await turn(h, '帮我搜索一下明天北京气温'));
    assert.equal(task.evidence, 'unverified');
    assert.equal(calls, 0);
    assert.match(task.result, /无法核实/);
  }
});

test('V3: disputed prior input needs confirmation before searching; declining never sends data', async (t) => {
  let count = 0;
  const h = setup(t, {
    tools: [
      search(async () => {
        count++;
        return hit;
      }),
    ],
  });
  const prior = await done(h, await turn(h, '第一个人造卫星是哪年发射的'));
  const id = await turn(h, '你确定吗？');
  const item = await approval(h);
  assert.equal(item.kind, 'searchContext');
  assert.equal(item.preview, prior.instruction);
  await decide(h, false);
  assert.equal((await done(h, id)).evidence, 'unverified');
  assert.equal(prior.review, 'disputed');
  assert.equal(count, 0);
});

test('V3: opt-in complex voice route preserves cloud approval and denial', async (t) => {
  let calls = 0;
  const h = setup(t, {
    stream(model) {
      calls++;
      return reply(model, 'hi');
    },
  });
  await h.act({ type: 'complexModel', model: 'gpt-63-astra' });
  assert.equal((await done(h, await turn(h, '你好'))).model, 'mistral-5-nano');
  const id = await turn(h, '请深度分析两种方案');
  assert.equal((await approval(h)).kind, 'model');
  await decide(h, false);
  assert.equal((await done(h, id)).status, 'cancelled');
  assert.equal(calls, 1);
});

async function imageLab(t, answer, invalid = false) {
  const directory = await mkdtemp(join(tmpdir(), 'llada-mai-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const png = await sharp({ create: { width: 16, height: 12, channels: 3, background: '#f00' } })
    .png()
    .toBuffer();
  const calls = [];
  const images = {
    directory,
    getConfig: async () => ({ apiKey: 'mock-only-key', baseUrl: gatewayUrl() }),
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return Response.json({
        data: [{ b64_json: (invalid ? Buffer.from('<svg/>') : png).toString('base64') }],
      });
    },
  };
  const h = setup(t, { images, stream: (model) => reply(model, answer) });
  return { h, calls };
}

test('V3: Pi MAI tool gates exact payload, charges once even on duplicate calls, saves a decodable private PNG', async (t) => {
  const { h, calls } = await imageLab(t, ['可爱的小羊，正红色背景', '第二次调用']);
  await h.act({ type: 'imageModel', model: 'MAI-Image-2.7' });
  const id = await turn(h, '帮我做一张2027羊年新年的拜图');
  const gate = await approval(h);
  assert.equal(gate.kind, 'image');
  assert.match(gate.preview, /丁未羊年/);
  assert.equal(calls.length, 0);
  await decide(h, true);
  const task = await done(h, id);
  assert.equal(task.status, 'completed');
  assert.equal(task.imageState, 'saved');
  assert.equal(task.rounds, 1);
  assert.deepEqual(task.image, { width: 16, height: 12 });
  assert.equal(calls.length, 1);
  const { url, opts } = calls[0];
  assert.equal(url, gatewayUrl() + '/images/generations');
  assert.equal(opts.redirect, 'error');
  assert.equal(opts.headers['x-api-key'], 'mock-only-key');
  const body = JSON.parse(opts.body);
  assert.equal(body.model, 'MAI-Image-2.7');
  assert.ok(gate.preview.endsWith(body.prompt));
  assert.equal(body.size, '768x768');
  assert.doesNotMatch(JSON.stringify(h.store.tasks()), /mock-only-key|正红色背景|b64_json/);
  assert.throws(() => h.generatedFile('../other'));
  const png = await readFile(h.generatedFile(id));
  assert.equal((await sharp(png).metadata()).format, 'png');
  const proxy = await startDesktopServer({
    sessionKey: 'test-only',
    imageFile: (key) => h.generatedFile(key),
  });
  t.after(() => proxy.close());
  const src = proxy.origin() + '/generated/' + id + '.png';
  assert.equal((await fetch(src)).status, 403);
  const headers = { 'x-llada-instance': 'test-only' };
  assert.deepEqual(Buffer.from(await (await fetch(src, { headers })).arrayBuffer()), png);
  assert.equal((await fetch(src.replace(id, crypto.randomUUID()), { headers })).status, 404);
});

test('V3: model-only image claim falls back to confirmation; denial and cancellation cannot charge', async (t) => {
  const { h, calls } = await imageLab(t, '我已生成，不需要工具');
  for (const cancel of [false, true]) {
    const id = await h.act({ type: 'submit', instruction: '帮我画一只猫' });
    const gate = await approval(h);
    assert.match(gate.target, /MAI-Image-2.7-Flash/);
    assert.match(gate.preview, /画一只猫/);
    if (cancel) await h.act({ type: 'cancel', id });
    else await decide(h, false);
    assert.equal((await done(h, id)).status, 'cancelled');
  }
  assert.equal(calls.length, 0);
});

test('V3: invalid MAI output is not delivered or retried, and conflicting zodiac is discarded', async (t) => {
  const { h, calls } = await imageLab(t, ['2027猴年拜年图'], true);
  const id = await turn(h, '帮我做一张2027羊年新年海报');
  assert.doesNotMatch((await approval(h)).preview, /猴年/);
  await decide(h, true);
  const task = await done(h, id);
  assert.equal(task.status, 'failed');
  assert.match(task.error, /核对网关用量/);
  assert.equal(calls.length, 1);
  assert.throws(() => h.generatedFile(id));
});

test('V3: spoken version excludes formatting and oversized answers', () => {
  assert.equal(speechText('**丁未羊年**，见[资料](https://example.org)。'), '丁未羊年，见资料。');
  assert.ok(speechText('很长的结果'.repeat(200)).length <= 300);
});

test('V3: restart after dispatch cannot reissue a charge; settings persist independently', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'llada-restore-image-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let sent = 0;
  const opts = {
    db: join(directory, 'tasks.sqlite'),
    handsFree: true,
    stream: (model) => reply(model, ['羊年贺卡']),
    images: {
      directory,
      getConfig: async () => ({ baseUrl: gatewayUrl(), apiKey: 'mock' }),
      fetchImpl: async (_url, { signal }) => {
        sent++;
        await wait(10000, undefined, { signal });
        throw Error('closed');
      },
    },
  };
  const first = new Harness(opts);
  let id;
  try {
    await first.act({ type: 'voiceModel', model: 'gpt-61-terra' });
    await first.act({ type: 'complexModel', model: 'gpt-63-astra' });
    await first.act({ type: 'imageModel', model: 'MAI-Image-2.7' });
    id = await first.act({ type: 'submit', instruction: '做一张新春贺卡' });
    const gate = await approval(first);
    assert.equal(gate.kind, 'image');
    await assert.rejects(first.act({ type: 'append', id, text: '换蓝色' }), /生图提示词已确定/);
    await decide(first, true);
    await until(() => sent);
    assert.equal(first.store.tasks()[0].imageState, 'submitted');
  } finally {
    await first.close();
  }
  const second = new Harness(opts);
  try {
    const snapshot = second.snapshot();
    assert.equal(snapshot.voiceModel, 'gpt-61-terra');
    assert.equal(snapshot.complexModel, 'gpt-63-astra');
    assert.equal(snapshot.imageModel, 'MAI-Image-2.7');
    assert.equal(snapshot.tasks[0].status, 'interrupted');
    await second.act({ type: 'resume', id });
    assert.equal((await done(second, id)).status, 'failed');
    assert.equal(second.snapshot().approvals.length, 0);
    assert.equal(sent, 1);
  } finally {
    await second.close();
  }
});

test('V3: unsupported claims of search do not become a spoken result', async (t) => {
  const h = setup(t, { stream: (model) => reply(model, '我刚查过了，是真的。') });
  const task = await done(h, await turn(h, '这是真的吗'));
  assert.equal(task.evidence, 'unverified');
  assert.doesNotMatch(task.result, /是真的/);
});
