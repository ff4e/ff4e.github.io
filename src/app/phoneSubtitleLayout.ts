import { evenRowStarts, rowStarts } from '../render/subtitleBreaks.js';

/** Phone captions keep a screen-sized font; words wrap instead of shrinking the glyphs. */
export const PHONE_SUBTITLE_FONT_PX = 20;

/** Source rows retain their lifetimes, but share one wrapping context and message wave. */
export function phoneSubtitleMessage(host: HTMLDivElement, block: number, font: string): HTMLDivElement {
  const existing = host.querySelector<HTMLDivElement>(`[data-subtitle-block="${block}"]`);
  if (existing) return existing;
  const message = document.createElement('div');
  message.dataset.subtitleBlock = String(block);
  message.style.cssText =
    `flex:0 0 auto;padding:0 2px;box-sizing:border-box;text-align:center;white-space:normal;text-wrap:balance;font:${font};line-height:var(--phone-subtitle-line-height,1.5)`;
  host.appendChild(message);
  return message;
}

export function phoneSubtitleWordFlow(row: HTMLDivElement): (glyph: HTMLSpanElement, ch: string) => void {
  row.style.position = 'relative';
  row.style.display = 'inline';
  row.style.whiteSpace = 'normal';
  row.style.lineHeight = 'var(--phone-subtitle-line-height, 1.5)';
  row.style.transition = 'none';
  row.style.transform = '';
  row.style.willChange = '';
  // Restore the space consumed by the engine's bitmap wrap; leading whitespace collapses.
  row.append(' ');
  let word: HTMLSpanElement | null = null;
  return (glyph, ch) => {
    if (ch === ' ') {
      row.append(' ');
      word = null;
      return;
    }
    if (!word) {
      word = document.createElement('span');
      word.className = 'subtitle-word';
      // A normal word moves as one unit; an overlong word can wrap between its glyphs.
      word.style.cssText = 'display:inline-block;width:max-content;max-width:100%;white-space:normal;vertical-align:top';
      row.appendChild(word);
    }
    word.appendChild(glyph);
  };
}

export function phoneSubtitlePositions(rows: Iterable<Element>): Map<Element, number> {
  return new Map([...rows].map((row) => [row, row.getBoundingClientRect().top]));
}

/** Scroll existing messages only when new text arrives, never when old text expires. */
export function animatePhoneSubtitleRows(previous: Map<Element, number>): void {
  for (const [row, top] of previous) {
    if (!row.isConnected) continue;
    for (const animation of row.getAnimations()) animation.cancel();
    const dy = top - row.getBoundingClientRect().top;
    if (Math.abs(dy) < 0.1) continue;
    row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0px)' }], {
      duration: 80, easing: 'linear',
    });
  }
}

/** Portrait's caption area: full-width rows, and the lowest ones between the corner buttons. */
export interface PhoneSubtitleStrip {
  /** Row widths above the buttons and between them. */
  full: number;
  narrow: number;
  /** How many rows stand beside the buttons. */
  rows: number;
  /** The lowest row's bottom edge, from the bottom of the screen. */
  bottom: number;
  /** What raises a row from there to above the buttons. */
  lift: number;
}

/** Portrait's line box: the font at `phoneSubtitleWordFlow`'s 1.5 line height. */
const ROW_PX = PHONE_SUBTITLE_FONT_PX * 1.5;
/** How far a row's box, which is taller than its ink, reaches below the buttons. */
const DROP_PX = 4;
/** Clear space between the text and each button. */
const GAP_PX = 8;
/** `phoneSubtitleMessage`'s side padding, both sides. */
const PADDING_PX = 4;

/** Undo's distance from the screen's edges, kept while the buttons are hidden by a panel. */
let undo = { right: 24, bottom: 24, size: 56 };

export function phoneSubtitleStrip(hostW: number): PhoneSubtitleStrip {
  // The fish switch mirrors Undo in the other corner, so one of the two gives both.
  const r = document.getElementById('phone-undo')?.getBoundingClientRect();
  if (r?.width) undo = { right: window.innerWidth - r.right, bottom: window.innerHeight - r.bottom, size: r.height };
  return {
    full: hostW - PADDING_PX,
    narrow: window.innerWidth - 2 * (undo.right + undo.size + GAP_PX),
    rows: Math.ceil((undo.size + DROP_PX) / ROW_PX),
    bottom: undo.bottom - DROP_PX,
    lift: undo.size + DROP_PX + GAP_PX,
  };
}

/**
 * Break each message to pass between the corner buttons; without a strip, CSS wraps them.
 *
 * A message is broken once, as it arrives at the bottom. Newer ones push it up, where every
 * row has at least the width it was broken for, so its glyphs only ever move vertically.
 * Returns whether any break moved.
 */
export function breakPhoneMessages(host: HTMLDivElement, strip: PhoneSubtitleStrip | null, measureSpace: () => number): boolean {
  const key = strip ? `${strip.full}|${strip.narrow}|${strip.rows}` : '';
  let changed = false;
  let below = 0;
  for (const message of ([...host.children] as HTMLDivElement[]).reverse()) {
    if (message.dataset.brokenFor !== key) {
      changed = true;
      message.dataset.brokenFor = key;
      message.style.setProperty('text-wrap', strip ? 'wrap' : 'balance');
      for (const br of message.querySelectorAll('br')) br.remove();
      if (strip) {
        const words = [...message.querySelectorAll('.subtitle-word')];
        const widths = { words: words.map((w) => w.getBoundingClientRect().width), space: measureSpace() };
        const between = rowStarts(widths, (r) => (below + r < strip.rows ? strip.narrow : strip.full));
        const starts = between ?? evenRowStarts(widths, strip.full);
        for (const i of starts.slice(1)) words[i]!.before(document.createElement('br'));
        message.dataset.rows = String(starts.length);
        // A word too long to pass between the buttons keeps its message above them.
        message.dataset.lifted = between ? '' : '1';
      }
    }
    const lift = strip && below === 0 && message.dataset.lifted ? `${strip.lift}px` : '';
    if (message.style.marginBottom !== lift) message.style.marginBottom = lift;
    if (strip) below += Number(message.dataset.rows);
  }
  return changed;
}
