"""Pen strokes for the README pictures: handwriting.json holds words as lines of (x, y, pressure).

The words are written in the real app with its real pen (capture.mjs plays the strokes back as pen
input), so the ink in the pictures is Ink PDF's own. The lines come from the middle of the letters of a
handwriting font that comes with Windows; its thick and thin parts become pen pressure.

    python tools/readme/handwriting.py        # needs Pillow, numpy, scipy, scikit-image
"""
import json, math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt, gaussian_filter1d
from skimage.morphology import skeletonize

FONTS = {'ink': 'C:/Windows/Fonts/Inkfree.ttf', 'print': 'C:/Windows/Fonts/segoepr.ttf', 'brad': 'C:/Windows/Fonts/BRADHITC.TTF'}
EM = 220
WORDS = json.load(open(os.path.join(os.path.dirname(__file__), 'words.json'), encoding='utf8'))


def paths(skel):
    """The skeleton as lines: from every end, straight on through crossings, then the closed loops."""
    pts = {(int(y), int(x)) for y, x in zip(*np.nonzero(skel))}
    around = [(dy, dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dy or dx]
    near = lambda p: [(p[0] + dy, p[1] + dx) for dy, dx in around if (p[0] + dy, p[1] + dx) in pts]
    used, out = set(), []

    def walk(p):
        line = [p]
        used.add(p)
        while True:
            free = [q for q in near(line[-1]) if q not in used]
            if not free:
                # A line may close on itself.
                if len(line) > 12 and any(q == line[0] for q in near(line[-1])):
                    line.append(line[0])
                return line
            if len(line) > 5:
                dy, dx = line[-1][0] - line[-6][0], line[-1][1] - line[-6][1]
            elif len(line) > 1:
                dy, dx = line[-1][0] - line[0][0], line[-1][1] - line[0][1]
            else:
                dy, dx = 0, 1
            free.sort(key=lambda q: -((q[0] - line[-1][0]) * dy + (q[1] - line[-1][1]) * dx) / math.hypot(q[0] - line[-1][0], q[1] - line[-1][1]))
            for q in free[1:]:
                pass
            used.add(free[0])
            line.append(free[0])

    ends = sorted((p for p in pts if len(near(p)) == 1), key=lambda p: (p[1], p[0]))
    for p in ends + sorted(pts, key=lambda p: (p[1], p[0])):
        if p in used:
            continue
        line = walk(p)
        # What is left at a crossing is a stub, not a stroke.
        if len(line) >= 7 or not any(q in used and q not in line for p2 in line for q in near(p2)):
            out.append(line)
    return out


def write(text, font):
    f = ImageFont.truetype(FONTS[font], EM)
    box = f.getbbox(text)
    im = Image.new('L', (box[2] + 40, box[3] + 60), 0)
    ImageDraw.Draw(im).text((20, 20), text, font=f, fill=255)
    a = np.array(im) > 110
    width = distance_transform_edt(a)
    strokes = []
    for line in paths(skeletonize(a)):
        ys, xs = np.array(line, float).T
        w = np.array([width[p] for p in line])
        if len(line) > 8:
            closed = line[0] == line[-1]
            mode = 'wrap' if closed else 'nearest'
            ys, xs, w = (gaussian_filter1d(v, s, mode=mode) for v, s in ((ys, 2.6), (xs, 2.6), (w, 6)))
        step = 5
        idx = list(range(0, len(line), step))
        if idx[-1] != len(line) - 1:
            idx.append(len(line) - 1)
        strokes.append([[round((xs[i] - 20) / EM, 4), round((ys[i] - 20) / EM, 4), round(float(w[i]), 2)] for i in idx])
    top = max(p[2] for s in strokes for p in s)
    for s in strokes:
        for p in s:
            p[2] = round(0.3 + 0.55 * p[2] / top, 3)
        if len(s) == 1:
            s.append([s[0][0] + 0.004, s[0][1] + 0.004, s[0][2]])
    strokes.sort(key=lambda s: min(p[0] for p in s))
    return {'w': round(max(p[0] for s in strokes for p in s), 3), 's': strokes}


out = {k: write(v['t'], v.get('f', 'ink')) for k, v in WORDS.items()}
json.dump(out, open(os.path.join(os.path.dirname(__file__), 'handwriting.json'), 'w'), separators=(',', ':'))
print({k: (len(v['s']), v['w']) for k, v in out.items()})
