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
 * (which of them, only a device's trace says: `input_trace`, native/host/main.c). A turn read from those is no turn the thumb meant, and
 * nothing in GameController's micro gamepad tells the two apart (no touch state, no
 * velocity: GCMicroGamepad.h). Time does: a thumb that means to turn stays on the surface,
 * and a tail ends in a lift within a few frames. So a turn — a `STEP` back from the furthest
 * or a `STEP` across — is held back until the thumb has stayed `TURN_CONFIRM_MS` since it
 * began, and is no longer closing in on the centre faster than `DECAY_SPEED` (where a decay
 * heads); a lift before then drops it ("reversal ignored: release decay"), and so does the
 * thumb going back on toward its furthest. Steps on along the swipe are never held back.
 * The Siri Remote reads a lifted thumb as (0, 0) at once and is not affected.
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
  /** A turn held back (`settleTurns`): its way, the way it turns from, and when it began. */
  private pending: { dir: SwipeDir; from: SwipeDir; since: number } | null = null;
  /** The thumb's last position and when, for how fast it closes in on the centre. */
  private prev: { pos: [number, number]; at: number } | null = null;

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
   * waits until the thumb has stayed on it (`TURN_CONFIRM_MS`).
   */
  feed(pos: readonly [number, number] | null, now: number, settleTurns = false): SwipeDir[] {
    this.thumb = !!pos && (Math.abs(pos[0]) > LIFTED || Math.abs(pos[1]) > LIFTED);
    if (!pos || !this.thumb) {
      const p = this.pending;
      if (p) {
        this.log(`${turnName(p)} ignored: release decay (${p.dir} after ${p.from}; the thumb lifted ${Math.round(now - p.since)} ms after it began, at ${where(this.prev?.pos)})`);
      }
      this.pending = null;
      this.prev = null;
      this.anchor = null;
      this.reach = null;
      this.landed = null;
      this.moved = false;
      this.steppedTouch = false;
      return [];
    }
    const prev = this.prev;
    this.prev = { pos: [pos[0], pos[1]], at: now };
    if (this.moved) this.movedAt = now;
    if (this.pressed) return [];
    if (!this.landed) this.landed = [pos[0], pos[1]];
    else if (!this.moved && Math.max(Math.abs(pos[0] - this.landed[0]), Math.abs(pos[1] - this.landed[1])) >= TAP_SLOP) {
      this.moved = true;
      this.movedAt = now;
    }
    if (!this.anchor) {
      this.anchor = [pos[0], pos[1]];
      return [];
    }
    const was = settleTurns && this.reach ? { anchor: [this.anchor[0], this.anchor[1]] as [number, number], reach: { ...this.reach } } : null;
    const out = this.advance(pos);
    if (was && out.length && out[0] !== was.reach.dir) {
      // A turn, on a touchpad: it counts once the thumb has stayed on it; until then the
      // swipe stands as it was, its furthest included, and the next position is weighed again.
      let p = this.pending;
      if (!p) {
        p = this.pending = { dir: out[0]!, from: was.reach.dir, since: now };
        this.log(`${turnName(p)} held back: ${p.dir} after ${p.from} at ${where(pos)}, ${(was.reach.far - along(was.reach.dir, pos)).toFixed(2)} back from the furthest; a touchpad's turn counts once the thumb stays ${TURN_CONFIRM_MS} ms`);
      } else p.dir = out[0]!;
      const closing = !!prev && now > prev.at && ((norm(prev.pos) - norm(pos)) * 1000) / (now - prev.at) > DECAY_SPEED;
      if (now - p.since < TURN_CONFIRM_MS || closing) {
        this.anchor = was.anchor;
        this.reach = was.reach;
        return [];
      }
      this.log(`${turnName(p)} confirmed: ${p.dir} after ${p.from}, the thumb stayed ${Math.round(now - p.since)} ms (at ${where(pos)})`);
      this.pending = null;
    } else if (this.pending && was) {
      const p = this.pending;
      this.log(`${turnName(p)} dropped: the thumb went back on ${p.from} (at ${where(pos)})`);
      this.pending = null;
    }
    if (out.length) this.swiped(out[out.length - 1]!, now);
    return out;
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
  }
}

const BACK: Readonly<Record<SwipeDir, SwipeDir>> = { up: 'down', down: 'up', left: 'right', right: 'left' };

/** How far `pos` is along `dir`'s way (x right, y down). */
const along = (dir: SwipeDir, pos: readonly [number, number]): number =>
  dir === 'right' ? pos[0] : dir === 'left' ? -pos[0] : dir === 'down' ? pos[1] : -pos[1];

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
