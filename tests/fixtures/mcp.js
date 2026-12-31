import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { todos } from './todos.js';
await todos().connect(new StdioServerTransport());
