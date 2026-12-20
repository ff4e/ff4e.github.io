/**
 * Hi-res AI control-panel compositor (the `ai` graphics tier).
 *
 * The panel is a runtime composite of sixteen colour variants of one 155x395 image
 * (render/hud.ts: horizontal bands per element state, a lit-arrow overlay, and for
 * the options sub-panel a background + highlight regions + three slider handles +
 * a scroll frame). This re-runs that EXACT compositing at ×scale from AI-upscaled
 * art, so the panel is purely a higher-resolution rendering of the identical state —
 * every rectangle here is the hud.ts rectangle multiplied by `scale`.
 *
 * Transparency differs from the faithful path by design. hud.ts overlays by testing
 * a palette index (Pruhl's key, the cudl sprite's top-left colour); an upscaler
 * invents colours near such a key, so the index test would break. stage-ui.mjs bakes
 * those keys into the alpha channel instead, and this compositor simply draws with
 * alpha — same result, and it survives interpolation.
 *
 * Falls back to null when any asset is missing, in which case the caller keeps using
 * the faithful indexed composite. classic/enhanced never touch this.
 */
import {
  PANEL_W, PANEL_H, OPTIONS_IMG, SCROLL_MIN, SCROLL_MAX, SVITICI, OPTIONS_LAYOUT, optionsHighlights, colourIndex,
  type Blit, type PanelState, type OptionsState,
} from './hud.js';
import { UNDO_BOTTOM, UNDO_STROKE_R, UNDO_STROKES, UNDO_TOP, undoButtonBlits } from './panelUndo.js';
import { createScratchCanvas, scratchCanvasAvailable } from './scratchCanvas.js';
import { PANEL_IMAGES, CUDL_SIZE } from '../data/ffp.js';
import { decodeAsset, requiredAsset, requiredBlob, requiredJson } from './assetFetch.js';

/** Upscale factor of the shipped panel art when its manifest doesn't say. */
export const AI_PANEL_SCALE = 4;

/** Full-width horizontal bands — must match hud.ts BANDS (Uovl.pas:480-486). */
const BANDS: [keyof PanelState, number, number][] = [
  ['velka', 0, 148],
  ['space', 149, 171],
  ['mala', 172, 317],
  ['save', 318, 335],
  ['load', 336, 353],
  ['abort', 354, 371],
  ['restart', 372, 394],
];

/** Lit-arrow overlay rects per pressed direction — must match hud.ts PRESSED_REGION. */
const PRESSED_REGION: Record<number, [number, number, number, number]> = {
  5: [51, 0, 51, 49],
  6: [52, 98, 50, 48],
  7: [3, 46, 47, 51],
  8: [105, 48, 45, 48],
  1: [52, 171, 48, 49],
  2: [52, 269, 49, 47],
  3: [3, 218, 46, 51],
  4: [105, 219, 45, 48],
};

/**
 * How much thinner U and N are stroked here than in the 256-colour face: the upscaler drew
 * the lettering they sit beside with thinner strokes than its 1998 pixels' width.
 */
const AI_STROKE = 0.85;

/** Slider-handle Y per category — must match hud.ts HANDLE_Y. */
const HANDLE_Y = { effect: 85, voice: 134, music: 183 } as const;

interface AiPanelManifest { scale?: number; files?: string[] }

/**
 * Load the AI panel art from `${base}enhanced-ai/_panel/`: all 16 colour variants plus
 * the slider handle, every one of which ships.
 *
 * It used to resolve null on any failure and let the caller keep the faithful panel —
 * "a partial download should fall back quietly". That is the shape the all-or-nothing
 * decision removed: the fallback is invisible, so an `ai` deploy missing its panel art
 * played as a subtly wrong game for the whole session with one console line to show for
 * it. Now it throws, and every one of these is a `requiredAsset`.
 */
export async function loadAiPanel(base: string): Promise<AiPanel> {
  {
    const dir = `${base}enhanced-ai/_panel/`;
    const man = await requiredJson<AiPanelManifest>(`${dir}ai.json`, 'the AI control panel', 'mustHave');
    const scale = Number(man.scale) || AI_PANEL_SCALE;
    const bmp = async (name: string): Promise<ImageBitmap> =>
      decodeAsset(dir + name, 'mustHave', async () =>
        createImageBitmap(await requiredBlob(dir + name, 'the AI control panel', 'mustHave')));
    const images = await Promise.all(
      Array.from({ length: PANEL_IMAGES }, (_, i) => bmp(`img${String(i).padStart(2, '0')}.webp`)),
    );
    const cudl = await bmp('cudl.webp');
    return new AiPanel(images, cudl, scale);
  }
}

