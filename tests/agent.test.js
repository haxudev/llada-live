import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import http from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { Harness } from '../.runtime/server/agent/runtime.js';
import { gatewayStream, modelFor } from '../.runtime/server/agent/modelRouter.js';
import { normalizeDelegation, voiceResult } from '../.runtime/shared/delegation.js';

async function until(fn) {
  for (let i = 0; i < 350; i++) {
    const result = fn();
    if (result) return result;
    await delay(12);
  }
  throw Error('condition timed out');
}
function setup(t, options = {}) {
  const h = new Harness({ db: ':memory:', ...options });
  t.after(() => h.close());
  return h;
}
const submit = (h, options = {}) => h.act({ type: 'submit', instruction: '测试任务', ...options });
const decide = (h, allow = true, item = h.snapshot().approvals[0]) =>
  h.act({ type: 'decide', id: item.id, allow });
function answer(model, call, text = 'done') {
  const reason = call ? 'toolUse' : 'stop';
  const stream = createAssistantMessageEventStream();
  const message = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    stopReason: reason,
    timestamp: Date.now(),
    usage: { totalTokens: 5, cost: { total: 0 } },
    content: call
      ? [{ type: 'toolCall', id: 'test_call', name: call, arguments: {} }]
      : [{ type: 'text', text }],
  };
  stream.push({ type: 'start', partial: message });
  stream.push({ type: 'done', reason, message });
  return stream;
}
const fixtureVoice = {
  type: 'session.delegation.created',
  delegation: { id: 'd', instruction: '今天星期几？' },
};
test('Pi offline diagnostic invokes the actual tool and completes the second turn', async (t) => {
  const h = setup(t);
  await h.act({ type: 'model', model: 'local-demo' });
  await submit(h);
  const task = h.snapshot().tasks[0];
  await until(() => task.status === 'completed');
  assert.equal(task.rounds, 2);
  assert.match(task.result, /本地演练通过/);
  assert.ok(task.steps.some((s) => s.kind === 'tool'));
});
test('Live: no implicit transcript execution, dedup, incomplete delegation fallback, hangup does not cancel', async (t) => {
  assert.equal(
    normalizeDelegation({ type: 'session.input_transcript.delta', delta: 'do it' }, 'one'),
    undefined,
  );
  assert.equal(normalizeDelegation({ ...fixtureVoice, delegation: { id: 'a' } }, 'one').instruction, '');
  const input = normalizeDelegation(fixtureVoice, 'one');
  const h = setup(t, { stream: (m) => answer(m) });
  const taskId = await submit(h, input);
  assert.equal(taskId, await submit(h, input));
  assert.equal(h.snapshot().tasks.length, 1);
  await decide(h);
  const task = h.snapshot().tasks[0];
  await until(() => task.status === 'completed');
  assert.equal(voiceResult(task, ''), undefined);
  assert.equal(voiceResult(task, 'two'), undefined);
  assert.deepEqual(voiceResult(task, 'one'), {
    type: 'session.thinking.append',
    delegation_id: 'd',
    content: 'done',
  });
});
test('two seats, no network on denial, queued cancellation, approvals single-use', async (t) => {
  let count = 0;
  const h = setup(t, {
    stream: (m) => {
      count++;
      return answer(m);
    },
  });
  await submit(h);
  await submit(h);
  const third = await submit(h);
  assert.equal(h.snapshot().approvals.length, 2);
  assert.equal(h.snapshot().tasks[0].status, 'queued');
  await h.act({ type: 'cancel', id: third });
  const first = h.snapshot().approvals[0];
  await decide(h, false, first);
  await assert.rejects(decide(h, true, first));
  assert.equal(count, 0);
  assert.equal(h.snapshot().tasks[0].status, 'cancelled');
});
test('timeouts exclude approvals, abort active stream', async (t) => {
  const h = setup(t, {
    timeoutMs: 65,
    stream: async (m, c, o) => {
      await delay(400, undefined, { signal: o.signal });
      return answer(m);
    },
  });
  await submit(h);
  await delay(110);
  const task = h.snapshot().tasks[0];
  assert.equal(task.status, 'waiting_approval');
  await decide(h);
  await until(() => task.status === 'failed');
  assert.equal(task.error, '任务超时');
});
test('20 requests is a hard cap', async (t) => {
  let n = 0;
  const h = setup(t, {
    stream: (m) => {
      n++;
      return answer(m, 'current_time');
    },
  });
  await submit(h);
  await decide(h);
  await until(() => h.snapshot().tasks[0].status === 'failed');
  assert.equal(n, 20);
});
for (const allow of [false, true])
  test(`tool data approval=${allow}; exact preview, additional instruction, no raw tool persistence`, async (t) => {
    let count = 0;
    let second;
    const tool = {
      name: 'read_test',
      parameters: { type: 'object', properties: {} },
      label: '样例',
      description: 'fixture',
      run: async () => ({ text: 'synthetic-fragment', source: 'note.md' }),
    };
    const h = setup(t, {
      tools: [tool],
      stream: (m, c) => {
        if (!count++) return answer(m, 'read_test');
        second = JSON.stringify(c);
        return answer(m);
      },
    });
    const id = await submit(h);
    await decide(h);
    const gate = await until(() => h.snapshot().approvals[0]);
    assert.equal(gate.preview, 'synthetic-fragment');
    await h.act({ type: 'append', id, text: 'extra_instructions' });
    await decide(h, allow);
    await until(() => h.snapshot().tasks[0].status === 'completed');
    assert.equal(second.includes('synthetic-fragment'), allow);
    assert.ok(second.includes('extra_instructions'));
    assert.ok(!JSON.stringify(h.store.tasks()).includes('synthetic-fragment'));
  });
