const DEFAULT_CONFIG_URL = 'http://192.168.20.50:8088/model-serve/PAID_MODEL.yaml';
const DEFAULT_GATEWAY = 'https://api.haxu.dev/openai/v1';
export function parseLiveConfig(text) {
  const apiKey = text.match(/^api_key:[ \t]*(?:&[\w-]+[ \t]+)?['"]?([^'"\s]+)['"]?[ \t]*\r?$/m)?.[1];
  const baseUrl = text.match(/openai_sdk:\s*\r?\n\s*base_url:\s*['"]?([^\s'"]+)/)?.[1];
  if (!apiKey || !baseUrl) throw Error('缺少网关配置');
  return { apiKey, baseUrl: baseUrl.replace(/\/+$/, '') };
}
export function gatewayUrl() {
  const base = (
    process.env.LLADA_OPENAI_BASE_URL ||
    (!process.env.LLADA_API_KEY && !process.env.LLADA_MODEL_CONFIG_URL && process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL) ||
    DEFAULT_GATEWAY
  ).replace(/\/+$/, '');
  const url = new URL(base);
  if (url.username || url.password || url.search || url.hash || url.protocol !== 'https:')
    throw Error('网关需要 HTTPS');
  return base;
}
/** @param {{signal?:AbortSignal}} [options] */
export async function loadLiveConfig({ signal } = {}) {
  const baseUrl = gatewayUrl();
  const key =
    process.env.LLADA_API_KEY ||
    (!process.env.LLADA_OPENAI_BASE_URL && !process.env.LLADA_MODEL_CONFIG_URL && process.env.OPENAI_BASE_URL && process.env.OPENAI_API_KEY);
  if (key) return { baseUrl, apiKey: key };
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch(process.env.LLADA_MODEL_CONFIG_URL || DEFAULT_CONFIG_URL, {
    redirect: 'error',
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (!response.ok) throw Error('无法读取模型配置');
  const config = parseLiveConfig(await response.text());
  if (config.baseUrl !== baseUrl) throw Error('网关与预期地址不符');
  return config;
}
