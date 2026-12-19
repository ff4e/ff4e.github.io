/**
 * The App Store assets' capture (`--store-capture JOB`): the game as the Apple TV shows it —
 * the AI tier, the colour grade, the room's size cap, the subtitles, the remote's legend and
 * the menus inside a TV's title-safe area — drawn into the host's `--offscreen WxH` window and
 * read back frame by frame, on a manual clock, with the sound the mixer makes in that time.
 * Driven by native/tvos/store-assets.mjs, which turns the frames into screenshots and an app
 * preview; nothing here is part of the game, and nothing in `src/` knows about it.
 *
 * Everything is deterministic: the clock is virtual (`__native.now` is replaced: every frame
 * is exactly 1000/fps ms of game time, however long it takes to draw), `Math.random` is
 * pinned, the mixer is the headless one moved by the game's own `soundTime`, and the store
 * is a throwaway file the job's progress is written into.
 *
 * A room is played as a player plays it: its recorded solution TYPED move by move through the
 * same key router the keyboard uses (`game.ts` `keyDown`/`keyUp`), each move pressed once the
 * fish is idle and the last one banked — as the smoke gate's player run types it — so the
 * legend, the active-fish badge, undo's availability and the dialogue are a live game's, not
 * a replay's. The input source stays the Siri Remote's, so the legend is in its glyphs.
 */
import { ROOMS } from '../../src/data/roomTable.js';
import { decodeMoves } from '../../src/core/solutionMoves.js';
import { Dir } from '../../src/core/dir.js';
import { cutscene, engine, undoHistory } from '../../src/app/gameState.js';
import { heldKeyState } from '../../src/app/movement.js';
import { ui } from '../../src/app/screenState.js';
import { solutionFor } from '../../src/rooms/index.js';
import { AI_MAP_H, AI_MAP_W } from '../../src/render/worldMapAi.js';
import { advance, enterRoom, initGame, keyDown, keyUp, roomReady, showMap } from './game.js';
import { ensureMapArt } from './mapScreen.js';
import type { NativeAiScreen } from './nativeAiScreen.js';
import { presentFrame } from './presentFrame.js';
import { initGrade } from './grade.js';
import { loadSubtitleAssets } from './roomSubtitles.js';
import { inputFrame, routeEvent, setLastInput } from './uiInput.js';
import { openOptions } from './menus.js';
import { initUiLayer, windowLayout } from './uiLayer.js';
import { simulateTvSafeArea } from './safeArea.js';
import { pinRandom } from './scene.js';
import { soundPoll } from './sound.js';
import { mixer } from './seams/audioEngine.js';
import { initNativeSettings } from './seams/playerSettings.js';

/** One capture: a room or the map, from `start` ms after it is up, `frames` frames at `fps`. */
export interface CaptureJob {
  readonly screen: 'room' | 'map';
  readonly room?: number;
  /** Type the room's recorded solution (default), or leave the fish alone. */
  readonly play?: boolean;
  /** Stop typing after this many moves. */
  readonly moves?: number;
  /** ms to wait after a move is banked before typing the next: a player's pace, not a machine's. */
  readonly gap?: number;
  readonly fps: number;
  /** ms of game time after the room is playable (or the map is up) when capture begins. */
  readonly start: number;
  readonly frames: number;
  /** Keep only every Nth frame (a contact sheet while choosing moments); 1 by default. */
  readonly every?: number;
  /** Remote events at ms after the room is up, e.g. `[2000, '+RemoteBack']`. */
  readonly events?: ReadonlyArray<readonly [number, string]>;
  /** Back skips KUFRIK's briefcase story as soon as it plays. */
  readonly skipStory?: boolean;
  readonly seed?: number;
  /** Raw RGBA frames appended here (`grabFrame`), and the sound as f32 mono at the mix rate. */
  readonly framesOut: string;
  readonly audioOut?: string;
}

/** Where the virtual clock starts, ms: past any real startup (`__native.now` counts from launch). */
const START_MS = 1e6;

const KEY_OF: Record<'little' | 'big', Record<number, string>> = {
  little: { [Dir.up]: 'KeyI', [Dir.down]: 'KeyK', [Dir.left]: 'KeyJ', [Dir.right]: 'KeyL' },
  big: { [Dir.up]: 'KeyW', [Dir.down]: 'KeyS', [Dir.left]: 'KeyA', [Dir.right]: 'KeyD' },
};

