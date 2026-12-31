import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

test(
  'UI Automation writes and verifies only a disposable blank Windows control',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const script = fileURLToPath(new URL('./fixtures/blank-editor.ps1', import.meta.url));
    const args = ['-NoProfile', '-NonInteractive', '-STA', '-File', script];
    const opts = { windowsHide: true, timeout: 16000 };
    const fixture = spawn('powershell.exe', args, opts);
    t.after(() => fixture.kill());
    const [handle] = await once(createInterface({ input: fixture.stdout }), 'line', {
      signal: AbortSignal.timeout(9000),
    });
    assert.match(handle, /^\d+$/);
    const { stdout } = await promisify(execFile)('powershell.exe', [...args, handle], opts);
    assert.match(stdout, /UIA_BLANK_EDITOR_WRITE_READBACK_AND_REFUSAL_OK/);
  },
);
