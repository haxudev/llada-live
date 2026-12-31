import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
export async function verify(win, runtime) {
  const image = await win.webContents.capturePage();
  writeFileSync(join(app.getAppPath(), '.runtime', 'smoke.png'), image.toPNG());
  await runtime.act({ type: 'model', model: 'local-demo' });
  await runtime.act({ type: 'submit', instruction: 'offline readiness' });
  const result = await new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const first = runtime.snapshot().tasks[0];
      if (first?.status === 'completed' || Date.now() - start > 3500) {
        clearInterval(timer);
        resolve(first?.status);
      }
    }, 60);
  });
  if (result !== 'completed') throw Error('Pi diagnostic failed');
  await runtime.hub.connect('windows');
  if (runtime.hub.list()[0].tools.length !== 9) throw Error('Desktop service discovery failed');
  console.log('LLaDA Live: SQLite, offline Pi loop, 9 Windows MCP tools OK');
}