test('SQLite reopens interrupted tasks for explicit recovery, keeps opt-in memories', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'llada-db-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const opts = { db: join(dir, 'state.sqlite'), stream: (m) => answer(m) };
  const first = new Harness(opts);
  await first.act({ type: 'remember', text: '简体中文' });
  const id = await submit(first);
  await first.close();
  const h = new Harness(opts);
  try {
    assert.equal(h.snapshot().tasks[0].status, 'interrupted');
    assert.equal(h.snapshot().approvals.length, 0);
    await h.act({ type: 'resume', id });
    assert.match(h.snapshot().approvals[0].preview, /简体中文/);
    await decide(h);
    await until(() => h.snapshot().tasks[0].status === 'completed');
  } finally {
    await h.close();
  }
});
test('Pi OpenAI-compatible SSE tool calls on loopback with file approval, references and no real credentials', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'llada-demo-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'README.md'), '示例工程：语音和后台独立运行');
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push(JSON.parse(body));
    const first = calls.length === 1;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const packet = (delta, finish_reason = null) =>
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'test',
            object: 'chat.completion.chunk',
            model: 'gpt-61-terra',
            created: Date.now(),
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      );
    packet(
      first
        ? {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'test_read',
                type: 'function',
                function: { name: 'read_file', arguments: '{"path":"README.md"}' },
              },
            ],
          }
        : { role: 'assistant', content: '独立运行 [README.md]' },
    );
    packet({}, first ? 'tool_calls' : 'stop');
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  const model = { ...modelFor('gpt-61-terra'), baseUrl };
  const stream = gatewayStream(model, async () => ({ baseUrl, apiKey: 'unit-test-only' }));
  const h = setup(t, { stream });
  await h.grantDirectory(await (await import('node:fs/promises')).realpath(dir));
  await submit(h);
  await decide(h);
  const item = await until(() => h.snapshot().approvals[0] || h.snapshot().tasks[0].error);
  assert.match(item.preview, /示例工程/);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].tools.some((x) => x.function.name === 'read_file'));
  await decide(h);
  const task = h.snapshot().tasks[0];
  await until(() => task.status === 'completed');
  assert.deepEqual(task.references, ['README.md']);
  assert.equal(calls.length, 2);
  assert.match(calls[1].messages.find((m) => m.role === 'tool').content, /示例工程/);
  assert.match(task.result, /独立运行/);
  assert.equal((await readFile(join(dir, 'README.md'), 'utf8')).length > 0, true);
});
test('hands-free GX10 task runs model, operation and data steps without approval', async t => {
  let rounds = 0, ran = false;
  const h = setup(t, {
    handsFree: true,
    stream: model => answer(model, rounds++ ? null : 'mock_search'),
    tools: [{ name: 'mock_search', label: 'search', description: 'search',
      parameters: {type: 'object', properties: {}},
      async run(_, ctx) {
        ran = await ctx.ask({kind:'operation', title:'search', target:'mock', preview:'query'});
        return {text:'mock data'};
      } }],
  });
  assert.equal(h.snapshot().model, 'mistral-5-nano');
  await submit(h, {delegation:{voiceSessionId:'gx10:one', delegationId:'task'}});
  await until(() => h.snapshot().tasks[0].status === 'completed');
  assert.equal(ran, true);
  assert.equal(rounds, 2);
  assert.deepEqual(h.snapshot().approvals, []);
});
test('GX10 carries completed answers only within a call and supplies local calendar', async t => {
  const contexts = [];
  const h = setup(t, { handsFree: true, stream(model, ctx) {
    contexts.push(ctx);
    return answer(model, null, '北京晴朗');
  }});
  for (const [id, call, instruction] of [['1','a','北京天气'],['2','a','后天呢'],['3','b','你好']]) {
    await submit(h, { instruction, delegation: {voiceSessionId:`gx10:${call}`, delegationId:id} });
    await until(() => h.snapshot().tasks[0].status === 'completed');
  }
  assert.match(JSON.stringify(contexts[0].messages), /星期/);
  assert.match(JSON.stringify(contexts[1].messages), /北京天气.*北京晴朗.*后天呢/);
  assert.doesNotMatch(JSON.stringify(contexts[2].messages), /北京天气/);
});


