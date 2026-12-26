// The bridge the game sees as `window.ff4eDesktop` (src/platform/desktopHost.ts).
// Runs sandboxed: only `electron`'s renderer modules are available here.
const { contextBridge, ipcRenderer } = require('electron');

// The panel window is opened by the game and inherits this preload; it needs no bridge.
if (window.opener === null) {
  const config = ipcRenderer.sendSync('ff4e:config');
  contextBridge.exposeInMainWorld('ff4eDesktop', {
    panelDocked: config.panelDocked === true,
    setPanelVisible: (visible) => ipcRenderer.send('ff4e:panel-visible', visible === true),
    setContentSize: (size) => ipcRenderer.send('ff4e:content-size', size ?? null),
    quit: () => ipcRenderer.send('ff4e:quit'),
    onPanelEvent: (listener) => {
      ipcRenderer.on('ff4e:panel', (_e, event) => listener(event));
    },
  });
}
