/**
 * The deterministic, DOM-free core of the game loop (URoom.pas gstav/gfaze state
 * machine): the per-move push/turn, the per-tick phase advance (move/fall/turn/
 * exit/cork), the room `prog()` run with its scalar sync, and the win hooks
 * (fish-exit -> triggerWin, gspec=9 push-out -> triggerWin, script onWin, the
 * auto-return countdown). BOTH the browser host (`src/app/main.ts`) and the
 * headless solutions harness drive this one module so a physics/script regression
 * shows up identically in the game and in the test net.
 *
 * All side effects (sound, DOM, restart, the KAJUTA1 wall-shove) are injected via
 * `EngineHooks`; the engine itself only mutates `Room`/`Script` and its own phase
 * state, so it runs unchanged under Node with no browser.
 */
import { Dir } from './dir.js';
import { Room } from './room.js';
import type { RoomScript, Script } from './script.js';
import { exitCheer } from './ambient.js';
import { moveChar, pushOutMarker } from './record.js';
import type { RecordStep } from './record.js';

export type Which = 'little' | 'big';
export type Phase = 'idle' | 'move' | 'fall' | 'turn' | 'exit' | 'cork' | 'kuk';

// Animation frame budgets (URoom.pas fazi_*). Shared with the renderer via main.ts.
export const MOVE_FRAMES = 3; // stav_vlevo/nahoru: fazi_vlevo = fazi_nahoru = 3 ticks/cell
export const FALL_FRAMES = 1; // stav_padani: fazi_padani = 1 tick/cell
export const TURN_FRAMES = 3; // stav_otocka: fazi_otocky = 3 ticks
export const KUK_FRAMES = 2; // stav_kuk: fazi_kuk = 2 ticks (peek-at-player on switch/select)
export const FAZI_VEN_LR = { little: 6, big: 8 } as const;
export const FAZI_VEN_UD = { little: 2, big: 4 } as const;

/** Exit-slide length (fazi_ven) for a fish leaving through a given edge. */
export function exitFramesFor(which: Which, dir: number): number {
  return dir === Dir.left || dir === Dir.right ? FAZI_VEN_LR[which] : FAZI_VEN_UD[which];
}

export interface EngineHooks {
  /** random(n) -> 0..n-1 (host: Math.random; tests: seedable). */
  random: (n: number) => number;
  /** Landing thud (dopad 1 = soft, 2 = steel). */
  onLanding?: (kind: 1 | 2) => void;
  /** Play a cheer/effect by name; `which` is the speaker, not necessarily the exiting fish. */
  playSound?: (name: string, which?: Which) => void;
  /** A blocked player push (host: KAJUTA1 screen-shove / gspec latch). */
  onBlockedMove?: (which: Which, dir: number) => void;
  /** Win bookkeeping (host: mark solved, record score). `countdown` = auto-return ticks. */
  onWin?: (countdown: number) => void;
  /** The auto-return countdown reached 0 (host: return to the world map). */
  onReturnToMap?: () => void;
}

/**
 * The shared step-engine. One instance owns a `Room` (+ optional `Script`) and the
 * animated phase machine. Construct a fresh one per room build / per replay.
 */
export class StepEngine {
  phase: Phase = 'idle';
  animFrame = 0;
  activeAnimFish: Which = 'little';
  active: Which = 'little';
  exiting: { which: Which; dir: number } | null = null;
  exitFrames = 8; // stav_ven length for the fish currently exiting (fazi_ven)
  /** stav_ven for gspec=9: the room-level fazi_ven the exit-slide runs for
   *  (URoom.pas:24899). Which items go out is read off spec=9 at removal time. */
  corkExit: { total: number } | null = null;
  swim: { which: Which; tx: number; ty: number } | null = null;
  winCountdown = 0;
  /** Set once a win is triggered (fish exit / gspec=9 push-out / script onWin). The
   *  harness asserts this — `room.won` alone misses gspec=9 rooms, where the fish
   *  never leave and only the pushed item wins. */
  won = false;
  /** The move-command log (srecord); appended on each accepted move. */
  srecord = '';
  /** Count of decoded moves the engine rejected — a harness regression signal. */
  blocked = 0;
  /** Moves accepted live, by `press`. Unlike `srecord` it never counts a move a load or an
   *  undo re-applied, and an undo does not take one back (`roomVisit.ts` reads it). */
  presses = 0;
  /** jizda (Priprav, URoom.pas:26169): ticks of continuous, unobstructed movement. It
   *  drives the move speed-up (holding a direction accelerates) and resets whenever the
   *  fish stops or is pushing an object. */
  jizda = 0;
  /** The ticks-per-cell locked in when the current move started, so the slide divisor
   *  never changes mid-cell (a jizda tier change 3->2->1 applies to the NEXT cell, not
   *  the one in flight — otherwise the fish jumps at the transition). */
  cellFrames = MOVE_FRAMES;

