import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import type { AgentTask, ImageModel } from '../../shared/contracts.js';
import type { Ask } from '../security/permissionGate.js';
import { gatewayUrl, loadLiveConfig } from '../liveConfig.js';

// Only the shape documented by PAID_MODEL.yaml. No remote URL fetching or model-selected destinations.
const size = '768x768';
const maxBytes = 16 * 1024 * 1024;
const prices: Record<ImageModel, string> = {
  'MAI-Image-2.7-Flash': '文字输入 $1.75 / 输出 $10',
  'MAI-Image-2.7': '文字输入 $5 / 输出 $34',
};
export const imageDefinition = {
  name: 'generate_image',
  label: 'MAI · 生成图片',
  description:
    '生成一张图片并在工作台展示。仅在用户要求实际绘图时调用。prompt 为完整画面描述，保留指定文字，费用由用户单独确认。仅写提示词时不要调用。',
  parameters: {
    type: 'object',
    properties: { prompt: { type: 'string', minLength: 1, maxLength: 4000 } },
    required: ['prompt'],
    additionalProperties: false,
  },
};
export interface ImageOptions {
  directory: string;
  getConfig?: typeof loadLiveConfig;
  fetchImpl?: typeof fetch;
}
export function imagePath(directory: string, id: string) {
  return join(directory, `${z.uuid().parse(id)}.png`);
}

async function decode(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw Error('图片响应不可用');
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) {
      await reader.cancel();
      throw Error('图片响应太大');
    }
    chunks.push(value);
  }
  const encoded = JSON.parse(Buffer.concat(chunks).toString('utf8')).data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) throw Error('图片格式错误');
  const bytes = Buffer.from(encoded, 'base64');
  // Do not pass SVG, PDF or arbitrary provider content through to an Electron renderer.
  if (
    !(
      bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      bytes.readUInt16BE(0) === 0xffd8 ||
      (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    )
  )
    throw Error('不是受支持的位图');
  return sharp(bytes, { limitInputPixels: 4096 * 4096, failOn: 'warning' })
    .png()
    .toBuffer({ resolveWithObject: true });
}

export async function generateImage(
  t: AgentTask,
  prompt: string,
  options: ImageOptions,
  ask: Ask,
  signal: AbortSignal,
  note: (title: string) => void,
) {
  if (t.imageState || !t.imageModel) throw Error('不可重复生图');
  const model = t.imageModel;
  const base = gatewayUrl();
  const endpoint = `${base}/images/generations`;
  const additions = t.additions.length;
  const approved = await ask({
    kind: 'image',
    title: '确认付费生图 · 1 张',
    target: `${model} · ${size} · ${endpoint}`,
    preview: `参考价（每百万 tokens）：${prices[model]}，以网关实际计费为准。\n\n发送的完整提示词：\n${prompt}`,
  });
  signal.throwIfAborted();
  if (!approved) {
    t.imageState = 'denied';
    note('已拒绝生图，未发送请求');
    return;
  }
  await mkdir(options.directory, { recursive: true });
  const config = await (options.getConfig ?? loadLiveConfig)({ signal });
  if (config.baseUrl !== base || !config.apiKey) throw Error('生图网关配置错误');
  signal.throwIfAborted();
  if (t.additions.length !== additions) throw Error('任务指令已变更');
  // Persist the irreversible boundary BEFORE the HTTP request, including across crash/resume.
  t.imageState = 'submitted';
  note(`${model} · 已授权，正在生成`);
  const response = await (options.fetchImpl ?? fetch)(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(220000)]),
    headers: { 'Content-Type': 'application/json', 'x-api-key': config.apiKey },
    body: JSON.stringify({ model, prompt, size }),
  });
  const { data, info } = await decode(response);
  signal.throwIfAborted();
  await writeFile(imagePath(options.directory, t.id), data, { flag: 'wx', mode: 0o600 });
  t.image = { width: info.width, height: info.height };
  t.imageState = 'saved';
  t.evidence = 'image';
  note('图片已解码并保存');
}
