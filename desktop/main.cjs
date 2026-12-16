// The desktop (Electron) shell: two windows, as the 1998 game had — the room, and the
// control panel beside it. What goes in them is the web game's (src/app/panelWindow.ts);
// this file owns only the operating-system side: the windows, their places, the menu, and
// the close that does not close.
const { app, BrowserWindow, Menu, ipcMain, protocol, screen, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const PANEL_W = 155;
const PANEL_H = 395;
const PANEL_FRAME = 'ff4e-panel';
const mac = process.platform === 'darwin';

// The built site: `dist/` beside this folder while developing, a resource once packaged.
// FF4E_DEV_URL points the shell at a running `npm run dev` instead.
const gameDir = app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, '..', 'dist');
const devUrl = process.env.FF4E_DEV_URL || null;

// The menus and the intro have a "click to start" for the browser's autoplay rule; a
// desktop app is allowed to play sound when it is started.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

// ---- settings --------------------------------------------------------------------
const settingsFile = () => path.join(app.getPath('userData'), 'desktop.json');
function loadSettings() {
  try {
    return { panelDocked: false, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch {
    return { panelDocked: false };
  }
}
let settings = { panelDocked: false };
function saveSettings() {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.error('could not save desktop settings:', e);
  }
}

// ---- serving the game ------------------------------------------------------------
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.txt': 'text/plain', '.wasm': 'application/wasm',
};

/**
 * Answer one app:// request from `gameDir`. A missing file is a 404, not a failed
 * request: the game's asset loader tells "absent" from "failed" by exactly that
 * (src/render/assetFetch.ts). Ranges are honoured for the movies.
 */
async function serve(request) {
  const url = new URL(request.url);
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(gameDir, rel);
  if (path.relative(gameDir, file).startsWith('..')) return new Response(null, { status: 403 });
  let st;
  try {
    st = await fs.promises.stat(file);
  } catch {
    return new Response(null, { status: 404 });
  }
  if (!st.isFile()) return new Response(null, { status: 404 });
  const headers = { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes' };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (range && (range[1] || range[2]) && st.size > 0) {
    const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${st.size}` } });
    const body = Readable.toWeb(fs.createReadStream(file, { start, end }));
    return new Response(body, { status: 206, headers: { ...headers, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${st.size}` } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { headers: { ...headers, 'content-length': String(st.size) } });
}

// ---- the two windows -------------------------------------------------------------
let roomWin = null;
let panelWin = null;
/** What the game last asked for (src/app/panelWindow.ts). */
let panelWanted = false;
let quitting = false;

/** The panel's size and place: the screen's top-right corner, as UMain.pas:256-257 put it. */
function panelGeometry() {
  const wa = screen.getPrimaryDisplay().workArea;
  const h = Math.round(Math.min(wa.height * 0.75, PANEL_H * 2));
  const w = Math.round((h * PANEL_W) / PANEL_H);
  return { wa, w, h };
}

function sendPanelEvent(event) {
  roomWin?.webContents.send('ff4e:panel', event);
}

function applyPanelVisibility() {
  if (!panelWin || panelWin.isDestroyed()) return;
  const show = panelWanted && roomWin && !roomWin.isMinimized() && roomWin.isVisible();
  if (show && !panelWin.isVisible()) panelWin.showInactive();
  else if (!show && panelWin.isVisible()) panelWin.hide();
}