  /** Ticks-per-cell for the current move, from the jizda speed-up (URoom.pas:26176-26186):
   *  jizda 0..6 → 3, 7..10 → 2, 11+ → 1 — so a sustained hold accelerates 3→2→1. */
  moveFrames(): number {
    return this.jizda <= 6 ? MOVE_FRAMES : this.jizda <= 10 ? 2 : 1;
  }

  constructor(
    public room: Room,
    public script: Script | null,
    public def: RoomScript | null,
    private readonly hooks: EngineHooks,
  ) {}

  /** ToRecord (URoom.pas:1969): append an accepted move to the record log. */
  private recordMove(which: Which, dir: number): void {
    const ch = moveChar(which, dir);
    if (ch) this.srecord += ch;
  }

  /**
   * A player push (tryStep, URoom.pas ZaznamenejPrikaz). A horizontal press while
   * facing away first TURNS in place (stav_otocka, no cell); otherwise it starts a
   * move if the push is legal. Returns the resulting phase kind; a rejected push
   * increments `blocked` and fires the host's blocked-move hook (KAJUTA1 shove).
   */
  press(which: Which, dir: number): 'moving' | 'turning' | 'blocked' | 'busy' {
    const room = this.room;
    // DalsiPrikaz busy gate (URoom.pas:27002-27016): a fish command is dropped while
    // that fish is busy (mid-dialogue, turned to face the player). Not counted as a
    // blocked push — the command is simply never dispatched.
    if (room.busy[which] > 0) return 'busy';
    if ((dir === Dir.left && room.facingRight[which]) || (dir === Dir.right && !room.facingRight[which])) {
      this.phase = 'turn';
      this.animFrame = 0;
      this.activeAnimFish = which;
      this.recordMove(which, dir);
      this.presses++;
      return 'turning';
    }
    if (room.beginMoveFish(which, dir)) {
      this.phase = 'move';
      this.animFrame = 0;
      this.cellFrames = this.moveFrames(); // lock the speed tier for this cell
      this.activeAnimFish = which;
      this.recordMove(which, dir);
      this.presses++;
      return 'moving';
    }
    this.blocked++;
    this.hooks.onBlockedMove?.(which, dir);
    return 'blocked';
  }

  /**
   * stav_kuk (URoom.pas:24459 akce_switch / 24712 akce_set): the newly-active fish
   * briefly turns to face the player (tl_otocka[1], fazi_kuk = 2 ticks) after a switch
   * or select. Only starts from rest, so it never clobbers an in-flight animation; the
   * host suppresses it during recording/showmode/load (the original's `not (capturemode
   * or showmode)` guard). While it plays, the fish is not idle, so the next command is
   * deferred for those 2 ticks — matching the original's at-rest command dispatch.
   */
  startKuk(which: Which): void {
    this.active = which;
    if (this.phase !== 'idle') return;
    this.phase = 'kuk';
    this.animFrame = 0;
    this.activeAnimFish = which;
  }

  /** Live exits and instant replays hand control to the fish still in play. */
  private exitFish(which: Which): void {
    this.room.exitFish(which);
    const other: Which = which === 'little' ? 'big' : 'little';
    if (this.active === which && this.room.alive[other]) this.active = other;
  }

