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

/**
 * The room window at the shape of what it shows (src/app/windowFit.ts), as the original sized
 * its room window to each room (URoom.pas:1390-1393). `content` is the native size the game
 * reported, or null for "any shape". `userScale` is CSS px per native px — the player's own
 * choice, made by resizing — and is kept from room to room, so a cell stays one size and the
 * window changes shape instead. Only where the screen cannot hold a room at that scale is the
 * room drawn smaller, and the choice is still there for the next one.
 */
let content = null;
let userScale = null;
/** The content size this file last set, to tell its own resizes from the player's. */
let fittedSize = null;
const MAX_FIRST_SCALE = 42 / 15; // the web game's cell ceiling (src/app/layout.ts, MAX_CELL_PX)

function contentRect() {
  const b = roomWin.getBounds();
  const c = roomWin.getContentBounds();
  return { frameW: b.width - c.width, frameH: b.height - c.height, c };
}

function fitRoomWindow() {
  if (!roomWin || roomWin.isDestroyed() || roomWin.isFullScreen()) return;
  if (!content) {
    roomWin.setAspectRatio(0);
    roomWin.setMinimumSize(640, 480);
    fittedSize = null;
    return;
  }
  const { w, h, extraW, extraH } = content;
  const { frameW, frameH, c } = contentRect();
  const wa = screen.getDisplayMatching(roomWin.getBounds()).workArea;
  const fitsScreen = Math.min((wa.width - frameW - extraW) / w, (wa.height - frameH - extraH) / h);
  if (userScale === null) {
    // The first size: the 800x600 envelope every room fits in, beside the panel, so the
    // largest room needs no shrinking — capped as the web game caps a cell.
    userScale = Math.min(MAX_FIRST_SCALE, (wa.width - panelGeometry().w - 3 * 24 - frameW - extraW) / 800, (wa.height - 48 - frameH - extraH) / 600);
  }
  const s = Math.max(0.25, Math.min(userScale, fitsScreen));
  const width = Math.round(w * s + extraW);
  const height = Math.round(h * s + extraH);
  // Around the window's own centre, kept on its screen.
  const x = Math.round(Math.min(Math.max(c.x + c.width / 2 - width / 2, wa.x), wa.x + wa.width - width - frameW));
  const y = Math.round(Math.min(Math.max(c.y + c.height / 2 - height / 2, wa.y), wa.y + wa.height - height - frameH));
  roomWin.setAspectRatio(w / h, { width: extraW, height: extraH });
  const minS = Math.min(1, fitsScreen);
  roomWin.setMinimumSize(Math.round(w * minS + extraW + frameW), Math.round(h * minS + extraH + frameH));
  fittedSize = { width, height };
  roomWin.setContentBounds({ x, y, width, height });
}

/** The player finished a resize: that size, per native px, is the scale from now on. */
function rememberUserScale() {
  if (!content || !roomWin || roomWin.isFullScreen()) return;
  const { c } = contentRect();
  if (fittedSize && Math.abs(c.width - fittedSize.width) <= 1 && Math.abs(c.height - fittedSize.height) <= 1) return;
  userScale = Math.max(0.25, (c.width - content.extraW) / content.w);
  fittedSize = { width: c.width, height: c.height };
}

/**
 * The panel's first size: 1.25x the original's 155x395, and never over half the screen's
 * height. The panel is a column of buttons, not a picture, so it does not grow with the room.
 */
const PANEL_FIRST_SCALE = 1.25;

/** The panel's size and place: the screen's top-right corner, as UMain.pas:256-257 put it. */
function panelGeometry() {
  const wa = screen.getPrimaryDisplay().workArea;
  const h = Math.round(Math.min(wa.height * 0.5, PANEL_H * PANEL_FIRST_SCALE));
  const w = Math.round((h * PANEL_W) / PANEL_H);
  return { wa, w, h };
}

/** Where the player last left the panel window, if that place is still on a screen. */
function savedPanelBounds() {
  const b = settings.panelBounds;
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width < 50 || b.height < 100) return null;
  const wa = screen.getDisplayMatching(b).workArea;
  const onScreen = b.x < wa.x + wa.width && b.x + b.width > wa.x && b.y < wa.y + wa.height && b.y + b.height > wa.y;
  return onScreen ? b : null;
}

let savePanelTimer = null;
/** Keep the panel window's size and place for the next launch (debounced: moves come in bursts). */
function rememberPanelBounds() {
  if (!panelWin || panelWin.isDestroyed()) return;
  clearTimeout(savePanelTimer);
  savePanelTimer = setTimeout(() => {
    if (!panelWin || panelWin.isDestroyed()) return;
    settings.panelBounds = panelWin.getBounds();
    saveSettings();
  }, 500);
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
  // The game can reload its own page (the fatal screen's Reload, GPU-loss recovery). The
  // panel window would outlive it with the old page's dead panel in it, and still shown:
  // take it down, so the new page's first room opens a fresh one.
  wc.on('did-start-navigation', (e) => {
    if (!e.isMainFrame || e.isSameDocument) return;
    panelWanted = false;
    if (panelWin && !panelWin.isDestroyed()) panelWin.destroy();
    panelWin = null;
  });
  wc.on('did-create-window', (child, details) => {
    if (details.frameName !== PANEL_FRAME) return;
    panelWin = child;
    if (!mac) child.setMenu(null);
    if (mac) child.setAspectRatio(PANEL_W / PANEL_H);
    child.setMinimumSize(Math.round(PANEL_W * 0.75), Math.round(PANEL_H * 0.75));
    const saved = savedPanelBounds();
    if (saved) child.setBounds(saved);
    else {
      // Flush with the work area's right edge, frame included.
      const area = screen.getPrimaryDisplay().workArea;
      const b = child.getBounds();
      child.setPosition(area.x + area.width - b.width, area.y);
    }
    child.on('resized', rememberPanelBounds);
    child.on('moved', rememberPanelBounds);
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
  roomWin.on('resized', rememberUserScale);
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
ipcMain.on('ff4e:content-size', (e, size) => {
  if (e.sender !== roomWin?.webContents) return;
  const ok = size && [size.w, size.h, size.extraW, size.extraH].every((n) => Number.isFinite(n) && n >= 0) && size.w > 0 && size.h > 0;
  content = ok ? { w: size.w, h: size.h, extraW: size.extraW, extraH: size.extraH } : null;
  fitRoomWindow();
});
ipcMain.on('ff4e:panel-visible', (e, visible) => {
  if (e.sender !== roomWin?.webContents) return;
  panelWanted = visible === true;
  applyPanelVisibility();
});

// The map's EXIT corner.
ipcMain.on('ff4e:quit', (e) => {
  if (e.sender === roomWin?.webContents) app.quit();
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
