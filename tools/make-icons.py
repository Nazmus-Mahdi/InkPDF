"""Builds build/icon.png (512 px), build/icon.ico (16 to 256 px) and the title-bar logos
(build/logo-20.png ... logo-40.png) from build/logo-4096.png.

Usage: python tools/make-icons.py   (needs Pillow: pip install pillow)
Sizes of 48 px and below get firmer glass, a little more colour and light sharpening,
so the translucent logo doesn't wash out on the taskbar.
"""
import io
import struct
from pathlib import Path
from PIL import Image, ImageEnhance, ImageFilter

build = Path(__file__).resolve().parent.parent / 'build'
master = Image.open(build / 'logo-4096.png').convert('RGBA')


def render(s):
    # premultiplied resize, so transparent pixels don't bleed into the edges
    im = master.convert('RGBa').resize((s, s), Image.LANCZOS).convert('RGBA')
    if s <= 48:
        k = 1.0 if s <= 32 else 0.5
        rgb = im.convert('RGB')
        rgb = ImageEnhance.Color(rgb).enhance(1.15 + 0.45 * k)
        rgb = ImageEnhance.Contrast(rgb).enhance(1.05 + 0.15 * k)
        rgb = rgb.filter(ImageFilter.UnsharpMask(radius=0.6, percent=70, threshold=0))
        # Firmer glass, but the faint halo at the very edge is dropped first: boosted, it shows as specks.
        alpha = im.getchannel('A').point(lambda v: 0 if v < 14 else round(255 * (v / 255) ** 0.6))
        im = Image.merge('RGBA', (*rgb.split(), alpha))
    return im


def png_bytes(im):
    b = io.BytesIO()
    im.save(b, 'PNG', optimize=True)
    return b.getvalue()


render(512).save(build / 'icon.png', optimize=True)

# Title-bar logo: drawn at 20 CSS px; one ready-made file per display scale (100% to 200%),
# so the window never has to shrink the 512 px picture itself (that looks soft and grainy).
for s in [20, 25, 30, 35, 40]:
    render(s).save(build / f'logo-{s}.png', optimize=True)

# ICO container with PNG-compressed images. Every size Windows asks for at 100%, 125%, 150%,
# 175% and 200% display scale (taskbar, title bar, Start, Explorer), so it never resizes one itself.
sizes = [16, 20, 24, 30, 32, 36, 40, 42, 48, 56, 60, 64, 72, 80, 96, 128, 256]
data = {s: png_bytes(render(s)) for s in sizes}
header = struct.pack('<HHH', 0, 1, len(sizes))
offset = 6 + 16 * len(sizes)
entries = b''
for s in sizes:
    entries += struct.pack('<BBBBHHII', 0 if s >= 256 else s, 0 if s >= 256 else s, 0, 0, 1, 32, len(data[s]), offset)
    offset += len(data[s])
(build / 'icon.ico').write_bytes(header + entries + b''.join(data[s] for s in sizes))
print('icons written: icon.png, icon.ico, logo-20..40.png')