  /**
   * Apply one recorded move instantly (no animation): the same deterministic turn/
   * push/settle/exit logic as the live path, used for undo/load re-simulation.
   * Returns false if the move was blocked (so it isn't recorded).
   */
  applyMoveInstant(which: Which, dir: number): boolean {
    const room = this.room;
    if ((dir === Dir.left && room.facingRight[which]) || (dir === Dir.right && !room.facingRight[which])) {
      room.facingRight[which] = dir === Dir.right;
      this.recordMove(which, dir);
      return true;
    }
    if (!room.beginMoveFish(which, dir)) return false;
    room.commitMove();
    room.clearAllDirs();
    room.fallToRest(); // settle gravity fully, instantly
    const edge = room.gspec === 9 ? null : room.checkEdges();
    if (edge && !room.won) {
      this.exitFish(edge.which);
      if (edge.dir === Dir.left) room.facingRight[edge.which] = false;
      else if (edge.dir === Dir.right) room.facingRight[edge.which] = true;
    }
    this.recordMove(which, dir);
    return true;
  }

  /**
   * Apply one recorded step of a move-only re-simulation (load / undo). A move is
   * re-run through the physics; a push-out is re-applied from its record marker,
   * because `prog()` — which marks the item spec=9 — does not run on this path
   * (the 'q' case of the original's replay dispatch, URoom.pas:24184).
   *
   * The marker is re-logged as well as re-applied. `restore` rebuilds `srecord` from
   * whatever the replay writes, so without this a replayed record comes back one marker
   * short and stops reproducing itself: the next save — or the next undo, which replays
   * a record that a replay produced — would restore with the pushed-out item back in the
   * room. The live path writes the same marker from the cork phase below.
   */
  applyRecordStep(st: RecordStep): void {
    if (st.kind === 'pushOut') {
      this.room.removePushedOut(st.idx);
      this.srecord += pushOutMarker(st.idx);
    } else {
      this.applyMoveInstant(st.which, st.dir);
    }
  }

  /**
   * completeStep (URoom.pas:24883): a move's slide finished — commit the cell, settle
   * one gravity pass; if something is still falling, animate the fall, else check for
   * a fish reaching an exit edge (kontroluj_okraje). gspec=9 rooms never exit fish.
   */
  private completeStep(): void {
    const room = this.room;
    room.commitMove();
    room.clearAllDirs();
    const fell = room.padani();
    if (room.dopad === 1) this.hooks.onLanding?.(1);
    else if (room.dopad === 2) this.hooks.onLanding?.(2);
    if (fell) {
      this.animFrame = 0;
      this.phase = 'fall';
      return;
    }
    const edge = room.gspec === 9 ? null : room.checkEdges();
    if (edge && !room.won) {
      this.startExit(edge.which, edge.dir);
    } else {
      this.phase = 'idle';
    }
  }

  /** stav_ven entry (URoom.pas:24387-24414): speak, then discard pending dialogue. */
  startExit(which: Which, dir: number): void {
    const room = this.room;
    this.exiting = { which, dir };
    this.exitFrames = exitFramesFor(which, dir);
    const idx = which === 'little' ? room.littleIdx : room.bigIdx;
    room.items[idx]!.dir = dir; // drives the exit slide
    if (dir === Dir.left) room.facingRight[which] = false;
    else if (dir === Dir.right) room.facingRight[which] = true;
    this.phase = 'exit';
    this.animFrame = 0;
    const other: Which = which === 'little' ? 'big' : 'little';
    const cheer = exitCheer(
      which,
      {
        aliveOther: room.alive[other],
        venkuOther: room.venku[other],
        venkuLittle: room.venku.little,
        zvykacka: this.script?.zvykacka ?? false,
        talkingLittle: this.script?.talking('little') ?? false,
        talkingBig: this.script?.talking('big') ?? false,
      },
      this.hooks.random,
    );
    if (cheer) this.hooks.playSound?.(cheer.sound, cheer.speaker);
    this.script?.cancelPendingDialogue();
  }

  /** Common win bookkeeping (triggerWin): latch `won`, start the auto-return countdown. */
  triggerWin(countdown = 30): void {
    this.won = true;
    this.winCountdown = countdown; // 30 fish exit / 20 gspec=9 push-out (URoom.pas:24341/24051)
    this.hooks.onWin?.(countdown);
  }

