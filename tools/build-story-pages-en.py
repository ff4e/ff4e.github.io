#!/usr/bin/env python3
"""
English versions of the nine story pages (Menu/00N.$dv and the AI tier's _story/legN.webp).

Each page's typed Czech letter is lifted off the paper and the English text is typed back
at the same angle, pitch and ink. Only paper is touched: a pixel is erased only where it is
darker than the paper around it, inside the page's polygons, and not red (the stamps stay).
The native page keeps its own 8-bit palette and every pixel outside the polygons is copied.
Needs macOS's bundled fonts, numpy and Pillow.

Usage: python3 tools/build-story-pages-en.py [LEG...] [--native-only] [--report] [--debug DIR]
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MENU = os.path.join(ROOT, 'public/data/Menu')
STORY = os.path.join(ROOT, 'public/enhanced-ai/_story')
FONTS = '/System/Library/Fonts/Supplemental/'
COURIER = FONTS + 'Courier New Bold.ttf'
COURIER_REGULAR = FONTS + 'Courier New.ttf'
ARIAL, ARIAL_BOLD, IMPACT = FONTS + 'Arial.ttf', FONTS + 'Arial Bold.ttf', FONTS + 'Impact.ttf'
CHALK = (FONTS + 'ChalkboardSE.ttc', 0)
HAND = FONTS + 'Bradley Hand Bold.ttf'
BANNER = ('/System/Library/Fonts/MarkerFelt.ttc', 1)
INK = (52, 50, 42)
BLUE = (28, 62, 140)
REPORT = '--report' in sys.argv
NATIVE_ONLY = '--native-only' in sys.argv

# Each page: `erase` polygons (640x480 coordinates) bound where Czech ink is lifted, and
# `frames` type the English. A frame is one sheet of paper: `at` is the baseline start of
# line 0, `angle` the line direction in degrees (y down), `pitch` the line spacing. A para
# starts at its `line`, wraps at `cols` characters (or at each \n), and may move along the
# line by `dx`. Translated from the Czech pages, with fillets-ng's English as a reference.
PAGES = {
    1: {
        'erase': [[(22, 5), (380, 5), (375, 250), (330, 250), (320, 272), (15, 272)]],
        'frames': [{
            'at': (33.7, 28.9), 'angle': 4.0, 'pitch': 18.0, 'size': 16, 'ink': (20, 20, 17),
            'cols': [36] * 12 + [31],
            'paras': [
                {'line': 0, 'text': 'The detainee we are sending you is a sea god by trade. Besides the '
                                    'vanishing planes and ships (the so-called Battleship case), he is behind '
                                    'other crimes too, among them moving the continents (code name Musical '
                                    'Chairs) and the Tunguska meteorite (code Tiddlywinks).'},
                {'line': 8, 'text': 'We stepped in just in time: in his home we found a still unopened box of '
                                    'a board game called STAR WARS.'},
                {'line': 11, 'cols': 31, 'text': 'Enclosed is a record of their naval battles.'},
            ],
        }],
    },
    2: {
        'erase': [[(2, 2), (440, 2), (478, 212), (348, 210), (338, 262), (326, 322), (25, 370), (2, 330)]],
        'frames': [{
            'at': (8.2, 76.3), 'angle': -10.5, 'pitch': 24.6, 'size': 21, 'ink': (14, 14, 12),
            'font': COURIER_REGULAR, 'cols': [25, 30, 27, 32, 26, 32, 28, 30, 24, 21, 20, 20],
            'paras': [
                {'line': 0, 'text': 'We have found the real cause of the city\u2019s sinking. We were put on its '
                                    'trail by the famous Atlantean relief, wrongly thought to show an alien '
                                    'visit. We also advise guarding the plugs of all continents and big '
                                    'islands, so that such an awkward disaster never happens again.'},
            ],
        }],
    },
    3: {
        'erase': [[(30, 45), (200, 40), (396, 62), (396, 72), (362, 272), (20, 272)]],
        'frames': [{
            'at': (53.9, 65.9), 'angle': 10.5, 'pitch': 17, 'size': 15, 'ink': (30, 30, 22),
            'cols': [36] * 7 + [33, 34, 33],
            'paras': [
                {'line': 0, 'text': 'We managed to catch the dangerous completely harmless coral turtle. We '
                                    'recommend maximum security no need to guard her measures she\u2019s really '
                                    'sweet. She can not only read really totally sweet thoughts, but influence '
                                    'them too that\u2019s rubbish.'},
                {'line': 7, 'text': 'And she bit us too so what. Do take that muzzle off her only if she wants '
                                    'don\u2019t take it off.'},
            ],
        }],
    },
    4: {
        'mode': 'blue',
        'erase': [[(70, 215), (190, 290), (262, 316), (262, 360), (232, 400), (170, 440), (15, 440),
                   (5, 370), (40, 300)],
                  [(152, 198), (182, 192), (184, 240), (156, 246)]],
        'frames': [{
            'at': (77.6, 250.3), 'angle': 33.2, 'pitch': 16.75, 'size': 14, 'font': CHALK, 'ink': BLUE,
            'paras': [
                {'line': 0, 'text': 'Greetings from\nthe dump to our\nbeloved boss'},
                {'line': 2, 'dx': 130, 'text': 'from\nyour agents'},
                {'line': 5, 'dx': 9, 'text': 'PS: It\u2019s great here. We get\nirradiated and swim in\n'
                                             'the sea a lot. We\u2019ve made\nlots of new friends.'},
            ],
        }, {
            'at': (173, 236), 'angle': -60, 'pitch': 0, 'size': 15, 'font': CHALK, 'ink': BLUE,
            'clip': [(150, 240), (162, 186), (204, 178), (196, 250)],
            'paras': [{'line': 0, 'text': 'BOSS'}],
        }],
    },
    5: {
        'erase': [[(275, 72), (628, 112), (616, 205), (605, 335), (255, 270)]],
        'frames': [{
            'at': (284.8, 91.3), 'angle': 9.5, 'pitch': 18.4, 'size': 16, 'cols': 33, 'ink': (28, 28, 23),
            'paras': [
                {'line': 0, 'text': 'After many hardships we managed to find Captain Silver\u2019s map. Our '
                                    'initial excitement soon turned to bitter disappointment when we found '
                                    'that the map does not show where the treasure is, but where Silver\u2019s '
                                    'last surviving parrot lives, and he, alas, is so senile that he cannot '
                                    'remember where the treasure is.'},
            ],
        }],
    },
    6: {
        'erase': [[(24, 5), (343, 5), (340, 60), (322, 200), (318, 295), (6, 290)],
                  {'poly': [(429.9, 194.0), (642.6, 170.5), (644.6, 188.6), (431.9, 212.1)], 'chroma': 130, 'close': 3},
                  {'poly': [(571.4, 200.1), (645.0, 192.0), (647.2, 212.2), (573.6, 220.3)], 'chroma': 130, 'close': 3}],
        'frames': [{
            # The blueprint's title, between its ruled lines.
            'at': (433.7, 210.5), 'angle': -6.3, 'pitch': 24.5, 'size': 21, 'font': ARIAL, 'ink': (38, 26, 11),
            'paras': [
                {'line': 0, 'text': 'HYPERSPACE', 'track': 5},
                {'line': 1, 'dx': 205, 'right': True, 'size': 20, 'text': 'DRIVE'},  # clear of the red scribble
            ],
        }, {
            'at': (30.6, 27.0), 'angle': 5.4, 'pitch': 18.6, 'size': 16, 'ink': (38, 35, 27),
            'cols': [31, 30, 30, 30, 30, 31, 30, 30, 29, 27, 28, 27, 27, 27],
            'paras': [
                {'line': 0, 'text': 'Squirrel - a word that from today will be on everyone\u2019s lips for years '
                                    'in connection with interstellar propulsion. It may also explain '
                                    'UFO visits to Earth. Yes, several squirrel abductions were reported in '
                                    'the last 5 years, mainly from Arizona, Utah and South Moravia, but nobody '
                                    'took them seriously. Now we know the whole shocking truth. Technical '
                                    'description attached.'},
            ],
        }],
    },
    7: {
        'erase': [[(270, 95), (620, 38), (636, 40), (636, 250), (322, 325)],
                  {'poly': [(214, 306), (269, 305), (270, 338), (214, 340)], 'paper': ((165, 165, 41), 60)},
                  {'poly': [(240, 385), (298, 370), (299, 387), (290, 390), (252, 397), (241, 397)],
                   'paper': ((165, 165, 41), 60), 'halo': 0.5},
                  # EKLOPIT's E, pressed against the curl's outline, where the paper is in shadow.
                  {'poly': [(244, 385), (254, 383.5), (255, 397), (248, 398)],
                   'paper': ((165, 165, 41), 100), 'contrast': 40, 'halo': 0.5}],
        'frames': [{
            # The banner on the crate: SVATÉ GRÁLY, and NEPŘEKLOPIT whose start is under the curl
            # (KEEP UPRIGHT, its KEEP hidden there too).
            'at': (242, 320.5), 'angle': -3, 'pitch': 14, 'size': 14, 'font': BANNER, 'ink': (26, 20, 9),
            'clip': [(208, 300), (272, 300), (272, 342), (208, 342)], 'paper': ((165, 165, 41), 70),
            'paras': [{'line': 0, 'center': True, 'text': 'HOLY'}, {'line': 1, 'center': True, 'text': 'GRAILS'}],
        }, {
            'at': (300, 387), 'angle': -14, 'pitch': 0, 'size': 14, 'font': BANNER, 'ink': (26, 20, 9),
            'clip': [(200, 380), (306, 362), (310, 396), (204, 412)], 'paper': ((165, 165, 41), 70),
            'paras': [{'line': 0, 'right': True, 'text': 'UPRIGHT'}],
        }, {
            'at': (294.6, 125.1), 'angle': -11.3, 'pitch': 17.45, 'size': 15, 'cols': 35, 'ink': (24, 22, 14),
            'paras': [
                {'line': 0, 'text': 'We recommend subjecting the enclosed material to thorough holiness '
                                    'tests. Lacking equipment, we ran only basic tests, and the results are '
                                    'more than promising. Bombarding the grails with ultra-foul words, we '
                                    'measured up to three nicholases on some; others withstood a pressure of '
                                    'circumstances of almost 0.8 jobs for a whole minute! It may even be a '
                                    'complete Holy Service.'},
            ],
        }],
    },
    8: {
        'erase': [[(338, 40), (640, 40), (640, 240), (612, 252), (540, 236), (330, 212), (324, 205),
                   (326, 190)],
                  [(2, 175), (295, 150), (298, 310), (302, 345), (296, 478), (24, 478), (24, 318), (2, 300)]],
        'frames': [{
            'at': (347.1, 64.4), 'angle': 10.0, 'pitch': 19.1, 'size': 17, 'cols': [29, 28], 'ink': (20, 20, 13),
            'paras': [
                {'line': 0, 'text': 'This came out of the computer when we put in a waterproof floppy found '
                                    'while tracking a secret criminal gang.'},
                {'line': 4, 'text': 'We are shocked. Don\u2019t let the press find out.'},
                {'line': 6, 'text': 'We must prevent a panic.'},
                {'line': 7, 'text': 'And order two copies for us.'},
            ],
        }, {
            'at': (150.1, 205.2), 'angle': -7.0, 'pitch': 14, 'size': 13, 'font': ARIAL, 'ink': (10, 10, 4),
            'clip': [(2, 175), (295, 150), (298, 310), (288, 330), (296, 478), (24, 478), (24, 318), (2, 300)],
            'paras': [
                {'line': 0, 'center': True, 'font': ARIAL_BOLD, 'size': 12.5,
                 'text': 'THE BIGGEST EARTHQUAKE SINCE 1990'},
                {'line': 2, 'center': True, 'text': 'when Dragon\u2019s Lair, Rules for Beginners,\nversion 1.0, came out.'},
                {'line': 6, 'center': True, 'font': IMPACT, 'size': 29, 'text': 'DRAGON\u2019S LAIR PLUS'},
                {'line': 8.3, 'center': True, 'text': 'Soon role-playing will change forever.\n'
                                                       'Dragon\u2019s Lair Plus is not just a new version.\n'
                                                       'It is a new game.'},
                {'line': 12.3, 'center': True, 'text': 'Lots of new options. New professions.\n'
                                                        'A new character creation system where\n'
                                                        'your stats grow instead of your hit points.\n'
                                                        'A new, elegant game mechanic.\n'
                                                        'A game for the 21st century.'},
                {'line': 18.3, 'center': True, 'text': 'GAMES HAVE CHANGED'},
            ],
        }],
    },
    9: {
        'erase': [[(194, 4), (458, 40), (472, 180), (478, 262), (448, 300), (428, 340), (428, 382),
                   (300, 350), (118, 298), (130, 240), (150, 160), (180, 60)]],
        'frames': [{
            'at': (191.8, 30.0), 'angle': 15.1, 'pitch': 15.4, 'size': 14, 'cols': 34,
            'paras': [
                {'line': 0, 'text': 'Hello, fish!'},
                {'line': 2, 'text': 'Once again you didn\u2019t let us down. The Central Committee has decided '
                                    'to award you its highest orders. They are made of milk chocolate; '
                                    'for secrecy, eat them at once.'},
                {'line': 8, 'text': 'BOSS', 'dx': 246, 'center': True, 'size': 22, 'font': HAND},
                {'line': 10, 'cols': 37, 'text': 'PS: I understand about the pld, but next time tell me '
                                                 'in advance, so we can arrange the adoption permit.'},
                {'line': 14, 'cols': 36, 'dx': 8, 'text': 'PPS: Tell me, where did you find a player good '
                                                          'enough to get through it all? I hope they win '
                                                          'the computer, or at least one of the other prizes.'},
            ],
        }],
    },
}


def blur(a, s):
    """Separable Gaussian blur of a 2-D or 3-D array along its first two axes."""
    r = max(1, int(3 * s))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2)
    k /= k.sum()
    for ax in (0, 1):
        n = a.shape[ax]
        p = np.pad(a, [(r, r) if i == ax else (0, 0) for i in range(a.ndim)], mode='edge')
        a = sum(k[i] * np.take(p, range(i, i + n), axis=ax) for i in range(2 * r + 1))
    return a


def extreme(a, r, fn):
    """Separable max/min filter with a (2r+1)-square window."""
    for ax in (0, 1):
        n = a.shape[ax]
        p = np.pad(a, [(r, r) if i == ax else (0, 0) for i in range(a.ndim)], mode='edge')
        out = np.take(p, range(0, n), axis=ax)
        for i in range(1, 2 * r + 1):
            out = fn(out, np.take(p, range(i, i + n), axis=ax))
        a = out
    return a


def lum(a):
    return a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114


def polymask(size, poly, scale):
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).polygon([(x * scale, y * scale) for x, y in poly], fill=255)
    return np.asarray(m) > 0


def erase(img, region, scale, mode='ink', colour=None, chroma=70, contrast=24, halo=0.7, close=0):
    """Replace ink inside `region` with the paper around it: its local mean, plus the grain of
    a nearby clean pixel so the page's dither carries on through the erased strokes. `mode`
    is 'ink' (dark on pale paper) or 'blue' (blue ink only); `colour`, a (rgb, tolerance), sets
    what counts as paper instead, for lettering on a coloured sheet; `chroma` how tinted the
    paper may be (a sheet in brown shadow); `contrast` how much darker than the paper ink is,
    and `halo` how far around it the soft edge goes. `close` > 0 takes the paper from a
    closing that wide instead, which an upscale's soft letter edges cannot darken."""
    ys, xs = np.nonzero(region)
    pad = int(14 * scale)
    y0, y1 = max(ys.min() - pad, 0), min(ys.max() + pad + 1, img.shape[0])
    x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad + 1, img.shape[1])
    a = img[y0:y1, x0:x1].astype(np.float64)
    region = region[y0:y1, x0:x1]
    s = 2.5 * scale
    ink = np.zeros(region.shape, bool)
    if colour:
        # Dense lettering darkens its own surroundings, so start from the ink's own colour.
        ink = region & (lum(a) < lum(np.array(colour[0], np.float64)) - 60)
    for _ in range(3):
        w = (~ink).astype(np.float64)
        bg = blur(a * w[..., None], s) / np.maximum(blur(w, s), 1e-6)[..., None]
        red = ((a[..., 0] - np.maximum(a[..., 1], a[..., 2])) > 45) & (lum(a) > 70)
        stamp = (bg[..., 0] - bg[..., 1] > 40) & (abs(bg[..., 1] - bg[..., 2]) < 40)
        paper = (lum(bg) > 45) & ((bg.max(axis=-1) - bg.min(axis=-1) < chroma) | stamp)
        if colour:
            paper = np.abs(bg - np.array(colour[0])).max(axis=-1) < colour[1]
        if mode == 'blue':
            ink = region & paper & (lum(a) < lum(bg) - 8) & (a[..., 2] > a[..., 0] + 16)
        else:
            ink = region & paper & ~red & (lum(a) < lum(bg) - contrast)
    grow = blur(ink.astype(np.float64), halo * scale) > 0.04
    ink = grow & region & paper
    w = ~grow
    if colour:
        # Fill from the sheet alone, not from whatever it overlaps.
        w &= np.abs(a - np.array(colour[0])).max(axis=-1) < colour[1] * 0.6
    w = w.astype(np.float64)
    bg = blur(a * w[..., None], 2 * s) / np.maximum(blur(w, 2 * s), 1e-6)[..., None] if colour else \
        blur(a * w[..., None], s) / np.maximum(blur(w, s), 1e-6)[..., None]
    if close:
        r = round(close * scale)
        bg = blur(extreme(extreme(a, r, np.maximum), r, np.minimum), s)
    ys, xs = np.nonzero(ink)
    grain = np.zeros((len(ys), 3))
    todo = np.ones(len(ys), bool)
    rng = np.random.default_rng(1998)
    reach = int(8 * scale)
    for _ in range(16):
        sy = np.clip(ys + rng.integers(-reach, reach + 1, len(ys)), 0, a.shape[0] - 1)
        sx = np.clip(xs + rng.integers(-reach, reach + 1, len(xs)), 0, a.shape[1] - 1)
        g = (a - bg)[sy, sx]
        ok = todo & ~grow[sy, sx] & paper[sy, sx] & (np.abs(g).max(axis=-1) < 24)
        grain[ok] = g[ok]
        todo &= ~ok
    out = img.astype(np.float64)
    out[ys + y0, xs + x0] = bg[ys, xs] + grain
    return out