/** Run `job`; resolves with the process's exit code once the last frame is written. */
export function runCapture(target: NativeAiScreen, job: CaptureJob): Promise<number> {
  const dt = 1000 / job.fps;
  // A fixed start, not the wall clock's: the map's pulse and the hints' are phases of `now`,
  // so a start that varied with how long the boot took varied the picture. Later than any
  // boot, so a timer set before this is due at once.
  let clock = START_MS;
  (__native as { now: () => number }).now = () => clock;
  pinRandom(job.seed ?? 1);

  return new Promise<number>((resolve) => {
    const fail = (why: string): void => {
      console.error(`store capture: ${why}`);
      resolve(1);
    };
    const sol = job.screen === 'room' && job.play !== false ? solutionFor(ROOMS[(job.room ?? 1) - 1]!.jmeno) : null;
    const moves = sol?.known === 'ok' ? decodeMoves(sol.moves).slice(0, job.moves ?? Infinity) : [];
    let next = 0;
    let banked = -1;
    let from = '';
    let bankedAt = 0;
    let upAt: number | null = null;
    let frame = 0;
    let kept = 0;
    let story = false;
    const sound: Float32Array[] = [];
    const every = job.every ?? 1;
    const events = [...(job.events ?? [])].sort((a, b) => a[0] - b[0]);

    /** Type the next recorded move when the fish is idle and the last one is banked. */
    const type = (): void => {
      if (!engine || next >= moves.length) return;
      if (banked < 0) {
        if (undoHistory.length < 1) return; // the start point is banked on the first tick
        banked = undoHistory.length;
        from = engine.srecord;
      }
      if (undoHistory.length > banked) {
        next++;
        banked = undoHistory.length;
        from = engine.srecord;
        bankedAt = clock;
        if (next >= moves.length) return;
      }
      if (clock - bankedAt < (job.gap ?? 0)) return;
      if (heldKeyState() === 0 && engine.phase === 'idle' && engine.srecord === from) {
        const m = moves[next]!;
        const code = KEY_OF[m.which][m.dir]!;
        keyDown(code);
        keyUp(code);
      }
    };

    const loop = (): void => {
      (globalThis as Record<string, unknown>).__frame = (): void => {
        clock += dt;
        const now = clock;
        const up = job.screen === 'map' ? ui.screen === 'map' : roomReady() || (!!cutscene && ui.screen === 'room');
        if (up && upAt === null) upAt = now;
        if (job.skipStory && cutscene && !story) {
          story = true;
          routeEvent('+RemoteBack', now);
          routeEvent('-RemoteBack', now);
        }
        const since = upAt === null ? -1 : now - upAt;
        while (events.length && upAt !== null && since >= events[0]![0]) routeEvent(events.shift()![1], now);
        inputFrame(now);
        soundPoll();
        if (roomReady()) type();
        const capturing = upAt !== null && since >= job.start;
        if (capturing && !mixer.capturing) mixer.captureTo((pcm) => sound.push(pcm));
        const alpha = advance(dt); // the game's frame step, and the headless mixer's clock with it
        const shown = presentFrame(target, now, alpha);
        if (!capturing) return;
        if (!shown) return fail(`nothing on screen ${since.toFixed(0)} ms after it was up`);
        if (frame++ % every === 0) {
          __native.grabFrame(job.framesOut);
          kept++;
        }
        if (frame < job.frames) return;
        __native.grabFrame(null);
        mixer.captureTo(null);
        if (job.audioOut) writePcm(job.audioOut, sound);
        console.log(`store capture: ${kept} frames of ${__native.windowSize()?.slice(0, 2).join('×')} from ${(job.start / 1000).toFixed(2)} s` +
          (job.screen === 'room' ? `, ${next} of ${moves.length} moves typed` : ''));
        (globalThis as Record<string, unknown>).__frame = undefined;
        resolve(0);
      };
    };

    void (async () => {
      initGame({ verbose: false, demo: false, openCorner: () => openOptions() });
      initNativeSettings('en'); // the listing is English: the subtitles and the UI
      initGrade();
      await loadSubtitleAssets();
      setLastInput('remote'); // as a tvOS build starts: the legend in the Siri Remote's glyphs
      simulateTvSafeArea();
      await initUiLayer(windowLayout(AI_MAP_W, AI_MAP_H)?.picture);
      if (job.screen === 'map') {
        await ensureMapArt();
        showMap();
      } else {
        const num = job.room ?? 1;
        if (!ROOMS[num - 1]) return fail(`no room ${num}`);
        void enterRoom(num);
      }
      loop();
    })().catch((e: unknown) => fail(String(e)));
  });
}

function writePcm(path: string, parts: readonly Float32Array[]): void {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const all = new Float32Array(n);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  __native.writeFile(path, all.buffer);
}
