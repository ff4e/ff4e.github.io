/**
 * Swipes on the Siri Remote's touch surface, from the thumb's MOTION: in a menu and on the
 * map a swipe moves the highlight or the selection (the controller spec's B2), and in a room
 * it moves the active fish, held for as long as the thumb stays on the surface (B6, which
 * reverses B5.1 after TestFlight build 3; `SwipeHold`, below).
 *
 * The host hands over where the thumb is, every frame (`__native.remoteTouch`): tvOS reports
 * the surface's ABSOLUTE position (`reportsAbsoluteDpadValues`, which the 1st-generation
 * remote's clicks need — native/host/platform_tvos.m), -1..1 across and down, and SDL passes
 * it on as the left stick's two axes (SDL_mfijoystick.m) — or, for the iPhone's Apple TV
 * Remote, which SDL maps without them, the host reads GameController's d-pad (main.c, the
 * touchpad kind) — with no touch-down or lift of its own: a lifted thumb reads (0, 0), and the
 * host says null then. It reads them raw, because
 * SDL's own reading of the inverted y gives -1 for a lifted thumb; a position within `LIFTED`
 * of the centre is taken as lifted here too, so that reading can never pass for a thumb. A
 * position is not a deflection: a thumb resting on an edge is not a swipe, so a swipe is
 * measured from where the thumb came down, and from where the last step was taken.
 *
 * Each `STEP` of travel along the dominant axis is one step that way, so a long swipe keeps
 * stepping, as a list scrolls under it, and a fast one takes the steps it covered. Turning
 * back is measured from how far the thumb went, not from where its last step was taken: a
 * `STEP` back from its furthest along that way is a step back, so a thumb that overshot its
 * last step does not have to travel the overshoot again before it turns. Nothing
 * counts while a click is held (a thumb pressing moves), and the thumb's place when the click
 * lets go is where travel starts again. A click on the edge a swipe just stepped toward —
 * a swipe that ends pressing the ring, or the 1st-generation remote's click with the thumb
 * still out there — is the end of that swipe, not one more step (`endsSwipe`). Whether the
 * thumb SWIPED is kept too (`stepped`): a step in this touch, or one `SWIPE_CLICK_MS` ago —
 * and whether it merely TRAVELLED (`travelled`): `TAP_SLOP` from where it came down, in this
 * touch or one that lifted `SWIPE_CLICK_MS` ago. A centre click is a click only when the thumb
 * did not, where the router asks (uiInput.ts): in a room, so that a swipe never switches fish,
 * by `stepped` on a Siri Remote (whose thumb rests, drifts and slides to the centre to click
 * without swiping), and anywhere by `travelled` on the iPhone's Apple TV Remote, whose
 * "click" is a tap that can end a swipe too short for a step.
 *
 * On the iPhone's Apple TV Remote (`settleTurns`, the touchpad kind) a turn waits before it
 * counts: TestFlight tvOS build 9, a fast swipe on the phone moved the right way and then
 * back. GameController smooths nothing on the way: in absolute mode a remote's d-pad is the
 * digitizer's position as it came, and a touch-up sets it to (0, 0) at once (its
 * `-[GCDirectionalGamepad setDpad:digitizerX:digitizerY:touchDown:]`, `reportDigitizerChange:`,
 * `digitizerTouchUp:…` and `-[_GCAppleTVRemoteControllerProfile setDpad:x:y:…]`, read in the
 * tvOS 26.5 runtime) — so whatever ran back came in the samples themselves as the finger left
 * the glass: a tail toward the centre, a rebound, a burst, in the few frames before the lift
 * (which of them, only a device's trace says: `input_trace`, native/host/main.c). A turn
 * read from those is no turn the thumb meant, and nothing in GameController's micro gamepad
 * tells the two apart (no touch state, no velocity: GCMicroGamepad.h). Time and the centre
 * do: a thumb that means to turn stays on the surface, or goes past the centre, and a tail
 * heads for (0, 0) and ends in a lift within a few frames. So a turn — a `STEP` back from
 * the furthest or a `STEP` across — is held back, its samples kept, and counts — the kept
 * samples replayed, so it steps exactly as it would have at once — when:
 *   - the thumb has stayed `TURN_CONFIRM_MS` since the turn began and is no longer closing
 *     in on the centre faster than `DECAY_SPEED` (where a decay heads), the speed taken
 *     between DISTINCT samples (the host's event time, `pos[2]`; else a changed position),
 *     so a pause in the phone's stream, or a long frame, reads as no stop;
 *   - or the thumb lifts, or goes back on toward its furthest, having turned on the far side
 *     of the centre (`CROSS` past it, the turn's way: a turn back across the centre, or one
 *     on the other half heading out) or gone two `STEP`s back from the furthest — moving
 *     away from (0, 0), what a decay toward it never does;
 *   - or the thumb goes back on having left its furthest `TURN_CONFIRM_MS` before (in the
 *     samples' time; a thumb resting near it has not left it): a slow drag back, not a tail.
 * Else a lift drops it ("reversal ignored: release decay"), and so does the thumb going back
 * on. Steps on along the swipe are never held back. The Siri Remote reads a lifted thumb as
 * (0, 0) at once and is not affected.
 */

