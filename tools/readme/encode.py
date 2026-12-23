"""Writes the finished README pictures as docs/images/<name>.webp: 4000 px wide, marked 600 dpi, see-through background.

    python tools/readme/encode.py [name ...]        # needs Pillow
"""
import glob, os, sys
from PIL import Image

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
raw, out = os.path.join(root, 'test-output', 'readme'), os.path.join(root, 'docs', 'images')
DPI, only = 600, sys.argv[1:]


def save(im, name, quality=88):
    exif = Image.Exif()
    exif[0x011A] = exif[0x011B] = float(DPI)  # X and Y resolution
    exif[0x0128] = 2  # per inch
    p = os.path.join(out, name + '.webp')
    im.save(p, 'WEBP', quality=quality, alpha_quality=95, method=6, exif=exif.tobytes())
    print(f'{name}: {im.width} x {im.height} px, {im.width / DPI:.1f} in at {DPI} dpi, {os.path.getsize(p) // 1024} KB')


for f in sorted(glob.glob(os.path.join(raw, 'out-*.png'))):
    name = os.path.basename(f)[4:-4]
    if not only or name in only:
        save(Image.open(f).convert('RGBA'), name)
if not only or 'logo' in only:
    save(Image.open(os.path.join(root, 'build', 'logo-4096.png')).convert('RGBA').resize((2400, 2400), Image.LANCZOS), 'logo', 92)
