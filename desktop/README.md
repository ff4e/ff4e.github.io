# Desktop app (Windows and macOS)

The web game in an [Electron](https://www.electronjs.org/) shell, laid out as the 1998 game was:
**two windows**, the room and its control panel. Aimed at a Steam release.

Its own npm package, so `npm ci` at the root, the web build and CI never download Electron.

## Commands

From the repo root:

    npm --prefix desktop ci                       # once: Electron + electron-builder
    npm run desktop:dist -- --mac                 # build + stage the site, package a .dmg/.zip
    npm run desktop:dist -- --win                 # ...an NSIS installer and an unpacked dir
    npm run desktop:dist -- --mac --dir           # unpacked only, the quickest check
    npm run desktop                               # run against an already staged dist/
    FF4E_DEV_URL=http://127.0.0.1:PORT/ npm run desktop   # run against `npm run dev`

Builds land in `desktop/release/`. Steam uploads a directory, so for Steam use the unpacked
output (`--dir`, or the `dir` target on Windows), not the installer. Nothing is signed: on
macOS set `CSC_IDENTITY_AUTO_DISCOVERY=false` to skip the signing attempt.

## The two windows

What the original did, from its source:

- The room window was centred. The panel (`TOvl`, caption "Ovládání", 155x395) went in the
  screen's top-right corner (UMain.pas:255-257). A fresh panel was created for each room.
- **Closing the panel did not close it.** `TOvl.FormCloseQuery` refused, minimised it and gave
  the room back the focus (Uovl.pas:1035-1043). It came back when the player restored it, or
  with the next room.
- Keys typed into either window drove the game.

What this app does:

- In a room, the panel is a window of its own at the top-right of the screen, at 1.25x its
  original size. You can resize it (it keeps the panel's shape) and move it, and it opens
  where you left it next time. The room window gets the whole width.
- **Closing the panel hides it.** It comes back with **View > Show Control Panel**
  (Ctrl/Cmd+Shift+P), or with the next room, as in the original.
- **View > Control Panel in Room Window** (Ctrl/Cmd+Shift+D) puts the panel beside the room,
  as the web game has it. The choice is kept between launches. Full screen does the same while
  it lasts, because a second window would be out of sight.
- **The room window takes the shape of what it shows**, as the original's did: it was sized to
  each room exactly (`ClientWidth:=BMScreen.Width`, URoom.pas:1390) and to 640x480 on the map.
  A resize keeps those proportions and sets how big the game is drawn, so there is no black
  margin. The next room keeps that size per cell and changes the window's shape instead,
  around the window's centre. A room too big for the screen at that size is drawn smaller,
  and the size you chose still applies to the next one. Docked or full screen, the window
  is any shape again.
- **Inside the room window the panel can be hidden** (full screen, or docked), as in the
  browser game: the small button at the top-right hides it and brings it back with a short
  slide, and so does **View > Show Control Panel**. While hidden, the room has the whole width.
  It stays hidden from room to room until you bring it back. Beside the room the panel is never
  drawn larger than 1.25x, the panel window's first size.
- On the map there is no panel window. The map's Options float over it, as on the web.
- Closing the room window quits the game, and so does the map's **EXIT** corner. Only this app
  shows the label on the AI map: elsewhere the game cannot quit, so it is painted out
  (`tools/lib/mapExit.mjs`).

How it is built: the game opens the panel window itself with `window.open`, so both windows
share one copy of the game. The panel's canvas is moved between them
(`src/app/panelWindow.ts`). The shell (`main.cjs`) only places, shows and hides the window, and
turns its close into a hide. `preload.cjs` is the bridge between them
(`src/platform/desktopHost.ts`). The site is served over `app://ff4e/` from the staged `dist/`,
answering a missing file with a real 404 (the asset loader relies on that) and honouring
ranges for the movies.

## How it is checked

- `tools/test-panel-window.mjs` (in `npm run test:ui`) covers the game's side in a browser, with
  a stand-in shell.
- The shell itself was driven with Playwright's Electron support, on macOS, against the dev
  server, the staged `dist/` and the packaged `--mac --dir` app. It checked both windows, keys
  and clicks in the panel window, the close and both ways back, docking, 404s, ranges and the
  intro movies. A second script checked that the window takes each room's and the map's
  shape, the room fills it, and a resize carries its scale to the next room. That script is not committed: it needs Electron, which CI does not install.

## Not done yet

- **Windows has not been run**, only written for: the panel is an owned window there (above
  the room, minimised with it, no taskbar button), and the menu bar shows on Alt.
- No code signing or notarisation, no Steamworks (achievements, cloud saves), and no Steam
  overlay testing (Electron usually needs `--in-process-gpu` for it).
- The room window's position is not remembered between launches (the panel's is).