export type SwipeDir = 'up' | 'down' | 'left' | 'right';

/** Travel per step, in the surface's units (it is 2 across): a quarter of its width. */
export const STEP = 0.5;
/** How soon after a swipe's step a click toward the same edge is that swipe's end, ms. */
export const SWIPE_CLICK_MS = 300;
/**
 * Closer to the centre than this on both axes is no thumb (3 of SDL's 32767 steps): what
 * `SDL_GetGamepadAxis` returns for a lifted thumb on the inverted y is (0, -1/32767).
 */
export const LIFTED = 3 / 32767;
/**
 * Travel from where the thumb came down past which a touch is no tap (half a `STEP`, an
 * eighth of the width): a resting thumb's jitter and a click's wobble stay well inside it.
 */
export const TAP_SLOP = STEP / 2;
/**
 * How long a turn on a touchpad remote must last, the thumb still down, before it counts, ms:
 * longer than a release's tail of samples (2-6 frames), short enough that a turn the thumb
 * means follows at once.
 */
export const TURN_CONFIRM_MS = 150;
/**
 * Closing in on the centre faster than this, in the surface's units a second (it is 2
 * across), a held-back turn waits on: a release's decay heads for (0, 0), and a thumb that
 * turned stops or goes past it.
 */
export const DECAY_SPEED = 1;
/** Past the centre by this much, the way a turn goes, a decay toward the centre never is. */
export const CROSS = 0.1;

/** Where the thumb is (x right, y down), and the host's time for that sample, ms, when it has one. */
export type TouchSample = readonly [number, number] | readonly [number, number, number];

/** A turn held back: its way, the way it turns from, and what it has seen since it began. */
interface PendingTurn {
  dir: SwipeDir;
  from: SwipeDir;
  /** When it began (frame time), and when the thumb left the swipe's furthest (its samples' time). */
  since: number;
  farAt: number;
  /** The swipe's furthest along `from`. */
  far: number;
  /** Its samples, in order: replayed when it counts. */
  samples: [number, number][];
  /** What a sample did that a decay never does (`shows`), for the log; null while none has. */
  shown: string | null;
}

export class SwipeTracker {
  /** Where travel is measured from; null while nothing touches (or a click is held). */
  private anchor: [number, number] | null = null;
  private pressed = false;
  private thumb = false;
  private last: { dir: SwipeDir; at: number } | null = null;
  /** This touch's last step, and how far along its way the thumb has gone since (its signed coordinate). */
  private reach: { dir: SwipeDir; far: number } | null = null;
  /** Where this touch came down (or where the thumb was when a click let go). */
  private landed: [number, number] | null = null;
  /** Has this touch gone `TAP_SLOP` from `landed`? */
  private moved = false;
  /** The last time a thumb that had travelled was on the surface. */
  private movedAt: number | null = null;
  /** Has this touch made a step (or a stand-in swipe, `swiped`)? */
  private steppedTouch = false;
  /** A turn held back (`settleTurns`). */
  private pending: PendingTurn | null = null;
  /** The thumb's last distinct sample and its time, for how fast it closes in on the centre. */
  private prev: { pos: [number, number]; at: number; sample: number | undefined } | null = null;
  /** How fast the thumb closed in on the centre between its last two distinct samples, units/s. */
  private closing = 0;
  /**
   * When the thumb was last at the swipe's furthest — a step, a new furthest, or within
   * `TAP_SLOP` of it, a thumb resting there included — its sample's time: when it LEFT it.
   */
  private farAt = 0;

