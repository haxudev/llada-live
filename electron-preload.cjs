const { contextBridge, ipcRenderer } = require('electron');
// Report the renderer's own readiness without granting general IPC access.
window.addEventListener('DOMContentLoaded', () => {
  const observer = new MutationObserver(() => {
    if (!document.querySelector('main .composer') || !document.querySelector('.connection:not(.down)'))
      return;
    observer.disconnect();
    requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('workbench:ready')));
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  });
});
contextBridge.exposeInMainWorld(
  'agent',
  Object.freeze({
    snapshot: () => ipcRenderer.invoke('agent:snapshot'),
    act: (command) => ipcRenderer.invoke('agent:act', command),
    voiceTicket: (local) => ipcRenderer.invoke('voice:ticket', local),
    delivered: (id) => ipcRenderer.send('voice:delivered', id),
    voiceState: (busy) => ipcRenderer.send('voice:state', busy),
    onHangup: (handler) => {
      const end = () => handler();
      ipcRenderer.on('voice:hangup', end);
      return () => ipcRenderer.removeListener('voice:hangup', end);
    },
    subscribe: (listener) => {
      const receive = (_event, value) => listener(value);
      ipcRenderer.on('agent:update', receive);
      return () => ipcRenderer.removeListener('agent:update', receive);
    },
  }),
);