export class AiPanel {
  readonly scale: number;
  readonly width: number;
  readonly height: number;

  constructor(
    private readonly images: readonly ImageBitmap[],
    private readonly cudl: ImageBitmap,
    scale: number = AI_PANEL_SCALE,
  ) {
    this.scale = scale;
    this.width = PANEL_W * scale;
    this.height = PANEL_H * scale;
  }

  /** Copy a full-width row band [top..bottom] from one colour variant (Usek). */
  private band(ctx: CanvasRenderingContext2D, img: ImageBitmap, top: number, bottom: number): void {
    const S = this.scale;
    const y = top * S;
    const h = (bottom - top + 1) * S;
    ctx.drawImage(img, 0, y, PANEL_W * S, h, 0, y, PANEL_W * S, h);
  }

  /**
   * Copy a rectangle from one colour variant (Region). NOTE the source loop in hud.ts
   * runs `row <= top + height`, i.e. height+1 rows — reproduced here so the AI panel
   * matches the faithful one pixel for pixel rather than being "corrected".
   */
  private region(ctx: CanvasRenderingContext2D, img: ImageBitmap, [left, top, width, height]: readonly number[]): void {
    const S = this.scale;
    const x = left! * S, y = top! * S, w = width! * S, h = (height! + 1) * S;
    ctx.drawImage(img, x, y, w, h, x, y, w, h);
  }

  /** Copy a rectangle of one colour variant to another place (hud.ts `Blit`), hard-edged. */
  private blit(ctx: CanvasRenderingContext2D, [img, sx, sy, w, h, dx, dy]: Blit): void {
    const S = this.scale;
    const src = this.images[img];
    if (src) ctx.drawImage(src, sx * S, sy * S, w * S, h * S, dx * S, dy * S, w * S, h * S);
  }

  /**
   * Copy a rectangle with its `soft` edges faded in: two alpha ramps on a scratch piece,
   * across then down, multiplied in by destination-in. `oy` shifts the destination up.
   */
  private softBlit(ctx: CanvasRenderingContext2D, b: Blit, oy = 0): void {
    const S = this.scale;
    const [img, sx, sy, w, h, dx, dy, soft] = b;
    if (!soft) {
      this.blit(ctx, [img, sx, sy, w, h, dx, dy - oy]);
      return;
    }
    const piece = (this.piece ??= createScratchCanvas());
    const pc = piece.getContext('2d')!;
    piece.width = w * S;
    piece.height = h * S;
    pc.globalCompositeOperation = 'source-over';
    pc.drawImage(this.images[img]!, sx * S, sy * S, w * S, h * S, 0, 0, w * S, h * S);
    pc.globalCompositeOperation = 'destination-in';
    for (const [from, to, len] of [['l', 'r', w], ['t', 'b', h]] as const) {
      const g = from === 'l' ? pc.createLinearGradient(0, 0, w * S, 0) : pc.createLinearGradient(0, 0, 0, h * S);
      g.addColorStop(0, `rgba(0,0,0,${soft[from] ? 0 : 1})`);
      g.addColorStop((soft[from] ?? 0) / len, 'rgba(0,0,0,1)');
      g.addColorStop(1 - (soft[to] ?? 0) / len, 'rgba(0,0,0,1)');
      g.addColorStop(1, `rgba(0,0,0,${soft[to] ? 0 : 1})`);
      pc.fillStyle = g;
      pc.fillRect(0, 0, w * S, h * S);
    }
    ctx.drawImage(piece, dx * S, (dy - oy) * S);
  }
  private piece: HTMLCanvasElement | null = null;

  /** The options image relaid out for the voices row (hud.ts OPTIONS_LAYOUT), built once. */
  private face: HTMLCanvasElement | null = null;

  /**
   * Build the relaid face with its `soft` edges faded in, on a scratch canvas. Null where no
   * canvas can be made (the unit tests), where drawOptions makes the same copies hard-edged.
   */
  private relaidFace(): HTMLCanvasElement | null {
    if (this.face || !scratchCanvasAvailable()) return this.face;
    const base = this.images[OPTIONS_IMG];
    if (!base) return null;
    const face = createScratchCanvas();
    face.width = this.width;
    face.height = this.height;
    const ctx = face.getContext('2d')!;
    ctx.drawImage(base, 0, 0, this.width, this.height);
    for (const b of OPTIONS_LAYOUT) this.softBlit(ctx, b);
    this.face = face;
    return face;
  }

