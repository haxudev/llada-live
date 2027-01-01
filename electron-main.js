import { app, BrowserWindow, ipcMain, session, dialog, Notification, Menu, shell } from 'electron';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { startDesktopServer } from './server/index.js';
import { Harness } from './.runtime/server/agent/runtime.js';

let win,
  proxy,
  runtime,
  quitting = false,
  updateTimer,
  ticket;
const notices = new Map();
const smoke = process.argv.includes('--smoke');
if (smoke) app.setPath('userData', mkdtempSync(join(tmpdir(), 'llada-ui-')));
let readyTimer;
app.setAppUserModelId('dev.llada.live');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', focus);
  app
    .whenReady()
    .then(launch)
    .catch((e) => {
      console.error('Desktop startup failed:', e.code ?? e.name);
      if (smoke) return app.exit(1);
      dialog.showErrorBox('LLaDA Live', '启动失败，请检查构建、数据目录及本地监听权限。');
      app.quit();
    });
}
function focus() {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}
function publish() {
  if (quitting || updateTimer) return;
  updateTimer = setTimeout(() => {
    updateTimer = null;
    if (!quitting && win && !win.isDestroyed()) win.webContents.send('agent:update', runtime.snapshot());
  }, 65);
}
function notify(task) {
  if (!['completed', 'failed'].includes(task.status) || !Notification.isSupported()) return;
  const verb = task.status === 'completed' ? '任务已完成' : '任务未完成';
  const timer = setTimeout(
    () => {
      notices.delete(task.id);
      if (quitting) return;
      const notification = new Notification({
        title: `LLaDA Live · ${verb}`,
        body: '打开工作台查看详情',
        silent: true,
      });
      notification.on('click', focus);
      notification.show();
    },
    task.voiceSessionId ? 1800 : 100,
  );
  notices.set(task.id, timer);
}
async function confirm(title, message, detail) {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    title,
    message,
    detail,
    buttons: ['取消', '仅允许本次'],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}
