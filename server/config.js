import { spawn } from 'node:child_process';

const required = (name, fallback) => process.env[name] || fallback;

export const config = {
  sshHost: required('LLADA_SSH_HOST', 'gx10'),
  remoteHost: required('LLADA_REMOTE_HOST', '127.0.0.1'),
  remotePort: Number(required('LLADA_REMOTE_PORT', '18884')),
  localPort: Number(required('LLADA_LOCAL_PORT', '8787')),
  tunnelPort: Number(required('LLADA_TUNNEL_PORT', '18885')),
  wakeTimeoutMs: 360_000,
  connectTimeoutMs: 30_000,
};

export function sshTunnelArgs({ localPort = config.tunnelPort } = {}) {
  return [
    '-N',
    '-T',
    '-o', 'BatchMode=yes',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-L', `127.0.0.1:${localPort}:${config.remoteHost}:${config.remotePort}`,
    config.sshHost,
  ];
}

export function startTunnel(localPort = config.tunnelPort) {
  const child = spawn('ssh', ['-v', ...sshTunnelArgs({ localPort })], {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });
  child.on('error', () => {});
  return { child, getStderr: () => stderr };
}
