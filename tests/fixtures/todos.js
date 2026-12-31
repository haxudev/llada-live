import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
export function todos() {
  const m = new McpServer({ name: 'test-todos', version: '1.0.0' });
  m.registerTool(
    'today',
    { description: 'Synthetic todos', inputSchema: z.object({ limit: z.number().int().min(1) }) },
    async () => ({ content: [{ type: 'text', text: '10:00 检查合成样例' }] }),
  );
  return m;
}