  /**
   * Sync the room-script scalars from the current motion state and run one `prog()`
   * tick (Programky) plus any falling-ship motion. Mirrors the pre-`prog` block of
   * main.ts's step(). The host runs its cosmetic StdSmrt/chatter/dialogy AFTER this.
   */
  runScript(count: number, casHry: number): void {
    const room = this.room;
    if (!this.script || !this.def) return;
    const s = this.script;
    // Priprav/VyresLode continues during the win hold in Delphi even though the
    // room's Programky no longer needs to advance.
    if (room.won) {
      s.tickShodLod();
      return;
    }
    room.idle.little++; // inc(delay[r]) — idle timers
    room.idle.big++;
    room.aktivni = this.active; // keep the room's active-fish in sync for Programky
    s.count = count;
    s.casHry = casHry;
    s.gfaze = this.phase === 'move' ? this.animFrame : 0;
    s.atRest = this.phase === 'idle'; // gstav===stav_klid (gates Spec9)
    s.turning = this.phase === 'turn'; // gstav===stav_otocka (KAJUTA2 parrot)
    if (this.phase === 'move') {
      const d = room.items[this.activeAnimFish === 'little' ? room.littleIdx : room.bigIdx]!.dir;
      s.gstav = d === Dir.left ? 2 : d === Dir.right ? 3 : d === Dir.up ? 4 : d === Dir.down ? 5 : 0;
    } else {
      s.gstav = this.phase === 'fall' ? 1 : this.phase === 'turn' ? 6 : this.phase === 'exit' ? 7 : this.phase === 'kuk' ? 8 : 0;
    }
    this.def.prog(s);
    s.tickShodLod(); // advance and destructively render any falling ship (ShodLod/VyresLode)
  }

