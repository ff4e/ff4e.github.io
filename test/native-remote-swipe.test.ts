/**
 * The Siri Remote's swipes (`native/js/remoteSwipe.ts`), from the thumb's position on the
 * touch surface as tvOS reports it with absolute d-pad values: a swipe is travel, never
 * where the thumb happens to rest, and a click at the end of a swipe toward its edge is that
 * swipe's end. Synthetic sequences, one sample a frame (~16 ms), x right and y down in -1..1.
 */
import { describe, expect, it } from 'vitest';
import { LIFTED, STEP, SWIPE_CLICK_MS, SwipeHold, SwipeTracker, TAP_SLOP, TURN_CONFIRM_MS, type SwipeDir } from '../native/js/remoteSwipe.js';

type Sample = readonly [number, number] | null;

/** Feed `samples` a frame apart from `t0`; every step made, and the time after the last. */
function play(tr: SwipeTracker, samples: readonly Sample[], t0 = 0, settle = false): { steps: SwipeDir[]; t: number } {
  const steps: SwipeDir[] = [];
  let t = t0;
  for (const s of samples) {
    steps.push(...tr.feed(s, t, settle));
    t += 16;
  }
  return { steps, t };
}

/** `n` samples from `a` to `b`, evenly. */
const line = (a: readonly [number, number], b: readonly [number, number], n: number): Sample[] =>
  Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (n - 1), a[1] + ((b[1] - a[1]) * i) / (n - 1)] as const);

/** A thumb resting at `p` with a little jitter, `n` frames. */
const rest = (p: readonly [number, number], n: number): Sample[] =>
  Array.from({ length: n }, (_, i) => [p[0] + (i % 2 ? 0.02 : -0.02), p[1] + (i % 3 ? 0.015 : -0.015)] as const);