  /** The UNDO button per colour state, built once each (panelUndo.ts). */
  private undoFaces = new Map<number, HTMLCanvasElement>();

  /**
   * The UNDO button for one colour state: hud.ts's copies with their soft edges, and U and N
   * stroked along panelUndo.ts's paths at this scale. Null without a scratch canvas (the unit
   * tests), where drawPanel makes the copies hard-edged and the letters are left out.
   */
  private undoFace(img: number): HTMLCanvasElement | null {
    if (!scratchCanvasAvailable()) return null;
    let face = this.undoFaces.get(img);
    if (face) return face;
    const S = this.scale;
    face = createScratchCanvas();
    face.width = this.width;
    face.height = (UNDO_BOTTOM - UNDO_TOP + 1) * S;
    const ctx = face.getContext('2d')!;
    for (const b of undoButtonBlits(img)) this.softBlit(ctx, b, UNDO_TOP);
    ctx.strokeStyle = 'rgb(10,6,4)';
    ctx.lineWidth = 2 * UNDO_STROKE_R * S * AI_STROKE;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const line of UNDO_STROKES) {
      ctx.beginPath();
      for (const [i, [x, y]] of line.entries()) {
        if (i === 0) ctx.moveTo(x * S, (y - UNDO_TOP) * S);
        else ctx.lineTo(x * S, (y - UNDO_TOP) * S);
      }
      ctx.stroke();
    }
    this.undoFaces.set(img, face);
    return face;
  }

  /** The 17x17 slider handle, centred at (x,y) in native coordinates (Cudlik). */
  private handle(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const S = this.scale;
    ctx.drawImage(this.cudl, (x - 8) * S, (y - 8) * S, CUDL_SIZE * S, CUDL_SIZE * S);
  }

  /** VykresliPanel: the normal in-room panel. */
  drawPanel(ctx: CanvasRenderingContext2D, st: PanelState): void {
    ctx.clearRect(0, 0, this.width, this.height);
    for (const [key, top, bottom] of BANDS) {
      const img = this.images[colourIndex(st[key])];
      if (img) this.band(ctx, img, top, bottom);
    }
    const reg = PRESSED_REGION[st.pressedDir];
    const lit = this.images[SVITICI];
    if (reg && lit) this.region(ctx, lit, reg);
    const undo = colourIndex(st.undo);
    const face = this.undoFace(undo);
    if (face) ctx.drawImage(face, 0, UNDO_TOP * this.scale);
    else for (const b of undoButtonBlits(undo)) this.blit(ctx, b);
  }

  /** KresliOptions: the options sub-panel. */
  drawOptions(ctx: CanvasRenderingContext2D, st: OptionsState): void {
    const S = this.scale;
    ctx.clearRect(0, 0, this.width, this.height);
    // The face relaid out for the voices row, then its lit buttons: hud.ts's own lists.
    const face = this.relaidFace();
    const base = this.images[OPTIONS_IMG];
    if (face) ctx.drawImage(face, 0, 0, this.width, this.height);
    else if (base) {
      ctx.drawImage(base, 0, 0, this.width, this.height);
      for (const b of OPTIONS_LAYOUT) this.blit(ctx, b);
    }
    for (const b of optionsHighlights(st)) this.blit(ctx, b);
    this.handle(ctx, 17 + 10 * clampSlider(st.volume.effect), HANDLE_Y.effect);
    this.handle(ctx, 17 + 10 * clampSlider(st.volume.voice), HANDLE_Y.voice);
    this.handle(ctx, 17 + 10 * clampSlider(st.volume.music), HANDLE_Y.music);
    // Scroll animation overlay (Pruhl) — the frame's key is already baked into alpha.
    if (st.scrollFrame >= SCROLL_MIN && st.scrollFrame <= SCROLL_MAX) {
      const f = this.images[st.scrollFrame];
      if (f) ctx.drawImage(f, 0, 0, PANEL_W * S, PANEL_H * S);
    }
  }
}

function clampSlider(i: number): number {
  return Math.max(0, Math.min(12, Math.floor(i)));
}