  /**
   * Advance the phase machine one tick: set up a gspec=9 cork exit if a spec=9 item
   * was pushed to the edge, drive move/fall/turn/exit/cork animations to completion
   * (firing the exit cheer at entry, triggerWin at completion), then run any pending auto-swim / possession
   * step while idle. Mirrors main.ts's step() phase block (URoom.pas:24375-24950).
   */
  advance(): void {
    const room = this.room;
    // jizda (Priprav, URoom.pas:26169-26174): count a tick of movement, reset otherwise.
    // A move state increments it; a turn leaves it; anything else (idle/fall) resets it;
    // and pushing an object (tlaceno) resets it too — so only a free, uninterrupted hold
    // builds up speed. Updated here, before the phase advances, mirroring Priprav running
    // ahead of the state machine each tick.
    if (this.phase === 'move') this.jizda++;
    else if (this.phase !== 'turn') this.jizda = 0;
    if (room.tlaceno) this.jizda = 0;
    // gspec=9 (LODE/SPUNT/ZELVA/BARELY/MAPA/POHON/GRAL/DISKETA): any spec=9 item shoved
    // to the edge starts the exit-slide (kontroluj_vytlaceni, URoom.pas:24022/24375).
    // The check is a plain "is anything marked?" — every marked item rides the SAME
    // room-level fazi_ven and they all leave together in odstran_vytlacene.
    if (room.gspec === 9 && !this.corkExit && this.phase === 'idle') {
      for (let i = 1; i <= room.itemCount; i++) {
        if (room.items[i]!.spec === 9) {
          this.corkExit = { total: Math.max(1, room.faziVen) };
          this.phase = 'cork';
          this.animFrame = 0;
          break;
        }
      }
    }
    // gspec=5 (WIN's bonus level, URoom.pas:24825-24880): the elderly fish are drawn as
    // static sprites, so a move/turn ends on its FIRST gfaze step instead of running the
    // fazi_* animation — and the `repeat … until` at URoom.pas:24927-24928 keeps spinning
    // the state machine while gstav is stav_ma_padat or any of the move/turn/fall states,
    // so the whole move-plus-fall chain resolves inside ONE tick and the room is back at
    // stav_klid before the next command is read. FFNG mirrors this with
    // `game_setFastFalling(true)` (windoze/code.lua:40). stav_ven is NOT in that set, so
    // an exit slide still animates over several ticks.
    const fastBonus = room.gspec === 5;
    if (this.phase === 'move' || this.phase === 'fall' || this.phase === 'turn') {
      let spin = 0;
      do {
        this.animFrame++;
        if (this.phase === 'turn') {
          if (this.animFrame >= (fastBonus ? 1 : TURN_FRAMES)) {
            room.facingRight[this.activeAnimFish] = !room.facingRight[this.activeAnimFish];
            this.phase = 'idle';
          }
        } else if (
          this.animFrame >= (this.phase === 'fall' ? FALL_FRAMES : fastBonus ? 1 : this.cellFrames)
        ) {
          this.completeStep();
        }
      } while (
        fastBonus &&
        ++spin < 10_000 &&
        (this.phase === 'move' || this.phase === 'fall' || this.phase === 'turn')
      );
    } else if (this.phase === 'exit') {
      this.animFrame++;
      if (this.animFrame >= this.exitFrames && this.exiting) {
        const which = this.exiting.which;
        const idx = which === 'little' ? room.littleIdx : room.bigIdx;
        room.items[idx]!.dir = Dir.no;
        this.exitFish(which);
        this.exiting = null;
        this.phase = 'idle';
        if (room.won) this.triggerWin();
      }
    } else if (this.phase === 'cork' && this.corkExit) {
      // gspec=9 exit-slide (stav_ven, URoom.pas:24899): the marked items slide off over
      // fazi_ven frames, then odstran_vytlacene (URoom.pas:24035) removes EVERY spec=9
      // item in one pass — decrementing vytlacit once per item — and the room is won
      // (countdown:=20) when vytlacit reaches 0.
      this.animFrame++;
      if (this.animFrame >= this.corkExit.total) {
        let removed = 0;
        for (let i = 1; i <= room.itemCount; i++) {
          if (room.items[i]!.spec !== 9) continue;
          room.removePushedOut(i); // hidden / gone — skipped by every physics pass now
          // ToRecord('q'+index) (URoom.pas:24044-24047): a load/undo replays fish moves
          // only, so the removal has to be in the record or it is lost on restore.
          this.srecord += pushOutMarker(i);
          removed++;
        }
        this.corkExit = null;
        if (room.vytlacit <= 0 && removed > 0) this.triggerWin(20); // countdown:=20
        // gstav := stav_ma_padat (URoom.pas:24904): whatever the departed item was
        // holding up now falls. The port used to drop straight back to idle, so the
        // room only settled on the player's next move.
        if (room.padani()) {
          this.animFrame = 0;
          this.phase = 'fall';
        } else {
          this.phase = 'idle';
        }
      }
    } else if (this.phase === 'kuk') {
      // stav_kuk (URoom.pas:24817): the peek-at-player pose plays for fazi_kuk ticks,
      // then the fish returns to rest (stav_nic -> idle).
      this.animFrame++;
      if (this.animFrame >= KUK_FRAMES) this.phase = 'idle';
    } else if (this.phase === 'idle' && !room.anyFishDead && !room.won && this.script && this.script.natvrdo === 1) {
      // natvrdo (URoom.pas:26924 + 24697): ZELVA's telepathic possession — force-swim
      // the seized fish to (tvrdex, tvrdey), releasing once it arrives / is blocked.
      const sc = this.script;
      const which: Which = sc.tvrdaryba === 1 ? 'little' : 'big';
      this.active = which; // aktivni := kdo (the possessed fish)
      const dir = room.findDir(which, sc.tvrdex, sc.tvrdey);
      if (dir === Dir.no) sc.natvrdo = 0; // arrived / unreachable → release
      else this.press(which, dir); // a blocked step just stays put and retries next tick
    } else if (this.phase === 'idle' && !room.anyFishDead && !room.won && this.swim) {
      const dir = room.findDir(this.swim.which, this.swim.tx, this.swim.ty);
      if (dir === Dir.no) this.swim = null;
      else {
        const r = this.press(this.swim.which, dir);
        // 'busy' pauses the auto-swim (najdi_smer dir_* dropped by DalsiPrikaz while
        // busy); the target is kept and retried once the fish stops talking. A real
        // 'blocked' push cancels it.
        if (r === 'blocked') this.swim = null;
      }
    }
  }

  /** The auto-return countdown (checked at the top of a tick, before `prog`). Returns
   *  true if the countdown consumed this tick (host: skip the rest of the frame). */
  tickCountdown(): boolean {
    if (this.winCountdown > 0) {
      this.winCountdown--;
      if (this.winCountdown === 0) this.hooks.onReturnToMap?.();
      return true;
    }
    return false;
  }
}