async function launch() {
  Menu.setApplicationMenu(null);
  if (smoke)
    readyTimer = setTimeout(() => {
      console.error('Workbench readiness timed out');
      app.exit(1);
    }, 15000);
  const sessionKey = randomBytes(32).toString('hex');
  proxy = await startDesktopServer({
    sessionKey,
    imageFile: id => runtime.generatedFile(id),
    consumeTicket: (value, local) => {
      if (!ticket || ticket.local !== local || ticket.id !== value || ticket.expires < Date.now()) return false;
      ticket = null;
      return true;
    },
  });
  const origin = proxy.origin();
  const partition = session.fromPartition('llada-' + randomUUID());
  const local = (url) => url.startsWith(origin + '/') || url === origin.replace('http:', 'ws:') + '/api/live';
  partition.webRequest.onBeforeSendHeaders((details, callback) => {
    if (!local(details.url)) return callback({ cancel: true });
    callback({ requestHeaders: { ...details.requestHeaders, 'X-LLaDA-Instance': sessionKey } });
  });
  partition.setPermissionCheckHandler(
    (wc, perm, from, details) =>
      ticket?.expires > Date.now() &&
      wc === win?.webContents &&
      perm === 'media' &&
      (from === origin || from === origin + '/') &&
      details.mediaType === 'audio',
  );
  partition.setPermissionRequestHandler((wc, perm, cb, details) => {
    cb(
      ticket?.expires > Date.now() &&
        wc === win?.webContents &&
        perm === 'media' &&
        details.isMainFrame &&
        details.requestingUrl === origin + '/' &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === 'audio',
    );
  });
  runtime = new Harness({
    db: join(app.getPath('userData'), 'workbench.sqlite'),
    images: { directory: join(app.getPath('userData'), 'generated') },
    handsFree: true,
    changed: publish,
    done: notify,
  });
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 970,
    minHeight: 680,
    show: false,
    title: 'LLaDA Live',
    backgroundColor: '#f6f8fa',
    webPreferences: {
      session: partition,
      preload: join(app.getAppPath(), 'electron-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  const trusted = (e) =>
    !quitting &&
    e.sender === win.webContents &&
    e.senderFrame === win.webContents.mainFrame &&
    e.senderFrame.url === origin + '/';
  const handle = (name, handler) =>
    ipcMain.handle(name, (event, ...args) => {
      if (!trusted(event)) throw Error('请求来源无效');
      return handler(...args);
    });
  ipcMain.on('workbench:ready', async (event) => {
    if (!trusted(event)) return;
    console.log('LLaDA Live: React, isolated IPC and WebSocket ready on ' + origin);
    if (!smoke) return;
    clearTimeout(readyTimer);
    try {
      const { verify } = await import('./tests/fixtures/smoke.js');
      await verify(win, runtime);
      app.quit();
    } catch (error) {
      console.error('Smoke failure:', error.message);
      app.exit(1);
    }
  });
  handle('agent:snapshot', () => runtime.snapshot());
  handle('agent:act', async (command) => {
    if (command?.type === 'showImage') {
      shell.showItemInFolder(runtime.generatedFile(command.id));
      return;
    }
    if (command?.type === 'chooseRoot') {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: '授权本次运行可访问的资料目录',
        properties: ['openDirectory'],
      });
      if (!canceled) await runtime.grantDirectory(filePaths[0]);
      return;
    }
    if (command?.type === 'connect' && command.id !== 'windows') {
      const service = runtime.hub.list().find((s) => s.id === command.id);
      if (!service) return;
      if (
        !(await confirm(
          '连接 MCP 服务',
          service.type === 'stdio'
            ? '以当前用户权限启动本地程序，只连接你信任的服务。'
            : '向此地址发送 MCP 初始化与工具发现请求。',
          `${service.target}\n${JSON.stringify(service.args)}`,
        ))
      )
        return;
    }
    if (command?.type === 'authorizeApp' && command.enabled) {
      if (
        !(await confirm(
          '应用授权',
          '允许在本次运行中读取此应用的窗口和可见控件？',
          `${command.app} · 操作及向模型提供文本仍会单独确认。`,
        ))
      )
        return;
    }
    try {
      return await runtime.act(command);
    } catch (e) {
      throw Error(e.name === 'ZodError' ? '输入不符合要求' : e.message.slice(0, 120));
    }
  });
  handle('voice:ticket', async (choice) => {
    const local = choice === true;
    if (!local &&
      !(await confirm(
        '实时语音',
        '开启麦克风并连接 gpt-live-1.2？',
        '音频将发送到已配置的语音网关。参考费率 $0.05/分钟，最低 15 秒，通话上限 5 分钟，静音仍计时。后台模型另行确认。',
      ))
    )
      return null;
    if (local && runtime.hub.list().find(s => s.id === 'nuc')?.state !== 'ready') {
      await runtime.hub.connect('nuc').catch(() => console.warn('NUC 搜索连接失败'));
    }
    ticket = { local, id: randomUUID(), expires: Date.now() + 90000 };
    return ticket.id;
  });
  ipcMain.on('voice:delivered', (e, id) => {
    if (trusted(e)) {
      runtime.queuedSpeech(id);
      clearTimeout(notices.get(id));
      notices.delete(id);
    }
  });
  let calling = false,
    closeTimer;
  ipcMain.on('voice:state', (e, busy) => {
    if (!trusted(e)) return;
    calling = busy === true;
    if (!calling) {
      ticket = null;
      if (closeTimer) {
        clearTimeout(closeTimer);
        win.close();
      }
    }
  });
  win.on('close', (e) => {
    if (!calling || quitting) return;
    e.preventDefault();
    if (closeTimer) return;
    win.webContents.send('voice:hangup');
    closeTimer = setTimeout(() => {
      calling = false;
      if (!win.isDestroyed()) win.close();
    }, 16000);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('render-process-gone', () => app.quit());
  await win.loadURL(origin + '/');
  if (!smoke) focus();
}
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  clearTimeout(updateTimer);
  const deadline = setTimeout(() => app.exit(1), 5000);
  Promise.allSettled([runtime?.close(), proxy?.close()]).finally(() => {
    clearTimeout(deadline);
    app.quit();
  });
});
