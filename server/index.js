import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createLiveProxy } from './liveProxy.js';

const types = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
};
async function serve(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const resource = req.url === '/' ? 'index.html' : req.url.slice(1);
  if (resource !== 'index.html' && resource !== 'audio-worklet.js' && !/^assets\/[\w-]+\.(js|css|svg|woff2)$/.test(resource))
    return res.writeHead(404).end();
  const data = await readFile(new URL('../dist/' + resource, import.meta.url)).catch(() => null);
  if (!data) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': types[resource.split('.').at(-1)], 'Content-Length': data.length });
  res.end(req.method === 'HEAD' ? undefined : data);
}
export async function startDesktopServer(options) {
  const proxy = createLiveProxy({ ...options, staticHandler: serve });
  await once(proxy.server, 'listening');
  return proxy;
}