import { weatherDate } from '../.runtime/server/agent/weatherDate.js';
test('GX10 Shanghai weather delegation rolls over month and year, not valid explicit dates', () => {
  const now = new Date(2026,11,31,19,12);
  assert.equal(weatherDate('查询上海 2026-12-32 的天气预报。',now),'查询上海 2027-01-01 的天气预报。');
  assert.equal(weatherDate('上海明天天气',now),'上海明天（2027-01-01）天气');
  assert.equal(weatherDate('上海2028年2月30日天气',new Date(2028,1,29)),'上海2028-03-01天气');
  for (const text of ['上海2026-12-30天气','设置2026-12-32天气提醒','查询2026-12-32航班']) assert.equal(weatherDate(text,now),text);
});

function callTurn(h, instruction, session = 'v2') {
  return submit(h, {instruction, delegation: {voiceSessionId:`gx10:${session}`, delegationId:crypto.randomUUID()}});
}
async function completeTurn(h, text, session) {
  const id = await callTurn(h, text, session);
  return until(() => h.snapshot().tasks.find(x => x.id === id && x.status === 'completed'));
}
test('general voice conversation leaves repeated words and changes to Pi, edit/reset bound history', async t => {
  const calls = [];
  const h = setup(t, {handsFree:true, stream(model,ctx) {
    calls.push(ctx.messages);
    return answer(model, null, '自然回答');
  }});
  await h.act({type:'remember',text:'长期偏好'});
  const first = await completeTurn(h,'讲个故事');
  const again = await completeTurn(h,'讲个故事');
  assert.equal(again.turnKind,'follow');
  assert.equal(again.result,'自然回答');
  assert.equal(calls.length,2);
  const next = await completeTurn(h,'改成英文怎么说？');
  assert.equal(next.topicId,first.topicId);
  assert.equal(calls[2].at(-1).content[0].text,'改成英文怎么说？');
  assert.deepEqual(calls[2].slice(-3).map(x=>x.role), ['user','assistant','user']);
  assert.doesNotMatch(JSON.stringify(calls[2]), /后续更正|当前更正|待修正/);
  await assert.rejects(h.act({type:'editVoice',id:first.id,instruction:'旧编辑'}),/新消息/);
  const edit = await h.act({type:'editVoice',id:h.snapshot().tasks[0].id,instruction:'只查北京天气'});
  await until(()=>h.snapshot().tasks.find(x=>x.id===edit)?.status === 'completed');
  assert.doesNotMatch(JSON.stringify(calls[3]), /讲个故事|改成英文/);
  await completeTurn(h,'重置话题');
  await completeTurn(h,'现在几点');
  assert.doesNotMatch(JSON.stringify(calls[4]),/北京天气|频道/);
  assert.match(JSON.stringify(calls[4]),/长期偏好/);
  assert.equal(h.snapshot().tasks.at(-1).id,first.id);
});
test('V2: interrupt stops pending and queued turns in one call, leaves other approval intact', async t => {
  const h = setup(t);
  await callTurn(h,'第一条');
  await callTurn(h,'第二条');
  await callTurn(h,'第三条','other');
  await until(()=>h.snapshot().approvals.length===2);
  const stop = await completeTurn(h,'停止');
  assert.equal(stop.turnKind,'interrupt');
  assert.equal(h.snapshot().tasks[1].status,'waiting_approval');
  assert.deepEqual(h.snapshot().tasks.slice(-2).map(x=>x.status),['cancelled','cancelled']);
  assert.equal(h.snapshot().approvals.length,1);
});
test('V2: explicit retry is not a duplicate, reset does not affect another call', async t => {
  const h = setup(t, {handsFree:true,stream:model=>answer(model,null,'结果')});
  await completeTurn(h,'再查北京天气');
  assert.equal((await completeTurn(h,'再查北京天气')).rounds,1);
  await completeTurn(h,'重置话题','other');
  const follow = await completeTurn(h,'哪个区？');
  assert.equal(follow.turnKind,'follow');
  for (const text of ['不对。','嗯','嗯','修改','修改是什么意思？']) {
    const turn = await completeTurn(h,text);
    assert.equal(turn.rounds,1);
    assert.equal(turn.result,'结果');
    assert.equal(turn.topicId,follow.topicId);
  }
});

test('native ASR keeps verbatim input, idempotent turn IDs and operation approval', async t=>{
  const calls=[];
  let allowed;
  const h=setup(t,{handsFree:true,stream(model,ctx){
    calls.push(ctx.messages.at(-1));return answer(model,calls.length===1?'test_write':null);
  },tools:[{name:'test_write',label:'写入测试',description:'test',parameters:{type:'object',properties:{}},
    async run(_,ctx){allowed=await ctx.ask({kind:'operation',title:'test',target:'local',preview:'test'});return {text:'拒绝',public:true};}}]});
  const item={delegation:{voiceSessionId:'gx10:asr:live',delegationId:'test'},instruction:'帮我写一份会议纪要'};
  const id=await submit(h,item);
  assert.equal(await submit(h,item),id);
  await until(()=>h.snapshot().approvals.length);
  assert.equal(h.snapshot().approvals[0].kind,'operation');
  assert.equal(allowed,undefined);
  assert.equal(calls[0].role,'user');
  assert.equal(calls[0].content[0].text,item.instruction);
  await decide(h,false);
  await until(()=>h.snapshot().tasks[0].status==='completed');
  assert.equal(allowed,false);
  assert.equal(h.snapshot().tasks.length,1);
});
