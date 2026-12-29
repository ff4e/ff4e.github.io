import { shapedRowStarts } from '../render/subtitleBreaks.js';

/** Phone captions keep a screen-sized font; words wrap instead of shrinking the glyphs. */
export const PHONE_SUBTITLE_FONT_PX = 20;

/** The wave's height: gentler than the room's, whose rows have more space between them. */
export const PHONE_SUBTITLE_WAVE_PX = 6;
/**
 * What the caption area keeps clear below its last row: the outline, and in portrait the
 * wave's dip. Landscape sits right on the bottom edge and only waves upward; its rows are
 * lower than a glyph's box, which reaches a pixel below them.
 */
export const phoneSubtitleFoot = (portrait: boolean): number => (portrait ? PHONE_SUBTITLE_WAVE_PX + 3 : 4);

/** The block a message flows in: the whole of it, which the engine keeps as one row here (subtitleWrap.ts). */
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

/**
 * Every row's place, from the top of the screen, in a host whose bottom edge is at `hostBottom`:
 * its line box, or in landscape, whose lines are lower than their text, where its text and
 * outline are. From the layout, so a message still sliding up counts where it will rest.
 */
export function phoneSubtitleRows(host: HTMLDivElement, hostBottom: number, portrait: boolean): { top: number; bottom: number }[] {
  const pitch = PHONE_SUBTITLE_FONT_PX * (portrait ? 1.5 : 1.15);
  const low = portrait ? 0 : 3;
  return ([...host.children] as HTMLDivElement[]).flatMap((message) => {
    const top = hostBottom - host.clientHeight + message.offsetTop + low;
    return Array.from({ length: Math.round(message.offsetHeight / pitch) }, (_, i) =>
      ({ top: top + i * pitch, bottom: top + (i + 1) * pitch }));
  });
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
  /** The lowest row's bottom edge, from the bottom of the screen. */
  bottom: number;
  /** How far up from there the buttons reach. */
  beside: number;
}

/** Portrait's line box: the font at `phoneSubtitleWordFlow`'s 1.5 line height. */
const ROW_PX = PHONE_SUBTITLE_FONT_PX * 1.5;
/** Portrait's space between two messages. */
export const PHONE_MESSAGE_GAP_PX = 4;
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
    bottom: undo.bottom - DROP_PX,
    beside: undo.size + DROP_PX,
  };
}

/**
 * Break each message to stand between the corner buttons; without a strip, CSS wraps them.
 *
 * A message is a box in the shape of the space there: full-width rows over the narrow ones
 * between the buttons, as many as its text needs. It is shaped once, as it arrives, and keeps
 * its shape while newer ones push it up, so its glyphs only ever move vertically.
 *
 * The box ends with its text. One that leaves narrow rows unused stands that much higher
 * while it is the lowest, for its wide rows to clear the buttons, and has no gap under it
 * once a newer message is there.
 */
export function breakPhoneMessages(host: HTMLDivElement, strip: PhoneSubtitleStrip | null, measureSpace: () => number): void {
  const key = strip ? `${strip.full}|${strip.narrow}|${strip.beside}` : '';
  let up = 0;
  for (const message of ([...host.children] as HTMLDivElement[]).reverse()) {
    if (message.dataset.brokenFor !== key) {
      message.dataset.brokenFor = key;
      message.style.setProperty('text-wrap', strip ? 'wrap' : 'balance');
      for (const br of message.querySelectorAll('br')) br.remove();
      if (strip) {
        const words = [...message.querySelectorAll('.subtitle-word')];
        const { starts, narrowRows } = shapedRowStarts(
          { words: words.map((w) => w.getBoundingClientRect().width), space: measureSpace() },
          strip.full, strip.narrow, Math.ceil(strip.beside / ROW_PX));
        for (const i of starts.slice(1)) words[i]!.before(document.createElement('br'));
        message.dataset.rows = String(starts.length);
        message.dataset.narrowRows = String(narrowRows);
      }
    }
    const rows = Number(message.dataset.rows), narrowRows = Number(message.dataset.narrowRows);
    const lift = strip && rows > narrowRows ? Math.max(0, strip.beside - narrowRows * ROW_PX - up) : 0;
    const margin = lift ? `${lift}px` : '';
    if (message.style.marginBottom !== margin) message.style.marginBottom = margin;
    if (strip) up += lift + rows * ROW_PX + PHONE_MESSAGE_GAP_PX;
  }
}