  /** `log`: where a held-back turn's fate is told (uiInput.ts: the input log). */
  constructor(private readonly log: (line: string) => void = () => {}) {}

  /** Is a thumb on the surface, as of the last `feed` (a click held included)? */
  get touching(): boolean {
    return this.thumb;
  }

  /**
   * Did the thumb travel — this touch `TAP_SLOP` from where it came down, or a step or a
   * travelled touch within `SWIPE_CLICK_MS` of `now` (a tap's click can come just after the
   * lift)? A centre click going down then is the end of a swipe, not a click (uiInput.ts).
   */
  travelled(now: number): boolean {
    if (this.moved) return true;
    const recent = (at: number | null | undefined): boolean => at != null && now - at <= SWIPE_CLICK_MS;
    return recent(this.movedAt) || recent(this.last?.at);
  }

  /**
   * Did the thumb SWIPE — a step in this touch, or one within `SWIPE_CLICK_MS` of `now`? The
   * Siri Remote's test for a centre click being a swipe's end (uiInput.ts): travel alone is
   * not, since its thumb slides to where it clicks.
   */
  stepped(now: number): boolean {
    return this.steppedTouch || (this.last !== null && now - this.last.at <= SWIPE_CLICK_MS);
  }

  /**
   * The thumb at `pos` (x right, y down; null when lifted) at time `now`: the steps its
   * travel since the last call makes, in order. `settleTurns` (a touchpad remote): a turn
   * waits until the thumb shows it meant it (above); `pos[2]` is the sample's own time, ms.
   */
  feed(pos: TouchSample | null, now: number, settleTurns = false): SwipeDir[] {
    this.thumb = !!pos && (Math.abs(pos[0]) > LIFTED || Math.abs(pos[1]) > LIFTED);
    if (!pos || !this.thumb) {
      const p = this.pending;
      let out: SwipeDir[] = [];
      if (p?.shown) {
        out = this.replay(p);
        this.log(`${turnName(p)} counted at the lift: ${p.dir} after ${p.from}, the thumb ${p.shown}`);
        if (out.length) this.swiped(out[out.length - 1]!, now);
      } else if (p) {
        this.log(`${turnName(p)} ignored: release decay (${p.dir} after ${p.from}; the thumb lifted ${Math.round(now - p.since)} ms after it began, at ${where(this.prev?.pos)})`);
      }
      this.pending = null;
      this.prev = null;
      this.closing = 0;
      this.anchor = null;
      this.reach = null;
      this.landed = null;
      this.moved = false;
      this.steppedTouch = false;
      return out;
    }
    const xy: [number, number] = [pos[0], pos[1]];
    this.sampled(xy, now, pos[2]);
    if (this.moved) this.movedAt = now;
    if (this.pressed) return [];
    if (!this.landed) this.landed = [xy[0], xy[1]];
    else if (!this.moved && Math.max(Math.abs(xy[0] - this.landed[0]), Math.abs(xy[1] - this.landed[1])) >= TAP_SLOP) {
      this.moved = true;
      this.movedAt = now;
    }
    if (!this.anchor) {
      this.anchor = [xy[0], xy[1]];
      return [];
    }
    const was = settleTurns && this.reach ? { anchor: [this.anchor[0], this.anchor[1]] as [number, number], reach: { ...this.reach } } : null;
    const restore = (): void => {
      this.anchor = was!.anchor;
      this.reach = was!.reach;
    };
    const reached = this.reach && { ...this.reach };
    let out = this.advance(xy);
    const further = (): void => {
      const r = this.reach;
      if (r && (!reached || r.dir !== reached.dir || r.far > reached.far || r.far - along(r.dir, xy) < TAP_SLOP)) this.farAt = this.prev!.at;
    };
    if (was && out.length && out[0] !== was.reach.dir) {
      // A turn, on a touchpad: until it counts the swipe stands as it was, its furthest
      // included, and each next position is weighed again against it.
      let p = this.pending;
      if (!p) {
        p = this.pending = { dir: out[0]!, from: was.reach.dir, since: now, farAt: this.farAt, far: was.reach.far, samples: [], shown: null };
        this.log(`${turnName(p)} held back: ${p.dir} after ${p.from} at ${where(xy)}, ${(p.far - along(p.from, xy)).toFixed(2)} back from the furthest; a touchpad's turn counts once the thumb stays ${TURN_CONFIRM_MS} ms`);
      } else p.dir = out[0]!;
      const lastKept = p.samples[p.samples.length - 1];
      if (!lastKept || lastKept[0] !== xy[0] || lastKept[1] !== xy[1]) p.samples.push(xy);
      p.shown ??= shows(p, xy);
      restore();
      if (now - p.since < TURN_CONFIRM_MS || this.closing > DECAY_SPEED) return [];
      out = this.replay(p);
      this.log(`${turnName(p)} confirmed: ${p.dir} after ${p.from}, the thumb stayed ${Math.round(now - p.since)} ms (at ${where(xy)})`);
      this.pending = null;
    } else if (this.pending && was) {
      const p = this.pending;
      // A slow way back, then on again: a drag, not a tail. In the samples' own time: a pause in them is no stay.
      const stood = this.prev!.at - p.farAt >= TURN_CONFIRM_MS;
      if (p.shown || stood) {
        // It was a turn after all: count it, then this position from where it left the swipe.
        restore();
        out = [...this.replay(p), ...this.advance(xy)];
        this.log(`${turnName(p)} counted: ${p.dir} after ${p.from}, the thumb ${p.shown ?? `left its furthest ${Math.round(this.prev!.at - p.farAt)} ms`} before it went back on (at ${where(xy)})`);
      } else this.log(`${turnName(p)} dropped: the thumb went back on ${p.from} (at ${where(xy)})`);
      this.pending = null;
    }
    further();
    if (out.length) this.swiped(out[out.length - 1]!, now);
    return out;
  }

