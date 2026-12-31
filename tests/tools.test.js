import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, mkdir, symlink, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { Harness } from '../.runtime/server/agent/runtime.js';
import { filesystem, resolveSafe } from '../.runtime/server/tools/filesystem.js';
import { todos } from './fixtures/todos.js';
const ctx = { verifyAccess() {}, signal: new AbortController().signal, ask: async () => true };
async function directory(t) {
  const tmp = await mkdtemp(join(tmpdir(), 'llada-tool-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  return realpath(tmp);
}
function setup(t) {
  const h = new Harness({ db: ':memory:' });
  t.after(() => h.close());
  return h;
}
test('directory capability rejects traversal, absolute paths, metadata, links and system files', async (t) => {
  const tmp = await directory(t);
  const root = join(tmp, 'safe');
  await mkdir(root);
  await mkdir(join(tmp, 'other'));
  await symlink(join(tmp, 'other'), join(root, 'link'), 'junction');
  for (const bad of [
    '../other',
    'link',
    'link/a.txt',
    'x:stream',
    'CON.txt',
    'a./b',
    '.env',
    'C:\\temp',
    '/tmp',
    '../secret',
    'x/.ssh/id_rsa',
  ])
    await assert.rejects(resolveSafe(root, bad, bad !== 'link'));
});
test('file tool discovery, search, exact previews, revocation, stale overwrite and move', async (t) => {
  const root = await directory(t);
  const run = (name, args, ask = ctx.ask) =>
    filesystem(root)
      .find((x) => x.name === name)
      .run(args, { ...ctx, ask });
  const file = { path: 'a.md', content: 'example alpha' };
  await run('create_file', file, async () => false);
  await assert.rejects(readFile(join(root, file.path)));
  await run('create_file', file);
  await assert.rejects(run('create_file', file));
  assert.match((await run('search_content', { path: '.', query: 'alpha' })).text, /a.md:1/);
  assert.match((await run('search_files', { path: '.', query: '.md' })).text, /a.md/);
  assert.match((await run('get_file_info', file)).text, /bytes/);
  await assert.rejects(
    run('write_file', { ...file, content: 'new' }, async (a) => {
      assert.match(a.preview, /example alpha/);
      await writeFile(join(root, file.path), 'changed');
      return true;
    }),
  );
  await run('write_file', { ...file, content: '短' });
  await run('move_file', { path: 'a.md', destination: 'b.md' });
  assert.match((await run('read_file', { path: 'b.md' })).text, /短$/);
  assert.match((await run('list_directory', { path: '.' })).text, /b.md/);
  await assert.rejects(run('create_file', { path: 'run.exe', content: 'x' }));
});
test('manual registration rejects command shells and embedded HTTP secrets', async (t) => {
  const h = setup(t);
  for (const target of [
    'http://example.org/mcp',
    'https://example.org/a?token=fake',
    'https://test:test@example.org/mcp',
  ])
    assert.throws(() => h.hub.add({ name: 'e', type: 'http', target, args: [] }));
  assert.throws(() => h.hub.add({ name: 'e', type: 'stdio', target: 'cmd', args: [] }));
  await assert.rejects(h.act({ type: 'shell', code: 'x' }));
});
for (const transport of ['stdio', 'http'])
  test(`MCP ${transport}: discovery, opt-in, validation, per-call consent, result and disconnect`, async (t) => {
    const h = setup(t);
    const config = {
      name: 'todo',
      type: transport,
      target: process.execPath,
      args: [fileURLToPath(new URL('./fixtures/mcp.js', import.meta.url))],
    };
    if (transport === 'http') {
      const server = http.createServer(async (req, res) => {
        if (req.method !== 'POST') return res.writeHead(405).end();
        let body = '';
        for await (const b of req) body += b;
        const adapter = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        const service = todos();
        await service.connect(adapter);
        const response = await adapter.handleRequest(
          new Request('http://127.0.0.1/mcp', { method: 'POST', headers: req.headers, body }),
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(await response.text());
        await service.close();
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      t.after(() => server.close());
      config.target = `http://127.0.0.1:${server.address().port}/mcp`;
      config.args = [];
    }
    const id = await h.act({ type: 'register', config });
    await h.act({ type: 'connect', id });
    assert.equal(h.hub.list().find(s => s.id === id).tools[0].name, 'today');
    assert.equal(h.hub.tools().length, 0);
    await h.act({ type: 'toggle', id, tool: 'today', enabled: true });
    const [tool] = h.hub.tools();
    assert.match(tool.name, /^mcp_\w+_today$/);
    await assert.rejects(tool.run({ limit: -1 }, ctx));
    assert.match((await tool.run({ limit: 1 }, { ...ctx, ask: async () => false })).text, /拒绝/);
    assert.match((await tool.run({ limit: 1 }, ctx)).text, /合成样例/);
    await h.act({ type: 'disconnect', id });
    await assert.rejects(tool.run({ limit: 1 }, ctx));
    await h.act({ type: 'remove', id });
    assert.deepEqual(h.hub.list().map(s => s.id), ['windows', 'nuc']);
  });
test('Windows MCP: gated applications, serial actions, no side effects when denied', async (t) => {
  const h = setup(t);
  await h.hub.connect('windows');
  assert.equal(h.hub.list()[0].tools.length, 9);
  assert.equal(h.hub.tools().length, 0);
  await h.act({ type: 'authorizeApp', app: '记事本', enabled: true });
  const tool = h.hub.tools().find((t) => t.name === 'windows_open_application');
  await assert.rejects(tool.run({ app: '计算器' }, ctx));
  let n = 0,
    peak = 0;
  const deny = async () => {
    n++;
    peak = Math.max(peak, n);
    await new Promise((r) => setTimeout(r, 25));
    n--;
    return false;
  };
  await Promise.all([1, 2].map(() => tool.run({ app: '记事本' }, { ...ctx, ask: deny })));
  assert.equal(peak, 1);
  await assert.rejects(h.act({ type: 'authorizeApp', app: 'PowerShell', enabled: true }));
});

