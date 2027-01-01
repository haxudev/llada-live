import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { Ajv } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { desktopApps, type McpConfig, type Service } from '../../shared/contracts.js';
import { check, refused, type Tool, type ToolContext } from '../tools/registry.js';
import { searchHits } from '../tools/search.js';
import type { Store } from '../storage/database.js';

const search: McpConfig = {
  name: 'NUC · SearXNG', type: 'http', target: 'http://192.168.20.50:18080/mcp/search', args: [],
};
async function searchKey() {
  if (process.env.NUC_SEARCH_KEY) return process.env.NUC_SEARCH_KEY;
  const response = await fetch('http://192.168.20.50:8088/model-serve/MODEL_SERVE.yaml', {
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error('NUC 配置不可用');
  const section = (await response.text()).split(/^  nuc:\s*$/m)[1]?.split(/^  \S/m)[0];
  const lan = section?.split(/^    lan_gateway:\s*$/m)[1]?.split(/^    \S/m)[0];
  const key = lan?.match(/^      api_key: (\S+)/m)?.[1];
  if (!key) throw Error('缺少 NUC 搜索配置');
  return key;
}
const desktop: McpConfig = {
  name: 'Windows Desktop',
  type: 'stdio',
  target: '内置 · UI Automation',
  args: [],
};
const readOnly = new Set(['inspect_window', 'list_windows', 'find_element', 'verify_state']);
type Entry = { id: string; config: McpConfig };
type Discovered = Awaited<ReturnType<Client['listTools']>>['tools'][number];
type Connection = { client: Client; tools: Discovered[]; enabled: Set<string>; state: Service['state'] };

function validate(config: McpConfig) {
  if (config.type === 'http') {
    const url = new URL(config.target);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
    )
      throw Error('仅支持 HTTPS 或本机 HTTP，地址请勿携带凭据');
  } else if (
    !path.isAbsolute(config.target) ||
    (process.platform === 'win32' && !/^[a-z]:\\.+\.exe$/i.test(config.target)) ||
    /^(cmd|powershell|pwsh|bash|wsl|sh|cscript|wscript)(\.exe)?$/i.test(path.basename(config.target))
  ) {
    throw Error('请指定可信 MCP 可执行文件的绝对路径，不支持命令行外壳');
  }
}
export class Hub {
  private entries: Entry[];
  private links = new Map<string, Connection>();
  private failures = new Set<string>();
  apps = new Set<string>();
  private serial = Promise.resolve();
  constructor(
    private store: Store,
    private changed: () => void,
  ) {
    this.entries = [{ id: 'windows', config: desktop }, { id: 'nuc', config: search }, ...store.get<Entry[]>('mcp', [])];
  }
  list(): Service[] {
    return this.entries.map(({ id, config }) => {
      const link = this.links.get(id);
      return {
        ...config,
        id,
        state: link?.state ?? (this.failures.has(id) ? 'error' : 'off'),
        tools: (link?.tools ?? []).map((t) => ({
          name: t.name,
          description: t.description?.slice(0, 350) || '',
          enabled: link!.enabled.has(t.name),
        })),
      };
    });
  }
  add(config: McpConfig) {
    validate(config);
    const id = randomUUID();
    this.entries.push({ config, id });
    this.store.set('mcp', this.entries.slice(2));
    return id;
  }
  async remove(id: string) {
    if (id === 'windows' || id === 'nuc') throw Error('内置服务不可删除');
    await this.disconnect(id);
    this.entries = this.entries.filter((e) => e.id !== id);
    this.store.set('mcp', this.entries.slice(2));
  }
  async connect(id: string) {
    const config = this.entries.find((e) => e.id === id)?.config;
    if (!config || this.links.has(id)) throw Error('无效服务或服务已连接');
    const builtin = id === 'windows';
    if (!builtin && config !== search) validate(config);
    const client = new Client({ name: 'llada-live', version: '1.0.0' });
    const link: Connection = { client, tools: [], enabled: new Set(), state: 'connecting' };
    this.links.set(id, link);
    this.failures.delete(id);
    this.changed();
    client.onclose = () => {
      if (this.links.get(id) === link) {
        this.links.delete(id);
        this.failures.add(id);
        this.changed();
      }
    };
    try {
      const key = config === search ? await searchKey() : undefined;
      const transport =
        config.type === 'http'
          ? new StreamableHTTPClientTransport(new URL(config.target), {
              fetch: (url, init) => {
                const headers = new Headers(init?.headers);
                if (key) {
                  if (String(url) !== search.target) throw Error('搜索地址不匹配');
                  headers.set('Authorization', `Bearer ${key}`);
                }
                return fetch(url, { ...init, headers, redirect: 'error' });
              },
            })
          : new StdioClientTransport({
              command: builtin ? process.execPath : config.target,
              args: builtin
                ? [fileURLToPath(new URL('./windowsDesktop/index.js', import.meta.url))]
                : config.args,
              env: builtin ? { ELECTRON_RUN_AS_NODE: '1' } : undefined,
              stderr: 'ignore',
              maxBufferSize: 1024 * 1024,
            });
      const signal = AbortSignal.timeout(15000);
      await client.connect(transport, { signal });
      let cursor: string | undefined;
      do {
        const page = await client.listTools({ cursor }, { signal });
        link.tools.push(
          ...page.tools
            .filter(
              (t) => /^[a-zA-Z0-9_.-]{1,128}$/.test(t.name) && JSON.stringify(t.inputSchema).length < 12000,
            )
            .slice(0, 100 - link.tools.length),
        );
        cursor = page.nextCursor;
      } while (cursor && link.tools.length < 100);
      if (this.links.get(id) !== link) return;
      if (config === search) {
        link.tools = link.tools.filter(t => t.name === 'web_search');
        if (!link.tools.length) throw Error('搜索工具不可用');
        link.enabled.add('web_search');
      }
      if (builtin) for (const tool of link.tools) link.enabled.add(tool.name);
      link.state = 'ready';
      this.changed();
    } catch {
      if (this.links.get(id) === link) {
        this.links.delete(id);
        this.failures.add(id);
      }
      await client.close().catch(() => {});
      this.changed();
      throw Error('MCP 连接或工具发现失败，请检查服务和地址');
    }
  }
  toggle(id: string, name: string, on: boolean) {
    const link = this.links.get(id);
    if (!link?.tools.some((t) => t.name === name)) throw Error('工具不存在');
    if (on) link.enabled.add(name);
    else link.enabled.delete(name);
  }
  async disconnect(id: string) {
    const link = this.links.get(id);
    this.links.delete(id);
    this.failures.delete(id);
    if (link) await link.client.close().catch(() => {});
    this.changed();
  }
  async close() {
    await Promise.all([...this.links.keys()].map((id) => this.disconnect(id)));
  }
  private async exclusive<T>(run: () => Promise<T>) {
    const prior = this.serial;
    let release!: () => void;
    this.serial = new Promise<void>((r) => {
      release = r;
    });
    await prior;
    try {
      return await run();
    } finally {
      release();
    }
  }
  tools(): Tool[] {
    const tools: Tool[] = [];
    for (const [id, link] of this.links) {
      if (link.state !== 'ready') continue;
      const win = id === 'windows';
      if (win && !this.apps.size) continue;
      const service = this.entries.find((e) => e.id === id)!.config;
      for (const t of link.tools) {
        if (!link.enabled.has(t.name)) continue;
        const label = `${service.name} · ${t.name}`;
        const schema = structuredClone(t.inputSchema);
        if (win && schema.properties) schema.properties.app = { type: 'string', enum: [...this.apps] };
        const Validator = String(schema.$schema).includes('2020-12') ? Ajv2020 : Ajv;
        let validate;
        try {
          validate = new Validator({ strict: false, validateFormats: false }).compile(schema);
        } catch {
          throw Error('MCP schema 不兼容，请禁用该工具');
        }
        delete schema.$schema;
        const run = async (args: Record<string, unknown>, ctx: ToolContext) => {
          const guard = () => {
            check(ctx);
            if (this.links.get(id) !== link || !link.enabled.has(t.name))
              throw Error('服务已断开或工具已禁用');
            if (win && (!desktopApps.some((a) => a === args.app) || !this.apps.has(String(args.app))))
              throw Error('此应用未授权');
          };
          guard();
          if (!validate(args)) throw Error('工具参数错误');
          if (!win || !readOnly.has(t.name)) {
            const allowed = await ctx.ask({
              kind: 'operation',
              title: `执行 ${label}`,
              target: win ? String(args.app) : service.target,
              preview: JSON.stringify(args, null, 2),
            });
            if (!allowed) return refused;
          }
          guard();
          const result = await link.client.callTool(
            { name: t.name, arguments: args },
            { timeout: 30000, signal: ctx.signal },
          );
          guard();
          if (result.isError) throw Error('工具失败');
          const text =
            result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n') ||
            JSON.stringify(result.structuredContent ?? {});
          if (service === search) return { text: JSON.stringify({ results: searchHits(text) }), source: label };
          return { text: text.slice(0, 10000), source: label };
        };
        tools.push({
          label,
          name: `${win ? 'windows' : 'mcp_' + id.slice(0, 8)}_${win ? t.name : link.tools.indexOf(t) + '_' + t.name.replaceAll('.', '_').slice(0, 46)}`,
          description: t.description?.slice(0, 350) || t.name,
          parameters: schema,
          run: (params, ctx) => (win ? this.exclusive(() => run(params, ctx)) : run(params, ctx)),
        });
      }
    }
    return tools;
  }
}