  /**
   * A position read: is it a new sample — a new time from the host, or without one a changed
   * position — and if so how fast the thumb closed in on the centre since the last one.
   */
  private sampled(pos: [number, number], now: number, sample: number | undefined): void {
    const p = this.prev;
    if (p && (sample !== undefined ? sample === p.sample : pos[0] === p.pos[0] && pos[1] === p.pos[1])) return; // the same sample, read again
    const at = sample ?? now;
    const comparable = !!p && (p.sample === undefined) === (sample === undefined) && at > p.at;
    this.closing = comparable ? ((norm(p!.pos) - norm(pos)) * 1000) / (at - p!.at) : 0;
    this.prev = { pos, at, sample };
  }

  /** A held-back turn counts: its samples, replayed from the swipe as it stood. */
  private replay(p: PendingTurn): SwipeDir[] {
    return p.samples.flatMap((s) => this.advance(s));
  }

  /** The steps from the anchor to `pos`, and a turn back from the furthest: moves the anchor and the reach. */
  private advance(pos: readonly [number, number]): SwipeDir[] {
    const out: SwipeDir[] = [];
    const a = this.anchor!;
    for (;;) {
      const dx = pos[0] - a[0], dy = pos[1] - a[1];
      if (Math.max(Math.abs(dx), Math.abs(dy)) < STEP) break;
      // The dominant axis; the other one starts over from here, so a slant does not add up
      // to a step sideways.
      if (Math.abs(dx) >= Math.abs(dy)) {
        a[0] += Math.sign(dx) * STEP;
        a[1] = pos[1];
        out.push(dx > 0 ? 'right' : 'left');
      } else {
        a[1] += Math.sign(dy) * STEP;
        a[0] = pos[0];
        out.push(dy > 0 ? 'down' : 'up');
      }
    }
    const r = this.reach;
    if (out.length) {
      const dir = out[out.length - 1]!;
      this.reach = { dir, far: along(dir, pos) };
    } else if (r) {
      const at = along(r.dir, pos);
      if (at > r.far) r.far = at;
      else if (r.far - at >= STEP) {
        // A step back from the furthest the thumb went: the turn starts from here.
        const dir = BACK[r.dir];
        out.push(dir);
        this.anchor = [pos[0], pos[1]];
        this.reach = { dir, far: along(dir, pos) };
      }
    }
    return out;
  }

  /** A swipe stepped `dir` at `now` (from here, or a stand-in: `--remote-keys`' Shift+arrow). */
  swiped(dir: SwipeDir, now: number): void {
    this.last = { dir, at: now };
    if (this.thumb) this.steppedTouch = true;
  }

