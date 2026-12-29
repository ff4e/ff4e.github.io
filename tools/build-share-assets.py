#!/usr/bin/env python3
"""
Build the link-preview card (public/og-card.jpg) from assets this repo already ships. The
browser icons are drawn by `tools/build-app-icon.mjs`.

Why these exist at all: pasted into Reddit, Discord, Mastodon, Slack, Teams or iMessage,
a URL with no Open Graph tags renders as bare text. The card is what decides whether the
link is clicked, so it is worth more than any wording in the post beside it. `index.html`
points `og:image` at the card.

Sources, both already in the repo and both descending from the GPL-released ALTAR data:

  * docs/screenshots/room-ncp.jpg — "Imprisoned" (NCP, room 32), 1440x969. The room is
    chosen for ONE reason: both fish sit together in the middle of it, shut inside the pink
    coral, against flat navy. The first version of this card used Mr. Cheops' House and the
    fish vanished into the gold brick — at the size of a Discord embed a room is only worth
    showing if the two fish read instantly, which is what the link is about.
  * public/cover.webp — the title-splash wordmark (fish-in-circle emblem + "FILLETS"),
    built by tools/build-cover.py from the credits logo and already committed with alpha.
    Reusing it keeps the card and the game's own splash the same mark.

The output is committed, so the normal site build needs neither Python nor this script.

Requires Pillow (`pip install Pillow`). Usage: `python3 tools/build-share-assets.py`.
"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SHOT = ROOT / "docs" / "screenshots" / "room-ncp.jpg"
COVER = ROOT / "public" / "cover.webp"
FONT_TEXT = ROOT / "public" / "fonts" / "Mulish.ttf"
FONT_CTA = ROOT / "public" / "fonts" / "Jost.ttf"

CARD = ROOT / "public" / "og-card.jpg"

CARD_W, CARD_H = 1200, 630


def load_font(path: Path, size: int, weight: int) -> ImageFont.FreeTypeFont:
    """The bundled faces are variable fonts; pick a weight rather than the default 400."""
    font = ImageFont.truetype(str(path), size)
    try:
        font.set_variation_by_axes([weight])
    except (OSError, AttributeError):
        pass  # FreeType without variable-font support: the default instance still reads fine.
    return font


def build_card() -> None:
    shot = Image.open(SHOT).convert("RGB")
    # Fit the width and take the height off the BOTTOM, not off both edges. The room is
    # 1.487:1 and the card is 1.91:1, so ~22% of the height has to go; the fish are in the
    # upper-middle and the bottom is coral floor, so a centred crop would eat the top coral
    # and push the fish down under the caption band. Anchoring at the top keeps them clear.
    scale = CARD_W / shot.width
    shot = shot.resize((CARD_W, round(shot.height * scale)), Image.LANCZOS)
    card = shot.crop((0, 0, CARD_W, CARD_H))

    # A bottom-up black band, so the wordmark and the call to action sit on something dark
    # whatever the screenshot happens to be doing underneath them. It has to reach nearly
    # opaque, not merely dark: the wordmark is feathered into black rather than cut out, so
    # over bright art any transparency here shows up as a rectangle around it. It starts
    # below the fish on purpose — see the crop above.
    band_top, band_full, band_max = 348, 424, 0.94
    shade = Image.new("L", (1, CARD_H), 0)
    for y in range(band_top, CARD_H):
        t = min(1.0, (y - band_top) / (band_full - band_top))
        shade.putpixel((0, y), round(255 * band_max * t * t))
    card = Image.composite(Image.new("RGB", card.size, (0, 0, 0)), card, shade.resize(card.size))

    # ...and pasted with a lighten, which is the same trick #intro-cover uses on its black
    # backdrop: black source pixels leave the card alone, so nothing boxes the mark in.
    cover = Image.open(COVER).convert("RGBA")
    mark_w = 440
    mark_h = round(cover.height * mark_w / cover.width)
    small = cover.resize((mark_w, mark_h), Image.LANCZOS)
    mark = Image.new("RGB", (mark_w, mark_h), (0, 0, 0))
    mark.paste(small, (0, 0), small)
    # Lifted, because the wordmark was drawn to glow out of a pure-black splash screen and
    # the band behind it here is not pure black. Without this the darkest letters sink.
    mark = mark.point(lambda v: min(255, round(v * 1.45)))
    box = (56, 428, 56 + mark_w, 428 + mark_h)
    card.paste(ImageChops.lighter(card.crop(box), mark), box)

    draw = ImageDraw.Draw(card)
    draw.text((60, 546), "A faithful web port of ALTAR's 1998 puzzle game",
              font=load_font(FONT_TEXT, 28, 500), fill=(205, 227, 236))
    draw.text((60, 584), "Play in your browser — ff4e.github.io",
              font=load_font(FONT_CTA, 29, 600), fill=(126, 214, 236))

    card.save(CARD, "JPEG", quality=88, optimize=True, progressive=True)
    print(f"wrote {CARD.relative_to(ROOT)} ({CARD_W}x{CARD_H}, {CARD.stat().st_size // 1024} kB)")


if __name__ == "__main__":
    build_card()
