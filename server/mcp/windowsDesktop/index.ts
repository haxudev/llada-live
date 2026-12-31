import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import { desktopApps } from '../../../shared/contracts.js';

const server = new McpServer({ name: 'windows-desktop', version: '1.0.0' });
const script = fileURLToPath(new URL('../../../../server/mcp/windowsDesktop/ui.ps1', import.meta.url));
function invoke(payload: object, signal?: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const exe = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const child = spawn(exe, ['-NoProfile', '-NonInteractive', '-STA', '-File', script], {
      windowsHide: true,
      timeout: 20000,
      signal,
    });
    let data = '';
    child.stdout.setEncoding('utf8').on('data', (s) => {
      data += s;
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 && data.trim() ? resolve(data.trim()) : reject(Error('操作失败，请刷新控件后重试')),
    );
    child.stdin.end(JSON.stringify(payload));
  });
}
const app = { app: z.enum(desktopApps) };
const win = { ...app, window: z.string().regex(/^\d+$/) };
const el = { ...win, element: z.string().min(1).max(128) };
const definitions = {
  list_windows: ['列出所选应用的窗口和句柄。', app],
  open_application: ['打开指定应用的新窗口，随后使用 list_windows 查询。', app],
  inspect_window: ['读取指定窗口的可见控件、文本和 element ID。', win],
  find_element: ['在指定窗口按控件名称或类型查找。', { ...win, query: z.string().min(1).max(120) }],
  focus_window: ['聚焦指定应用窗口。', win],
  click_element: ['调用计算器按钮或文件资源管理器的导航按钮。', el],
  set_element_value: [
    '只在记事本空白文档写入草稿，不保存，回读核实。',
    { ...el, text: z.string().min(1).max(12000) },
  ],
  press_shortcut: [
    '向已确认前台窗口发送指定安全快捷键。',
    { ...win, key: z.enum(['Ctrl+A', 'Ctrl+F', 'Esc']) },
  ],
  verify_state: ['核验目标窗口中是否含指定文本。', { ...win, expected: z.string().min(1).max(1000) }],
} as const;
for (const [op, [description, shape]] of Object.entries(definitions)) {
  const schema = z.object(shape).strict();
  server.registerTool(op, { description, inputSchema: schema }, async (args, extra) => {
    const text = await invoke({ ...schema.parse(args), op }, extra.mcpReq.signal);
    return { content: [{ type: 'text' as const, text }] };
  });
}
await server.connect(new StdioServerTransport());