describe('remote swipes', () => {
  it('a tap in the centre is no swipe, and its click is a click', () => {
    const tr = new SwipeTracker();
    const { steps, t } = play(tr, [...rest([0.04, -0.03], 12), null]);
    expect(steps).toEqual([]);
    expect(tr.endsSwipe(null, t)).toBe(false);
  });

  it('a thumb landing and resting on an edge is no swipe, and its edge click is a click', () => {
    const tr = new SwipeTracker();
    const { steps, t } = play(tr, rest([0.92, 0.05], 20));
    expect(steps).toEqual([]);
    expect(tr.endsSwipe('right', t)).toBe(false);
  });

  it('a slow swipe past one step is one step', () => {
    const tr = new SwipeTracker();
    expect(play(tr, [...line([-0.3, 0.1], [0.45, 0.16], 40), null]).steps).toEqual(['right']);
  });

  it('a fast swipe takes the steps it covered, even in one frame', () => {
    const tr = new SwipeTracker();
    expect(play(tr, [[-0.85, 0], [0.1, 0.05], [0.9, 0.08], null]).steps).toEqual(['right', 'right', 'right']);
  });

  it('a long swipe keeps stepping as it goes, like a list scrolling under it', () => {
    const tr = new SwipeTracker();
    const out: SwipeDir[][] = [];
    let t = 0;
    for (const s of line([0, -0.9], [0, 0.9], 30)) {
      out.push(tr.feed(s, t));
      t += 16;
    }
    expect(out.flat()).toEqual(['down', 'down', 'down']);
    // ...one at a time, spread along the travel rather than all at the end.
    expect(out.findIndex((s) => s.length > 0)).toBeLessThan(out.length / 2);
  });

  it('steps go by the dominant axis; a slant below a step in either is nothing', () => {
    const tr = new SwipeTracker();
    expect(play(tr, line([0, 0], [STEP * 0.9, STEP * 0.8], 10)).steps).toEqual([]);
    const tr2 = new SwipeTracker();
    expect(play(tr2, line([0.2, 0.3], [-0.5, -0.1], 10)).steps).toEqual(['left']);
  });

  it('a swipe that ends near an edge does not also click there', () => {
    const tr = new SwipeTracker();
    const { steps, t } = play(tr, line([0, 0.3], [0.02, 0.92], 12));
    expect(steps).toEqual(['down']);
    // The thumb, at the edge, presses the ring: the end of that swipe, not one more step...
    expect(tr.endsSwipe('down', t)).toBe(true);
    // ...but the centre, another edge, or the same edge a moment later is a click.
    expect(tr.endsSwipe(null, t)).toBe(false);
    expect(tr.endsSwipe('left', t)).toBe(false);
    expect(tr.endsSwipe('down', t + SWIPE_CLICK_MS + 1)).toBe(false);
  });

  it('travel while a click is held counts for nothing, and starts again from the release', () => {
    const tr = new SwipeTracker();
    play(tr, rest([0, 0.1], 3));
    tr.press(true);
    expect(play(tr, line([0, 0.1], [0.9, 0.1], 6), 100).steps).toEqual([]);
    tr.press(false);
    expect(play(tr, rest([0.9, 0.1], 5), 300).steps).toEqual([]);
    expect(play(tr, line([0.9, 0.1], [0.2, 0.1], 6), 400).steps).toEqual(['left']);
  });

  it('turning back counts from the furthest the thumb went, not from its last step', () => {
    const tr = new SwipeTracker();
    // A step right at -0.1, the thumb on to 0.35 (no second step), then back to -0.2: a
    // STEP back from 0.35, though only 0.1 back from the step.
    expect(play(tr, [...line([-0.6, 0], [0.35, 0], 10), ...line([0.35, 0], [-0.2, 0], 8)]).steps).toEqual(['right', 'left']);
    // Back less than a STEP from the furthest is nothing.
    expect(play(new SwipeTracker(), [...line([-0.6, 0], [0.35, 0], 10), ...line([0.35, 0], [-0.1, 0], 8)]).steps).toEqual(['right']);
  });

  it('a lift starts the next swipe afresh', () => {
    const tr = new SwipeTracker();
    expect(play(tr, [...line([-0.4, 0], [0.05, 0], 5), null, ...line([-0.3, 0], [0.15, 0], 5)]).steps).toEqual([]);
  });

  describe('with a lift read through SDL_GetGamepadAxis: (0, -1/32767), not (0, 0)', () => {
    // SDL maps the remote's y inverted and rescales it in float: a raw 0 reads -1. The host
    // reads the raw axes (menuSmoke checks that through a virtual remote); this is the
    // tracker's own guard, should such a reading ever reach it.
    const LIFT: Sample = [0, -1 / 32767];

    it('a lift starts the next touch afresh: a touch-down off the centre is no step', () => {
      const tr = new SwipeTracker();
      expect(play(tr, [LIFT, LIFT, ...rest([0.8, 0.05], 6), LIFT, ...rest([-0.75, 0.6], 6), LIFT]).steps).toEqual([]);
    });

    it('a swipe does not undo itself on the lift', () => {
      const tr = new SwipeTracker();
      expect(play(tr, [LIFT, ...line([0.1, 0], [0.7, 0], 8), LIFT, LIFT]).steps).toEqual(['right']);
      expect(play(new SwipeTracker(), [LIFT, ...line([0, -0.1], [0, -0.7], 8), LIFT, LIFT]).steps).toEqual(['up']);
    });

    it('a resting thumb then an edge click is one step, not two', () => {
      const tr = new SwipeTracker();
      const { steps, t } = play(tr, [LIFT, ...rest([0, 0.85], 30)]);
      expect(steps).toEqual([]);
      expect(tr.endsSwipe('down', t)).toBe(false);
    });

    it('only readings that close to the centre count as lifted', () => {
      const tr = new SwipeTracker();
      expect(play(tr, [[LIFTED * 2, 0], [0.6, 0]]).steps).toEqual(['right']);
    });
  });

  it('relative values (zero at the touch-down) swipe the same', () => {
    // Without absolute values the first sample reads (0, 0), which is a lifted thumb: the
    // travel counts from the next one.
    const tr = new SwipeTracker();
    expect(play(tr, [null, ...line([0.05, 0], [-0.7, 0.04], 8), null]).steps).toEqual(['left']);
  });

  describe("the iPhone's Apple TV Remote: its select is a tap, which can end a swipe", () => {
    // TestFlight tvOS builds 4-6: on the phone's touchpad a swipe moved the fish the wrong
    // way or switched it. The host now hands over its touch as GameController reads it (absolute,
    // y down) and its tap as a centre click (native/host/main.c, the touchpad kind); a centre
    // click after the thumb travelled is the swipe's end (uiInput.ts asks `travelled`).

    it('a swipe landing high and going down steps down only, wherever it landed', () => {
      const tr = new SwipeTracker();
      expect(play(tr, [...line([0.1, -0.85], [0.12, 0.2], 10), null]).steps).toEqual(['down', 'down']);
    });

    it('a swipe whose tap comes as it lifts, or just after, travelled: no click', () => {
      const tr = new SwipeTracker();
      const { steps, t } = play(tr, line([-0.7, 0.3], [0.4, 0.32], 8));
      expect(steps).toEqual(['right', 'right']);
      expect(tr.travelled(t)).toBe(true); // the tap with the thumb still down
      const after = play(tr, [null], t).t;
      expect(tr.travelled(after + 20)).toBe(true); // ...or a moment after the lift
      expect(tr.travelled(after + SWIPE_CLICK_MS + 20)).toBe(false); // a tap later is a tap
    });

    it('a short swipe, too short for a step, is still no tap', () => {
      const tr = new SwipeTracker();
      const { steps, t } = play(tr, line([0, 0.5], [0, 0.5 - STEP * 0.8], 6));
      expect(steps).toEqual([]);
      expect(tr.travelled(t)).toBe(true);
    });

    it('a tap — the thumb landing and lifting where it landed — did not travel', () => {
      const tr = new SwipeTracker();
      const { t } = play(tr, rest([0.3, -0.6], 6));
      expect(tr.travelled(t)).toBe(false);
      expect(tr.travelled(play(tr, [null], t).t)).toBe(false);
    });

    it('a resting thumb drifting under the slop did not travel', () => {
      const tr = new SwipeTracker();
      const { t } = play(tr, line([0.2, 0.2], [0.2 + TAP_SLOP * 0.8, 0.2], 20));
      expect(tr.travelled(t)).toBe(false);
    });

    it('the click that ends a swipe is judged before it starts the travel over; its release does', () => {
      const tr = new SwipeTracker();
      const { t } = play(tr, line([0, -0.6], [0, 0.2], 6));
      tr.press(true);
      expect(tr.travelled(t)).toBe(true);
      tr.press(false);
      const later = play(tr, rest([0, 0.2], 30), t).t;
      expect(tr.travelled(later)).toBe(false); // the thumb stayed, still: the next click is a click
    });

    it("--remote-keys' Shift+arrow swipe is travel too, for a moment", () => {
      const tr = new SwipeTracker();
      tr.swiped('left', 1000);
      expect(tr.travelled(1000 + SWIPE_CLICK_MS)).toBe(true);
      expect(tr.travelled(1001 + SWIPE_CLICK_MS)).toBe(false);
    });
  });

  describe("a Siri Remote's centre click ends a swipe only after a step (`stepped`)", () => {
    // Its thumb rests, drifts and slides to where it clicks: travel alone is no swipe, so a
    // centre click that switches fish must not be dropped for it (review of #232).

    it('the 1st generation: a thumb landing off-centre and sliding to the centre to click', () => {
      const tr = new SwipeTracker();
      const { steps, t } = play(tr, line([0.4, 0.3], [0.1, 0], 8));
      expect(steps).toEqual([]);
      expect(tr.travelled(t)).toBe(true); // the touchpad's test would drop it...
      expect(tr.stepped(t)).toBe(false); // ...the Siri Remote's does not
    });

    it('the 2nd generation: a resting thumb drifting 0.25-0.5, then the next centre click', () => {
      const tr = new SwipeTracker();
      const { steps, t } = play(tr, [...line([0, 0], [0.4, 0.1], 40), ...rest([0.4, 0.1], 20)]);
      expect(steps).toEqual([]);
      expect(tr.stepped(t)).toBe(false);
    });

    it('a step in this touch, or one a moment ago, is a swipe', () => {
      const tr = new SwipeTracker();
      const { steps, t } = play(tr, [...line([-0.6, 0], [0.2, 0], 6), ...rest([0.2, 0], 40)]);
      expect(steps).toEqual(['right']);
      expect(tr.stepped(t)).toBe(true); // the thumb still down, however long after
      const lifted = play(tr, [null], t).t;
      expect(tr.stepped(lifted + 20)).toBe(false); // the step was long ago, the touch is over
      const tr2 = new SwipeTracker();
      const a = play(tr2, [...line([-0.6, 0], [0.2, 0], 6), null]).t;
      expect(tr2.stepped(a + 20)).toBe(true); // a click just after a swipe's lift
      expect(tr2.stepped(a + SWIPE_CLICK_MS + 20)).toBe(false);
    });

    it("a click's release starts the touch over: the next centre click is a click", () => {
      const tr = new SwipeTracker();
      const { t } = play(tr, line([-0.6, 0], [0.2, 0], 6));
      tr.press(true);
      expect(tr.stepped(t)).toBe(true);
      tr.press(false);
      expect(tr.stepped(t + SWIPE_CLICK_MS + 20)).toBe(false);
    });
  });

  describe('in a room, a swipe held while the thumb stays (B6)', () => {
    const LIFT: Sample = [0, -1 / 32767];

    /** Feed `samples` as uiInput does: steps to the hold, a lift letting go. What was held, frame by frame. */
    function hold(samples: readonly Sample[]): (SwipeDir | null)[] {
      const tr = new SwipeTracker();
      const h = new SwipeHold();
      return samples.map((s, i) => {
        h.steps(tr.feed(s, i * 16));
        if (!tr.touching) h.release();
        return h.held;
      });
    }

    it('a thumb landing and resting, anywhere, holds nothing', () => {
      for (const p of [[0.9, 0], [-0.85, 0.1], [0, 0.9], [0.03, -0.02]] as const) {
        expect(hold([LIFT, ...rest(p, 40), LIFT]).every((d) => d === null)).toBe(true);
      }
    });

    it('a swipe holds its way while the thumb rests where it stopped, and the lift lets go', () => {
      const held = hold([LIFT, ...line([-0.3, 0], [0.4, 0.05], 8), ...rest([0.4, 0.05], 60), LIFT, LIFT]);
      const first = held.indexOf('right');
      expect(first).toBeGreaterThan(0);
      expect(held.slice(first, -2).every((d) => d === 'right')).toBe(true);
      expect(held.slice(-2)).toEqual([null, null]);
    });

    it('the lifted reading (0, -1/32767) and a missing remote (null) both let go', () => {
      expect(hold([...line([0, -0.1], [0, -0.8], 8), LIFT]).slice(-1)).toEqual([null]);
      expect(hold([...line([0, -0.1], [0, -0.8], 8), null]).slice(-1)).toEqual([null]);
    });

    it('settling back less than a step keeps the way; a whole step back turns it', () => {
      const go = line([-0.6, 0], [0.2, 0], 8);
      const settle = line([0.2, 0], [-0.1, 0], 5); // 0.3 back from the furthest: less than a STEP
      expect(hold([...go, ...settle]).slice(-1)).toEqual(['right']);
      const turn = line([0.2, 0], [-0.4, 0], 8); // 0.6 back from the furthest (the last step was at -0.1)
      expect(hold([...go, ...turn]).slice(-1)).toEqual(['left']);
      const across = line([0.2, 0], [0.2, 0.7], 8); // a step down, the thumb still on
      expect(hold([...go, ...across]).slice(-1)).toEqual(['down']);
    });

    it('more steps the same way change nothing: one press, held', () => {
      const h = new SwipeHold();
      expect(h.steps(['up'])).toEqual({ up: null, down: 'up' });
      expect(h.steps(['up', 'up'])).toBeNull();
      expect(h.steps(['left', 'down'])).toEqual({ up: 'up', down: 'down' });
      expect(h.release()).toBe('down');
      expect(h.release()).toBeNull();
    });
  });
  describe("the iPhone's Apple TV Remote: a fast swipe's lift never turns it back (TestFlight tvOS build 9)", () => {
    // GameController hands the phone's touch over untouched and reads its lift as (0, 0) at
    // once; whatever runs back in the frames before that comes from the phone's own samples as
    // the finger leaves the glass. On that remote (`settleTurns`) a turn counts only once the
    // thumb has stayed on it; a lift first drops it. Traces one frame (16 ms) apart.

    /** A fast flick right, three samples, the thumb ending at `end`. */
    const flick = (end: number): Sample[] => [[-0.6, 0.02], [0.2, 0.03], [end, 0.03]];
    /** `n` samples from `p` toward the centre, the last one 0.05 short of it, as a decay would. */
    const decay = (p: readonly [number, number], n: number): Sample[] =>
      Array.from({ length: n }, (_, i) => [p[0] * (1 - (i + 1) / (n + 1)) + 0.05 * Math.sign(p[0]) * (i + 1) / (n + 1), p[1] * (1 - (i + 1) / (n + 1))] as const);

    /** Feed as uiInput does on a touchpad: steps to the hold, a lift letting go. Steps, what was held frame by frame, and the log. */
    function touchpad(samples: readonly Sample[], settle = true): { steps: SwipeDir[]; held: (SwipeDir | null)[]; log: string[] } {
      const log: string[] = [];
      const tr = new SwipeTracker((l) => log.push(l));
      const h = new SwipeHold();
      const steps: SwipeDir[] = [];
      const held = samples.map((s, i) => {
        const out = tr.feed(s, i * 16, settle);
        steps.push(...out);
        h.steps(out);
        if (!tr.touching) h.release();
        return h.held;
      });
      return { steps, held, log };
    }

    it.each([2, 3, 4, 5, 6])('a flick right that decays to the centre over %i frames, then lifts: right only', (n) => {
      const trace = [null, ...flick(0.92), ...decay([0.92, 0.03], n), [0, 0] as const, null];
      const { steps, held, log } = touchpad(trace);
      expect(steps).toEqual(['right', 'right', 'right']);
      expect(held).not.toContain('left');
      expect(log.some((l) => l.startsWith('reversal ignored: release decay'))).toBe(true);
      // The Siri Remote's rule, applied to the same trace, turned it back: what the phone did.
      expect(touchpad(trace, false).steps).toContain('left');
    });

    it('a flick that decays toward the centre on a slant turns neither back nor across', () => {
      const trace = [null, [-0.5, 0.7], [0.3, 0.72], [0.85, 0.7], ...decay([0.85, 0.7], 4), null] as Sample[];
      const { steps, held } = touchpad(trace);
      expect(steps.every((d) => d === 'right')).toBe(true);
      expect(held.filter((d) => d !== null && d !== 'right')).toEqual([]);
      expect(touchpad(trace, false).steps.some((d) => d !== 'right')).toBe(true);
    });

    it('a flick that lands past the edge, clamps, and rebounds before the lift: right only', () => {
      const trace = [null, ...flick(1), [1, 0.03], [0.35, 0.02], [0.3, 0.02], null] as Sample[];
      const { steps, held, log } = touchpad(trace);
      expect(steps).toEqual(['right', 'right', 'right']);
      expect(held).not.toContain('left');
      expect(log.some((l) => l.startsWith('reversal ignored: release decay'))).toBe(true);
      expect(touchpad(trace, false).steps).toContain('left');
    });

    it('a rebound that comes back on before the lift is dropped, not taken', () => {
      const trace = [null, ...flick(0.9), [0.3, 0.02], [0.85, 0.02], [0.9, 0.02], null] as Sample[];
      const { steps, log } = touchpad(trace);
      expect(steps).toEqual(['right', 'right', 'right']);
      expect(log.some((l) => l.startsWith('reversal dropped: the thumb went back on right'))).toBe(true);
    });

    it('a slow reversal, the thumb staying down, still reverses', () => {
      const trace = [
        null,
        ...line([-0.6, 0], [0.4, 0.02], 10),
        ...rest([0.4, 0.02], 5),
        ...line([0.4, 0.02], [-0.4, 0.04], 20),
        ...rest([-0.4, 0.04], 15),
        null,
      ];
      const { steps, held, log } = touchpad(trace);
      expect(steps).toEqual(['right', 'right', 'left']);
      expect(held[held.length - 2]).toBe('left');
      expect(log.some((l) => l.startsWith('reversal confirmed'))).toBe(true);
    });

    it("a reversal that stops short of the centre counts once the thumb rests, not while it closes in", () => {
      const tr = new SwipeTracker();
      let t = 0;
      const at = (s: Sample, settle = true): SwipeDir[] => {
        const out = tr.feed(s, t, settle);
        t += 16;
        return out;
      };
      for (const s of line([-0.6, 0], [0.9, 0], 8)) at(s);
      // Back a whole STEP and more, still sliding toward the centre: held back however long.
      const back = line([0.9, 0], [0.3, 0], 16).slice(1);
      expect(back.flatMap((s) => at(s))).toEqual([]);
      // ...and it counts once the thumb has stopped there.
      const settled = rest([0.3, 0], 12).flatMap((s) => at(s));
      expect(settled).toEqual(['left']);
    });

    it('a held swipe turned back on purpose holds the other way; a turn across too', () => {
      const back = touchpad([
        null,
        ...line([-0.5, 0.1], [0.5, 0.1], 6),
        ...rest([0.5, 0.1], 30),
        ...line([0.5, 0.1], [-0.6, 0.1], 6),
        ...rest([-0.6, 0.1], 30),
        null,
      ]);
      const firstLeft = back.held.indexOf('left');
      expect(back.held.indexOf('right')).toBeGreaterThan(0);
      expect(firstLeft).toBeGreaterThan(back.held.lastIndexOf('right'));
      expect(back.held.slice(firstLeft, -1).every((d) => d === 'left')).toBe(true);
      // It waited TURN_CONFIRM_MS, the thumb resting: no longer.
      const turnedAt = 1 + 6 + 30 + 1; // the first sample a STEP back from the furthest, about
      expect((firstLeft - turnedAt) * 16).toBeLessThanOrEqual(TURN_CONFIRM_MS + 6 * 16);
      expect(back.held.slice(-1)).toEqual([null]);
      const across = touchpad([null, ...line([-0.5, -0.2], [0.5, -0.2], 6), ...rest([0.5, -0.2], 20), ...line([0.5, -0.2], [0.5, 0.6], 6), ...rest([0.5, 0.6], 20)]);
      expect(across.held.slice(-1)).toEqual(['down']);
    });

    it('steps on along the swipe are never held back, and a click drops a held-back turn', () => {
      expect(touchpad([null, ...line([-0.9, 0], [0.9, 0], 4), null]).steps).toEqual(['right', 'right', 'right']);
      const log: string[] = [];
      const tr = new SwipeTracker((l) => log.push(l));
      const { t } = play(tr, [...flick(0.9), [0.2, 0.02]], 0, true);
      tr.press(true);
      tr.press(false);
      expect(play(tr, rest([0.2, 0.02], 20), t, true).steps).toEqual([]);
      expect(log.some((l) => l.startsWith('reversal dropped: a click'))).toBe(true);
    });
  });
  describe("the iPhone's Apple TV Remote: what a decay never does counts, and only new samples tell speed (review of #235)", () => {
    /** Every step of `samples`, a frame (16 ms) apart: as a Siri Remote (at once), and as a touchpad (held back). */
    const both = (samples: readonly Sample[]): { main: SwipeDir[]; touchpad: SwipeDir[]; log: string[] } => {
      const log: string[] = [];
      return {
        main: play(new SwipeTracker(), samples).steps,
        touchpad: play(new SwipeTracker((l) => log.push(l)), samples, 0, true).steps,
        log,
      };
    };

    it('A: right across the centre, then left across it, lifting at once: the left counts at the lift', () => {
      const { main, touchpad, log } = both([null, ...line([-0.8, 0.05], [0.8, 0.05], 4), ...line([0.8, 0.05], [-0.8, 0.05], 5).slice(1), null]);
      expect(main).toEqual(['right', 'right', 'right', 'left', 'left', 'left']);
      expect(touchpad).toEqual(main);
      expect(log.some((l) => l.startsWith('reversal counted at the lift') && l.includes('past the centre'))).toBe(true);
    });

    it('A2: the same, resting 32 ms at the end before the lift', () => {
      const { main, touchpad } = both([null, ...line([-0.8, 0.05], [0.8, 0.05], 4), ...line([0.8, 0.05], [-0.8, 0.05], 5).slice(1), [-0.8, 0.05], [-0.8, 0.05], null]);
      expect(touchpad).toEqual(main);
      expect(touchpad.slice(-3)).toEqual(['left', 'left', 'left']);
    });

    it('a turn across (right, then down past the centre) lifting at once counts too', () => {
      const { main, touchpad } = both([null, ...line([-0.6, -0.5], [0.4, -0.5], 4), ...line([0.4, -0.5], [0.4, 0.6], 4).slice(1), null]);
      expect(main.slice(-2)).toEqual(['down', 'down']);
      expect(touchpad).toEqual(main);
    });

    it('D: right to 0.8, a 240 ms slide left to 0.1, then back right: right, left, right', () => {
      const go = line([-0.7, 0], [0.8, 0], 5), slide = line([0.8, 0], [0.1, 0], 16).slice(1);
      const { main, touchpad } = both([null, ...go, ...slide, ...line([0.1, 0], [0.8, 0], 5).slice(1), null]);
      expect(main.slice(-2)).toEqual(['left', 'right']);
      expect(touchpad).toEqual(main);
      // ...and when the way back jumps straight to within a STEP of the furthest, the slide
      // stood long enough: it counts as it goes back on.
      const jump = both([null, ...go, ...slide, [0.5, 0], [0.8, 0], null]);
      expect(jump.main.slice(-2)).toEqual(['left', 'right']);
      expect(jump.touchpad).toEqual(jump.main);
      expect(jump.log.some((l) => l.startsWith('reversal counted:') && l.includes('before it went back on'))).toBe(true);
    });

    it.each([
      ['R-rebound', [[0.35, 0.02], [0.7, 0.02]]],
      ['R-burst', [[0.3, 0.02], [0.95, 0.02]]],
    ] as [string, Sample[]][])('%s: a swipe that rests at its end, then a tail that runs back a STEP and comes back on, turns nothing (re-review of #235)', (_, tail) => {
      // Resting at the furthest is not leaving it: the slow-drag rule counts from where the
      // thumb left it, so a rest does not make the tail that follows a drag.
      const go = line([-0.6, 0.02], [0.9, 0.02], 4);
      const restEnd: Sample[] = Array.from({ length: 20 }, (_, i) => [i % 2 ? 0.88 : 0.89, 0.02] as const);
      {
        const trace: Sample[] = [null, ...go, ...restEnd, ...tail, null];
        const { touchpad, log } = both(trace);
        expect(touchpad.every((d) => d === 'right')).toBe(true);
        expect(log.some((l) => l.startsWith('reversal dropped: the thumb went back on'))).toBe(true);
        // ...the same with the host's sample times.
        const tr = new SwipeTracker();
        const steps = trace.flatMap((s, i) => tr.feed(s && [s[0], s[1], 5000 + i * 16], i * 16, true));
        expect(steps.every((d) => d === 'right')).toBe(true);
      }
    });

    it('the decay and rebound traces still turn nothing', () => {
      const flick: Sample[] = [[-0.6, 0.02], [0.2, 0.03], [0.92, 0.03]];
      for (const tail of [[[0.6, 0.02], [0.3, 0.02], [0.1, 0.01]], [[1, 0.03], [0.35, 0.02], [0.3, 0.02]]] as Sample[][]) {
        expect(both([null, ...flick, ...tail, null]).touchpad).toEqual(['right', 'right', 'right']);
      }
    });

    /** Feed `[x, y, sample ms]` (null: a lift) at the given frame times. */
    const timed = (tr: SwipeTracker, frames: readonly [Sample | readonly [number, number, number], number][]): SwipeDir[] =>
      frames.flatMap(([s, t]) => tr.feed(s, t, true));

    it('C: a pause in the phone\'s samples after the tail — the same sample read again for 12 frames — is no stop', () => {
      const frames: [readonly [number, number, number] | null, number][] = [
        [[-0.6, 0.02, 1000], 0], [[0.2, 0.03, 1016], 16], [[0.92, 0.03, 1032], 32],
        [[0.6, 0.02, 1048], 48], [[0.25, 0.02, 1064], 64],
        ...Array.from({ length: 12 }, (_, i) => [[0.25, 0.02, 1064], 80 + i * 16] as [readonly [number, number, number], number]),
        [null, 80 + 12 * 16],
      ];
      const log: string[] = [];
      expect(timed(new SwipeTracker((l) => log.push(l)), frames)).toEqual(['right', 'right', 'right']);
      expect(log.some((l) => l.startsWith('reversal ignored: release decay'))).toBe(true);
      // Without the host's times, the same position read again is the same sample too.
      expect(timed(new SwipeTracker(), frames.map(([s, t]) => [s && [s[0], s[1]], t] as [Sample, number]))).toEqual(['right', 'right', 'right']);
    });

    it('a single frame longer than TURN_CONFIRM_MS between the tail and the lift is no stop', () => {
      const frames: [readonly [number, number, number] | null, number][] = [
        [[-0.6, 0.02, 1000], 0], [[0.2, 0.03, 1016], 16], [[0.92, 0.03, 1032], 32],
        [[0.6, 0.02, 1048], 48], [[0.25, 0.02, 1064], 64],
        [[0.25, 0.02, 1064], 64 + TURN_CONFIRM_MS + 50],
        [null, 64 + TURN_CONFIRM_MS + 66],
      ];
      expect(timed(new SwipeTracker(), frames)).toEqual(['right', 'right', 'right']);
    });

    it('a thumb that turned and then rests so still that no new sample comes still turns', () => {
      // The way back slows to a stop, then the phone sends nothing: the frames' time counts.
      const back = line([0.8, 0], [0.25, 0], 12).slice(1);
      const frames: [readonly [number, number, number] | null, number][] = [
        ...line([-0.7, 0], [0.8, 0], 5).map((s, i) => [[s![0], s![1], 1000 + i * 16], i * 16] as [readonly [number, number, number], number]),
        ...back.map((_, i) => [[0.25 + 0.55 * 0.6 ** (i + 1), 0, 1080 + i * 40], 80 + i * 40] as [readonly [number, number, number], number]),
        ...Array.from({ length: 12 }, (_, i) => [[0.25 + 0.55 * 0.6 ** back.length, 0, 1080 + (back.length - 1) * 40], 520 + i * 16] as [readonly [number, number, number], number]),
      ];
      expect(timed(new SwipeTracker(), frames).slice(-1)).toEqual(['left']);
    });
  });
});