def wrap(text, cols, first=0):
    """Greedy word wrap; `cols` is one width, or one per frame line (the last one repeats)."""
    if not cols:
        return text.split('\n')
    widths = cols if isinstance(cols, list) else [cols]
    lines, line = [], ''
    for word in text.split():
        width = widths[min(first + len(lines), len(widths) - 1)]
        if line and len(line) + 1 + len(word) > width:
            lines.append(line)
            line = word
        else:
            line = f'{line} {word}' if line else word
    return lines + [line]


def typeset(size_px, frame, scale):
    """Alpha mask of a frame's English text, rotated into place."""
    w, h = size_px
    ox, oy = frame['at'][0] * scale, frame['at'][1] * scale
    layer = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(layer)
    for para in frame['paras']:
        size = para.get('size', frame['size'])
        face = para.get('font', frame.get('font', COURIER))
        path, index = face if isinstance(face, tuple) else (face, 0)
        font = ImageFont.truetype(path, size * scale, index=index)
        lines = wrap(para['text'], para.get('cols', frame.get('cols')), int(para['line']))
        if scale == 1 and REPORT:
            print('   ', para['line'], '|'.join(lines))
        for i, line in enumerate(lines):
            x = ox + para.get('dx', 0) * scale
            y = oy + (para['line'] + i) * frame['pitch'] * scale
            track = para.get('track', 0) * scale
            width = d.textlength(line, font=font) + track * (len(line) - 1)
            x -= width / 2 if para.get('center') else width if para.get('right') else 0
            for ch in line if track else [line]:
                d.text((x, y), ch, font=font, fill=255, anchor='ls')
                x += d.textlength(ch, font=font) + track
    return np.asarray(layer.rotate(-frame['angle'], resample=Image.BICUBIC, center=(ox, oy))) / 255.0