  /** A click went down (`true`) or came up: no travel counts while it is held. */
  press(down: boolean): void {
    if (this.pending) this.log(`${turnName(this.pending)} dropped: a click`);
    this.pending = null;
    this.pressed = down;
    this.anchor = null; // the next position is where travel starts again
    this.reach = null;
    if (!down) {
      this.landed = null; // ...and where a tap is measured from
      this.moved = false;
      this.steppedTouch = false;
    }
  }

  /** Is a click toward `dir` (null: the centre), going down at `now`, the end of a swipe? */
  endsSwipe(dir: SwipeDir | null, now: number): boolean {
    return dir !== null && this.last !== null && this.last.dir === dir && now - this.last.at <= SWIPE_CLICK_MS;
  }

  /** Forget the thumb (the remote went away, or focus was lost). */
  reset(): void {
    this.anchor = null;
    this.pressed = false;
    this.thumb = false;
    this.last = null;
    this.reach = null;
    this.landed = null;
    this.moved = false;
    this.movedAt = null;
    this.steppedTouch = false;
    this.pending = null;
    this.prev = null;
    this.closing = 0;
    this.farAt = 0;
  }
}

const BACK: Readonly<Record<SwipeDir, SwipeDir>> = { up: 'down', down: 'up', left: 'right', right: 'left' };

/** How far `pos` is along `dir`'s way (x right, y down). */
const along = (dir: SwipeDir, pos: readonly [number, number]): number =>
  dir === 'right' ? pos[0] : dir === 'left' ? -pos[0] : dir === 'down' ? pos[1] : -pos[1];

/**
 * What a decay toward (0, 0) never does, if `pos` does it — turned on the far side of the
 * centre, `CROSS` past it the turn's way (so heading away from it), or gone two `STEP`s back
 * from the swipe's furthest — said for the log; else null.
 */
function shows(p: PendingTurn, pos: readonly [number, number]): string | null {
  if (along(p.dir, pos) >= CROSS) return `turned ${p.dir} past the centre (at ${where(pos)})`;
  if (p.far - along(p.from, pos) >= 2 * STEP) return `went ${(p.far - along(p.from, pos)).toFixed(2)} back (at ${where(pos)})`;
  return null;
}

/** How far `pos` is from the centre. */
const norm = (pos: readonly [number, number]): number => Math.hypot(pos[0], pos[1]);

/** A held-back turn's name in the log: a reversal (back the way it came), or a turn across. */
const turnName = (p: { dir: SwipeDir; from: SwipeDir }): string => (BACK[p.from] === p.dir ? 'reversal' : 'turn');

const where = (pos: readonly [number, number] | undefined): string =>
  pos ? `${pos[0] >= 0 ? '+' : ''}${pos[0].toFixed(2)}, ${pos[1] >= 0 ? '+' : ''}${pos[1].toFixed(2)}` : 'none';

/**
 * Swipes in a room, as one held direction (B6): the first step a swipe makes presses that
 * way — through the game's held-key machine, so the fish keeps moving at the game's own
 * cadence, exactly as a held arrow does — and the hold lasts while the thumb stays on the
 * surface, resting or not; lifting it lets go. A swipe the thumb never lifts from can turn:
 * a step another way — a whole `STEP` back from the furthest the thumb went, or a `STEP`
 * across (the tracker's rules) — lets go and holds the new way, so turning needs as
 * deliberate a motion as starting did, and a thumb settling back a little does not reverse
 * the fish. More steps the
 * same way change nothing. Only steps start a hold, and only travel makes steps: a thumb that
 * lands and rests, anywhere, moves nothing.
 *
 * Each call returns what changed — the direction let go, and the one pressed — or null.
 */
export class SwipeHold {
  private dir: SwipeDir | null = null;

  /** The direction held now, or null. */
  get held(): SwipeDir | null {
    return this.dir;
  }

  /** Steps the thumb made, in order: the last one is held. */
  steps(steps: readonly SwipeDir[]): { up: SwipeDir | null; down: SwipeDir } | null {
    const want = steps[steps.length - 1];
    if (!want || want === this.dir) return null;
    const up = this.dir;
    this.dir = want;
    return { up, down: want };
  }

  /** The thumb lifted (or something else took over): the direction let go, or null. */
  release(): SwipeDir | null {
    const up = this.dir;
    this.dir = null;
    return up;
  }
}