function createRoomWindow() {
  const { wa, w: panelW } = panelGeometry();
  const margin = 24;
  // The room takes the screen left of the panel, centred in it (TRoom: poScreenCenter).
  const spaceW = wa.width - panelW - margin;
  const width = Math.min(1440, spaceW - 2 * margin);
  const height = Math.min(1000, wa.height - 2 * margin);
  roomWin = new BrowserWindow({
    width,
    height,
    x: wa.x + Math.round((spaceW - width) / 2),
    y: wa.y + Math.round((wa.height - height) / 2),
    minWidth: 640,
    minHeight: 480,
    title: 'Fish Fillets 4ever',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      // The game keeps time while its window is behind the panel or another app.
      backgroundThrottling: false,
    },
  });
  roomWin.once('ready-to-show', () => roomWin.show());

  const wc = roomWin.webContents;
  // The panel window is the game's own `window.open('', 'ff4e-panel')`. Anything else that
  // asks for a window is a link: the web goes to the browser, the game's own pages open here.
  wc.setWindowOpenHandler((details) => {
    if (details.frameName === PANEL_FRAME) {
      const { wa: area, w, h } = panelGeometry();
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: w,
          height: h,
          useContentSize: true,
          x: area.x + area.width - w,
          y: area.y,
          show: false,
          resizable: true,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          autoHideMenuBar: true,
          backgroundColor: '#000000',
          title: 'Control Panel',
          // Windows: an owned window — above the room, minimised with it, no taskbar button.
          ...(mac ? {} : { parent: roomWin, skipTaskbar: true }),
        },
      };
    }
    if (/^https?:/.test(details.url)) void shell.openExternal(details.url);
    else if (details.url.startsWith('app://')) return { action: 'allow' };
    return { action: 'deny' };
  });
  wc.on('did-create-window', (child, details) => {
    if (details.frameName !== PANEL_FRAME) return;
    panelWin = child;
    if (!mac) child.setMenu(null);
    if (mac) child.setAspectRatio(PANEL_W / PANEL_H);
    // Flush with the work area's right edge, frame included.
    const area = screen.getPrimaryDisplay().workArea;
    const b = child.getBounds();
    child.setPosition(area.x + area.width - b.width, area.y);
    // The original refused the close and minimised the panel instead (Uovl.pas:1035-1043).
    // This one hides it, gives the room the focus back, and lets the game know, so the menu
    // or the next room can bring it back.
    child.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      child.hide();
      roomWin?.focus();
      sendPanelEvent({ type: 'closed' });
    });
    child.on('closed', () => {
      if (panelWin === child) panelWin = null;
    });
    applyPanelVisibility();
  });

  for (const ev of ['minimize', 'restore', 'hide', 'show']) roomWin.on(ev, applyPanelVisibility);
  roomWin.on('enter-full-screen', () => sendPanelEvent({ type: 'fullscreen', value: true }));
  roomWin.on('leave-full-screen', () => sendPanelEvent({ type: 'fullscreen', value: false }));
  // Closing the room window ends the game: one window is the game, the other its panel.
  roomWin.on('close', () => {
    quitting = true;
  });
  roomWin.on('closed', () => {
    roomWin = null;
    app.quit();
  });

  void roomWin.loadURL(devUrl ?? 'app://ff4e/');
}

// ---- the menu --------------------------------------------------------------------
function buildMenu() {
  const panelItems = [
    {
      label: 'Show Control Panel',
      accelerator: 'CmdOrCtrl+Shift+P',
      click: () => sendPanelEvent({ type: 'show' }),
    },
    {
      label: 'Control Panel in Room Window',
      type: 'checkbox',
      checked: settings.panelDocked,
      accelerator: 'CmdOrCtrl+Shift+D',
      click: (item) => {
        settings.panelDocked = item.checked;
        saveSettings();
        sendPanelEvent({ type: 'docked', value: item.checked });
      },
    },
  ];
  const devItems = app.isPackaged ? [] : [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }];
  const template = [
    ...(mac ? [{ role: 'appMenu' }] : [{ label: 'Game', submenu: [{ role: 'quit', label: 'Exit' }] }]),
    { label: 'View', submenu: [...panelItems, { type: 'separator' }, { role: 'togglefullscreen' }, ...devItems] },
    ...(mac ? [{ role: 'windowMenu' }] : []),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- wiring ----------------------------------------------------------------------
ipcMain.on('ff4e:config', (e) => {
  e.returnValue = { panelDocked: settings.panelDocked };
});
ipcMain.on('ff4e:panel-visible', (e, visible) => {
  if (e.sender !== roomWin?.webContents) return;
  panelWanted = visible === true;
  applyPanelVisibility();
});

app.on('before-quit', () => {
  quitting = true;
});
app.on('window-all-closed', () => app.quit());

app.whenReady().then(() => {
  settings = loadSettings();
  protocol.handle('app', serve);
  buildMenu();
  createRoomWindow();
});