def render(img, page, scale):
    size = (img.shape[1], img.shape[0])
    region = np.zeros(img.shape[:2], bool)
    out = img
    for spec in page['erase']:
        spec = spec if isinstance(spec, dict) else {'poly': spec}
        r = polymask(size, spec['poly'], scale)
        opts = {k: spec[k] for k in ('chroma', 'contrast', 'halo', 'close') if k in spec}
        out = erase(out, r, scale, spec.get('mode', page.get('mode', 'ink')), spec.get('paper'), **opts)
        region |= r
    out = out.astype(np.float64)
    for frame in page['frames']:
        clip = polymask(size, frame['clip'], scale) if 'clip' in frame else region
        if 'paper' in frame:
            # Only on the sheet itself, so a word can run under a curl or off an edge.
            colour, tol = frame['paper']
            clip = clip & (np.abs(out - np.array(colour)).max(axis=-1) < tol)
        alpha = typeset(size, frame, scale) * clip * frame.get('opacity', 1.0)
        ink = np.array(frame.get('ink', INK), np.float64)
        out = out * (1 - alpha[..., None]) + ink * alpha[..., None]
        region |= clip
    return np.clip(out, 0, 255).round().astype(np.uint8), region


def build(leg, debug=None):
    page = PAGES[leg]
    src = Image.open(os.path.join(MENU, f'00{leg}.$dv'))
    out, region = render(np.asarray(src.convert('RGB')), page, 1)
    q = Image.fromarray(out).quantize(palette=src, dither=Image.Dither.NONE)
    bmp = src.copy()
    bmp.frombytes(np.where(region, np.asarray(q), np.asarray(src)).astype(np.uint8).tobytes())
    os.makedirs(os.path.join(MENU, 'en'), exist_ok=True)
    bmp.save(os.path.join(MENU, 'en', f'00{leg}.$dv'), format='BMP')
    if debug:
        os.makedirs(debug, exist_ok=True)
        bmp.convert('RGB').save(os.path.join(debug, f'leg{leg}.png'))
    if not NATIVE_ONLY:
        ai = np.asarray(Image.open(os.path.join(STORY, f'leg{leg}.webp')).convert('RGB'))
        ai_out, _ = render(ai, page, 4)
        os.makedirs(os.path.join(STORY, 'en'), exist_ok=True)
        Image.fromarray(ai_out).save(os.path.join(STORY, 'en', f'leg{leg}.webp'), quality=92, method=6)
        if debug:
            Image.fromarray(ai_out).save(os.path.join(debug, f'leg{leg}_ai.jpg'), quality=88)
    print(f'leg {leg}: written')


def main():
    args = [a for a in sys.argv[1:] if a not in ('--report', '--native-only')]
    debug = None
    if '--debug' in args:
        i = args.index('--debug')
        debug = args[i + 1]
        del args[i:i + 2]
    for leg in [int(a) for a in args] or sorted(PAGES):
        build(leg, debug)


if __name__ == '__main__':
    main()
