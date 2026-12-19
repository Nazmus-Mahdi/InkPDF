"""Builds build/icon.png (512 px), build/icon.ico (16 to 256 px) and the title-bar logos
(build/logo-20.png ... logo-40.png) from build/logo-4096.png.

Usage: python tools/make-icons.py   (needs Pillow: pip install pillow)
Every size is a plain downscale of the logo (premultiplied Lanczos), with no extra filters.
"""
import io
import struct
from pathlib import Path
from PIL import Image

build = Path(__file__).resolve().parent.parent / 'build'
master = Image.open(build / 'logo-4096.png').convert('RGBA')


def render(s):
    # premultiplied resize, so transparent pixels don't bleed into the edges
    # Every size is a plain, faithful downscale of the owner's logo. Don't sharpen, boost colour or
    # firm up the glass for small sizes: that turned the thin lines into specks on the taskbar.
    return master.convert('RGBa').resize((s, s), Image.LANCZOS).convert('RGBA')


def png_bytes(im):
    b = io.BytesIO()
    im.save(b, 'PNG', optimize=True)
    return b.getvalue()


render(512).save(build / 'icon.png', optimize=True)

# Title-bar logo: drawn at 20 CSS px; one ready-made file per display scale (100% to 200%),
# so the window never has to shrink the 512 px picture itself (that looks soft and grainy).
for s in [20, 25, 30, 35, 40]:
    render(s).save(build / f'logo-{s}.png', optimize=True)

def dib_bytes(im):
    """32-bit BGRA bitmap entry (BITMAPINFOHEADER, rows bottom-up, empty AND mask)."""
    w, h = im.size
    head = struct.pack('<IiiHHIIiiII', 40, w, h * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    r, g, b, a = im.convert('RGBA').split()
    rows = Image.merge('RGBA', (b, g, r, a)).transpose(Image.FLIP_TOP_BOTTOM).tobytes()
    mask = b'\0' * (((w + 31) // 32) * 4 * h)
    return head + rows + mask


# ICO container. Every size Windows asks for at 100%, 125%, 150%, 175% and 200% display scale
# (taskbar, title bar, Start, Explorer), so it never resizes one itself. Sizes under 256 are plain
# bitmaps: Explorer shows a blank page for PNG-compressed small entries. Only 256 is PNG.
sizes = [16, 20, 24, 30, 32, 36, 40, 42, 48, 56, 60, 64, 72, 80, 96, 128, 256]
data = {s: png_bytes(render(s)) if s >= 256 else dib_bytes(render(s)) for s in sizes}
header = struct.pack('<HHH', 0, 1, len(sizes))
offset = 6 + 16 * len(sizes)
entries = b''
for s in sizes:
    entries += struct.pack('<BBBBHHII', 0 if s >= 256 else s, 0 if s >= 256 else s, 0, 0, 1, 32, len(data[s]), offset)
    offset += len(data[s])
ico = header + entries + b''.join(data[s] for s in sizes)
(build / 'icon.ico').write_bytes(ico)
# The PDF file icon in Explorer. Windows caches icons by file path, so this name changes whenever
# the logo does (otherwise Explorer keeps showing the old picture for PDF files).
LOGO_VERSION = 5  # bump when logo-4096.png changes, and update fileAssociations[0].icon in package.json
for old in build.glob('pdf-document*.ico'):
    old.unlink()
(build / f'pdf-document-v{LOGO_VERSION}.ico').write_bytes(ico)
print('icons written: icon.png, icon.ico, pdf-document-v*.ico, logo-20..40.png')
