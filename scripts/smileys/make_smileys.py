#!/usr/bin/env python3
"""Draws MOL's original animated pixel smileys.

Every smiley is drawn on a 20x20 pixel grid, scaled 2x with nearest-neighbour
and saved as a looping APNG at packages/web/public/smileys/<id>.png. The ids
must match SMILEYS in packages/shared/src/rich.ts.

    python scripts/smileys/make_smileys.py [--sheet sheet.png] [--frames prefix]

--sheet writes a contact sheet of the first frames; --frames writes strips of
every frame for checking the animations.
"""
import argparse
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'packages', 'web', 'public', 'smileys')
N = 20
SCALE = 2

PAL = {
    'O': (104, 62, 0),  # outline
    'Y': (255, 214, 40),  # face
    'H': (255, 244, 160),  # highlight
    'S': (238, 160, 16),  # shade
    'K': (40, 24, 8),  # eyes and mouths
    'W': (255, 255, 255),
    'w': (214, 222, 232),
    'R': (228, 36, 40),
    'r': (140, 14, 24),
    'P': (255, 120, 150),
    'p': (255, 168, 176),
    'B': (40, 130, 250),
    'b': (150, 210, 255),
    'G': (60, 176, 56),
    'g': (20, 104, 30),
    'L': (156, 230, 120),
    'V': (150, 70, 210),
    'v': (204, 160, 244),
    'N': (128, 74, 24),
    'n': (196, 136, 66),
    'T': (128, 128, 140),
    't': (188, 190, 200),
    'D': (60, 62, 76),
    'A': (255, 140, 0),
    'a': (255, 226, 90),
    'C': (40, 200, 220),
    'M': (230, 50, 160),
    'm': (255, 140, 210),
    'E': (90, 50, 10),
    'Q': (236, 176, 0),  # gold
}


def parse(art):
    if not isinstance(art, str):
        return art
    return [l.strip() for l in art.split('\n') if l.strip()]


def new():
    return np.zeros((N, N, 4), np.uint8)


def rgba(col):
    if isinstance(col, str):
        col = PAL[col]
    return (*col, 255) if len(col) == 3 else col


def put(c, x, y, col):
    if 0 <= x < N and 0 <= y < N:
        c[y, x] = rgba(col) if col is not None else (0, 0, 0, 0)


def stamp(c, art, x0, y0, pal=None, flip=False):
    """Draws ASCII art: '.' skips, '_' erases, other letters are PAL colours."""
    for j, row in enumerate(parse(art)):
        if flip:
            row = row[::-1]
        for i, ch in enumerate(row):
            if ch in '. ':
                continue
            if ch == '_':
                put(c, x0 + i, y0 + j, None)
                continue
            put(c, x0 + i, y0 + j, (pal or {}).get(ch) or PAL[ch])


def edge(m):
    p = np.pad(m, 1)
    inner = p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
    return m & ~inner


def mix(a, b, t):
    return tuple(int(round(a[i] * (1 - t) + b[i] * t)) for i in range(3))


def blob(c, m, fill, outline='O', shade=None, hi=None, light=(-1, -1)):
    """Fills a mask with a 1px outline, a shaded rim away from the light and a small highlight."""
    fill = PAL[fill] if isinstance(fill, str) else fill
    shade = shade or mix(fill, (90, 30, 0), 0.22)
    hi = hi or mix(fill, (255, 255, 255), 0.55)
    ys, xs = np.nonzero(m)
    cx, cy = xs.mean() + 0.5, ys.mean() + 0.5
    e = edge(m)
    ring = edge(m & ~e)
    r = math.sqrt(m.sum() / math.pi)
    hx, hy = cx + light[0] * r * 0.5, cy + light[1] * r * 0.52
    for y, x in zip(ys, xs):
        u, v = x + 0.5 - cx, y + 0.5 - cy
        col = fill
        if ring[y, x] and u * light[0] + v * light[1] < -1.5:
            col = shade
        elif (x + 0.5 - hx) ** 2 / 2.2 + (y + 0.5 - hy) ** 2 / 0.9 < 1.0:
            col = hi
        put(c, x, y, col)
    for y, x in zip(*np.nonzero(e)):
        put(c, x, y, outline)
    return c


def circle_mask(d, ox=0, oy=0):
    m = np.zeros((N, N), bool)
    r = d / 2
    for y in range(d):
        h = r * r - (y + 0.5 - r) ** 2
        if h <= 0:
            continue
        h = math.sqrt(h)
        for x in range(d):
            if abs(x + 0.5 - r) <= h:
                X, Y = ox + x, oy + y
                if 0 <= X < N and 0 <= Y < N:
                    m[Y, X] = True
    return m


class Face:
    """A round face. Feature coordinates are written for the full 20px face and shifted for smaller ones."""

    def __init__(self, d=20, ox=0, oy=0, fill=None, shade=None, hi=None):
        self.d, self.ox, self.oy = d, ox, oy
        self.fill = fill or PAL['Y']
        self.shade = shade or (PAL['S'] if fill is None else None)
        self.hi = hi or (PAL['H'] if fill is None else None)
        self.dx = round(ox + d / 2 - 10)
        self.dy = round(oy + d / 2 - 10)

    def draw(self, c=None):
        c = new() if c is None else c
        return blob(c, circle_mask(self.d, self.ox, self.oy), self.fill, shade=self.shade, hi=self.hi)

    def s(self, c, art, x, y, flip=False, pal=None):
        stamp(c, art, x + self.dx, y + self.dy, pal=pal, flip=flip)


# ---------------------------------------------------------------- features

EYE = ['KK', 'KK', 'KK']
EYE_LOW = ['KK', 'KK']
BLINK = ['KK']
HAPPY = ['.KK.', 'K..K']
LINE3 = ['KKK']
SMILE = ['K........K', '.K......K.', '..KKKKKK..']
SMALL_SMILE = ['K......K', '.KKKKKK.']
FROWN = ['..KKKKKK..', '.K......K.', 'K........K']
FLAT = ['KKKKKK']
GRIN = [
    'KKKKKKKKKKKK',
    'KWWWWWWWWWWK',
    '.KrrrrrrrrK.',
    '..KrrPPrrK..',
    '...KKKKKK...',
]
GRIN_HALF = [
    'KKKKKKKKKKKK',
    'KWWWWWWWWWWK',
    '.KrrrrrrrrK.',
    '..KKKKKKKK..',
]
O_SMALL = ['.KK.', 'KrrK', 'KrrK', '.KK.']
O_BIG = ['.KKKK.', 'KrrrrK', 'KrrrrK', 'KrPPrK', '.KKKK.']
BROW_ANGRY_L = ['KK..', '..KK']
BROW_ANGRY_R = ['..KK', 'KK..']
BROW_SAD_L = ['..KK', 'KK..']
BROW_SAD_R = ['KK..', '..KK']
WIDE_EYE = ['.KKK.', 'KWWWK', 'KWKWK', 'KWWWK', '.KKK.']
HEART_BIG = ['.R.R.', 'RRRRR', 'RRRRR', '.RRR.', '..R..']
HEART_SMALL = ['R.R', 'RRR', '.R.']
DROP = ['.b.', '.b.', 'bBB', 'BBB', '.B.']


def eyes(f, c, l=EYE, r=None, y=6, lx=None, rx=None, look=0):
    """Draws a pair of eyes centred on columns 6.5 and 12.5."""
    r = r or l
    wl, wr = len(l[0]), len(r[0])
    lx = lx if lx is not None else 7 - (wl + 1) // 2
    rx = rx if rx is not None else 13 - (wr + 1) // 2
    f.s(c, l, lx + look, y)
    f.s(c, r, rx + look, y)


def mouth_wave(f, c, phase, y=13, x0=5, x1=14):
    for x in range(x0, x1 + 1):
        up = ((x + phase) // 2) % 2 == 0
        f.s(c, ['K'], x, y if up else y + 1)


def blush(f, c, col='p', y=10, w=3):
    f.s(c, [col * w], 2, y)
    f.s(c, [col * w], 18 - w, y)


def face_frames(f, draw, timing):
    """draw(c, state) adds features for one animation state; timing is [(state, ms), ...]."""
    out = []
    for state, ms in timing:
        c = f.draw()
        draw(c, state)
        out.append((c, ms))
    return out


def frames_of(draw, timing):
    """Like face_frames, for smileys that draw their own background."""
    out = []
    for state, ms in timing:
        c = new()
        draw(c, state)
        out.append((c, ms))
    return out


SMILEYS = {}


def smiley(fn):
    SMILEYS[fn.__name__.removeprefix('s_')] = fn
    return fn


def blinker(f, open_draw, mouth):
    def draw(c, st):
        if st == 'open':
            open_draw(c)
        else:
            eyes(f, c, BLINK, y=8)
        mouth(c)

    return face_frames(f, draw, [('open', 2600), ('shut', 130), ('open', 260), ('shut', 110)])


# ---------------------------------------------------------------- the original sixteen

@smiley
def s_smile():
    f = Face()
    return blinker(f, lambda c: eyes(f, c), lambda c: f.s(c, SMILE, 5, 12))


@smiley
def s_frown():
    f = Face()

    def draw(c, st):
        f.s(c, BROW_SAD_L, 4, 3)
        f.s(c, BROW_SAD_R, 12, 3)
        if st == 'shut':
            eyes(f, c, BLINK, y=8)
        else:
            eyes(f, c)
        f.s(c, FROWN, 5, 14 if st == 'quiver' else 13)

    return face_frames(f, draw, [('open', 1800), ('quiver', 160), ('open', 160), ('quiver', 160), ('open', 900), ('shut', 130)])


@smiley
def s_wink():
    f = Face()

    def draw(c, st):
        if st == 'open':
            eyes(f, c)
            f.s(c, SMILE, 5, 12)
        else:
            f.s(c, EYE, 6, 6)
            f.s(c, ['.KKK', 'K...'], 11, 7)
            f.s(c, ['K........K', '.K.....KK.', '..KKKKK...'], 5, 12)

    return face_frames(f, draw, [('open', 1400), ('wink', 1300)])


TONGUE = ['KPPPK', 'KPPPK', 'KPrPK', '.KKK.']


@smiley
def s_tongue():
    f = Face()

    def draw(c, st):
        eyes(f, c)
        f.s(c, ['KKKKKKKKKK'], 5, 12)
        f.s(c, TONGUE, 8 if st == 'a' else 9, 13)

    return face_frames(f, draw, [('a', 380), ('b', 380)])


@smiley
def s_surprised():
    f = Face()

    def draw(c, st):
        if st == 'big':
            f.s(c, ['KKK'], 5, 3)
            f.s(c, ['KKK'], 12, 3)
            eyes(f, c, ['KK', 'KK', 'KK', 'KK'], y=5)
            f.s(c, O_BIG, 7, 11)
        else:
            f.s(c, ['KKK'], 5, 4)
            f.s(c, ['KKK'], 12, 4)
            eyes(f, c)
            f.s(c, O_SMALL, 8, 12)

    return face_frames(f, draw, [('small', 1100), ('big', 900)])


@smiley
def s_kiss():
    f = Face()

    def draw(c, st):
        eyes(f, c, HAPPY)
        blush(f, c, 'p', y=10, w=2)
        f.s(c, ['.KK', 'KRR', '.KK'] if st else ['.KK.', 'KRRK', '.KK.', 'KRRK', '.KK.'], 9, 12)
        if st:
            stamp(c, HEART_SMALL, *st)

    return face_frames(f, draw, [(None, 1200), ((12, 10), 150), ((14, 7), 150), ((15, 4), 150), ((16, 1), 150)])


@smiley
def s_yell():
    f = Face(fill=(255, 176, 40), shade=(226, 110, 10), hi=(255, 226, 140))

    def draw(c, st):
        sx = {'l': -1, 'r': 1}.get(st, 0)
        f.s(c, BROW_ANGRY_L, 4 + sx, 3)
        f.s(c, BROW_ANGRY_R, 12 + sx, 3)
        eyes(f, c, look=sx)
        f.s(c, ['..KKKK..', '.KrrrrK.', 'KrrrrrrK', 'KrrrrrrK', 'KrPPPPrK', '.KKKKKK.'], 6 + sx, 11)

    return face_frames(f, draw, [('c', 900), ('l', 70), ('r', 70), ('l', 70), ('r', 70)])


SHADES = [
    'KKKKKKKKKKKKKK',
    'KDDDDKKKKDDDDK',
    'KDDDDK..KDDDDK',
    '.KKKK....KKKK.',
]


@smiley
def s_cool():
    f = Face()

    def draw(c, g):
        f.s(c, SHADES, 3, 5)
        if g:
            f.s(c, ['.W', 'W.'], g, 6)
        f.s(c, ['.........K', 'K.......K.', '.KKKKKKK..'], 5, 12)

    return face_frames(f, draw, [(None, 1700), (4, 70), (6, 70), (12, 70), (14, 70)])


DOLLAR = ['.G.', 'GGG', 'G..', 'GGG', '..G', 'GGG', '.G.']
BILL = [
    'gggggggggggg',
    'gLLLLGGLLLLg',
    'gLLLGLLGLLLg',
    'gLLLLGGLLLLg',
    'gggggggggggg',
]


@smiley
def s_money():
    f = Face()

    def draw(c, st):
        if st == '$':
            f.s(c, DOLLAR, 5, 2)
            f.s(c, DOLLAR, 12, 2)
        else:
            eyes(f, c)
        f.s(c, ['K..........K', '.KKKKKKKKKK.'], 4, 11)
        f.s(c, BILL, 5 if st == 'r' else 4, 12)

    return face_frames(f, draw, [('e', 1000), ('r', 160), ('e', 160), ('$', 900)])


SHOE = [
    '..KKKKK.....',
    '.KRRRRRK....',
    'KRRRRRRRK...',
    'KWWWRRRRRK..',
    '.KKKWRRRRRK.',
    '....KWRRRRRK',
    '.....KWRRRRK',
]


@smiley
def s_foot():
    f = Face()

    def draw(c, st):
        f.s(c, BROW_SAD_L, 4, 2)
        f.s(c, BROW_SAD_R, 12, 2)
        eyes(f, c, y=5)
        f.s(c, ['.KKKKKK.', 'KrrrrrrK', 'KrrrrrrK', '.KKKKKK.'], 4, 12)
        f.s(c, SHOE, 6 if st == 'a' else 7, 12 if st == 'a' else 13)

    return face_frames(f, draw, [('a', 420), ('b', 420)])


@smiley
def s_embarrassed():
    f = Face()

    def draw(c, st):
        eyes(f, c, EYE_LOW, y=7, look=0 if st == 'up' else -1)
        f.s(c, ['.KK.KK.', 'K..K..K'], 7, 13)
        blush(f, c, 'p' if st == 'a' else 'R', y=10)
        if st != 'a':
            blush(f, c, 'p', y=11, w=3)

    return face_frames(f, draw, [('a', 900), ('b', 900), ('up', 300)])


HALO = ['..QQQQQQ..', 'QQ......QQ', '..QQQQQQ..']


@smiley
def s_innocent():
    f = Face(d=18, ox=1, oy=2)

    def draw(c, sp):
        stamp(c, HALO, 5, 0)
        if sp:
            put(c, sp, 0, 'W')
        f.draw(c)
        eyes(f, c, EYE_LOW, y=6)
        f.s(c, SMALL_SMILE, 6, 12)
        blush(f, c, 'p', y=10, w=2)

    return frames_of(draw, [(None, 1400), (8, 120), (10, 120), (12, 120)])


@smiley
def s_undecided():
    f = Face()

    def draw(c, st):
        eyes(f, c, look=-1 if st == 'a' else 1)
        f.s(c, ['KKK.......', '...KKKK...', '.......KKK'] if st == 'a' else ['.......KKK', '...KKKK...', 'KKK.......'], 5, 12)

    return face_frames(f, draw, [('a', 1000), ('b', 1000)])


@smiley
def s_cry():
    f = Face()

    def draw(c, y):
        f.s(c, BROW_SAD_L, 4, 3)
        f.s(c, BROW_SAD_R, 12, 3)
        eyes(f, c)
        f.s(c, FROWN, 5, 13)
        f.s(c, ['B'], 6, 9)
        if y:
            f.s(c, ['b', 'B', 'B'] if y < 16 else ['B', 'B'], 5 if y < 13 else 4, y)

    return face_frames(f, draw, [(None, 700)] + [(y, 140) for y in (9, 11, 13, 15, 17)])


@smiley
def s_sealed():
    f = Face()

    def draw(c, st):
        eyes(f, c, look={'l': -1, 'r': 1}.get(st, 0))
        f.s(c, ['.T.T.T.T..', 'KKKKKKKKKK', '..T.T.T.T.'], 5, 12)
        f.s(c, ['tT', 'TT', '.T'], 15, 12)

    return face_frames(f, draw, [('c', 900), ('l', 600), ('c', 300), ('r', 600)])


@smiley
def s_laugh():
    f = Face()

    def draw(c, st):
        eyes(f, c, HAPPY, y=5 if st == 'a' else 6)
        f.s(c, GRIN if st == 'a' else GRIN_HALF, 4, 11)

    return face_frames(f, draw, [('a', 240), ('b', 240)])


# ---------------------------------------------------------------- more faces

SQUINT_L = ['K..', '.KK', 'K..']
SQUINT_R = ['..K', 'KK.', '..K']


@smiley
def s_lol():
    f = Face()

    def draw(c, st):
        sx = 0 if st == 'a' else 1
        f.s(c, SQUINT_L, 5 + sx, 6)
        f.s(c, SQUINT_R, 12 + sx, 6)
        f.s(c, GRIN, 4 + sx, 11)
        f.s(c, ['b.', '.B', 'B.'] if st == 'a' else ['.b', 'B.', '.B'], 2, 8)
        f.s(c, ['.b', 'B.', '.B'] if st == 'a' else ['b.', '.B', 'B.'], 16, 8)

    return face_frames(f, draw, [('a', 140), ('b', 140)])


@smiley
def s_angry():
    def frame(fill, shade, hi, steam):
        f = Face(fill=fill, shade=shade, hi=hi)
        c = f.draw()
        f.s(c, BROW_ANGRY_L, 4, 4)
        f.s(c, BROW_ANGRY_R, 12, 4)
        eyes(f, c, EYE_LOW, y=7)
        f.s(c, FROWN, 5, 13)
        if steam:
            stamp(c, ['.t.', 'tTt', 'T..'] if steam == 1 else ['t..', 'tTt', '.T.'], 0, 0)
            stamp(c, ['.t.', 'tTt', '..T'] if steam == 1 else ['..t', 'tTt', '.T.'], 17, 0)
        return c

    y = (PAL['Y'], PAL['S'], PAL['H'])
    o = ((255, 150, 40), (220, 90, 10), (255, 210, 130))
    r = ((236, 64, 40), (170, 24, 16), (255, 150, 120))
    return [(frame(*y, 0), 700), (frame(*o, 0), 160), (frame(*r, 1), 260), (frame(*r, 2), 260), (frame(*r, 1), 260), (frame(*o, 0), 160)]


@smiley
def s_love():
    f = Face()

    def draw(c, st):
        if st == 'big':
            f.s(c, HEART_BIG, 4, 5)
            f.s(c, HEART_BIG, 11, 5)
        else:
            f.s(c, HEART_SMALL, 5, 6)
            f.s(c, HEART_SMALL, 12, 6)
        f.s(c, SMILE, 5, 12)

    return face_frames(f, draw, [('big', 420), ('small', 300)])


@smiley
def s_sick():
    f = Face(fill=(176, 214, 84), shade=(110, 160, 40), hi=(220, 240, 160))

    def draw(c, st):
        f.s(c, ['KKK', '.KK'], 5, 6)
        f.s(c, ['KKK', 'KK.'], 12, 6)
        f.s(c, ['gg'], 6, 9)
        f.s(c, ['gg'], 12, 9)
        mouth_wave(f, c, 0 if st == 'a' else 2, y=13)

    return face_frames(f, draw, [('a', 420), ('b', 420)])


Z = ['BBBB', '..B.', '.B..', 'BBBB']


@smiley
def s_sleepy():
    f = Face()
    zs = [(14, 3), (15, 1), (16, 0)]

    def draw(c, st):
        eyes(f, c, LINE3, y=8)
        f.s(c, ['.KK.', 'KrrK', '.KK.'] if st % 2 else ['.KK.', 'KrrK', 'KrrK', '.KK.'], 8, 13)
        stamp(c, Z, *zs[st])

    return face_frames(f, draw, [(0, 500), (1, 500), (2, 500)])


HORN = ['O...', 'ORO.', 'ORRO']


@smiley
def s_devil():
    f = Face(d=18, ox=1, oy=2, fill=(160, 84, 214), shade=(104, 40, 150), hi=(214, 170, 250))

    def draw(c, st):
        f.draw(c)
        stamp(c, HORN, 1, 0)
        stamp(c, HORN, 15, 0, flip=True)
        f.s(c, BROW_ANGRY_L, 4, 3 if st == 'a' else 2)
        f.s(c, BROW_ANGRY_R, 12, 3)
        eyes(f, c, EYE_LOW, y=6)
        if st == 'a':
            f.s(c, ['K........K', '.KKKKKKKK.'], 5, 12)
        else:
            f.s(c, ['KKKKKKKKKK', '.KWKWWKWK.', '..KKKKKK..'], 5, 11)

    return frames_of(draw, [('a', 1300), ('b', 600)])


WING_UP = ['..T.', '.TWT', 'TWWT', 'TWWT', 'TWT.', 'TT..']
WING_DOWN = ['....', '....', 'TT..', 'TWTT', 'TWWT', '.TWT', '..TT']


@smiley
def s_angel():
    f = Face(d=16, ox=2, oy=4)

    def draw(c, st):
        w = WING_UP if st == 'up' else WING_DOWN
        stamp(c, w, 0, 7)
        stamp(c, w, 16, 7, flip=True)
        f.draw(c)
        stamp(c, ['.QQQQQQ.', 'Q......Q', '.QQQQQQ.'], 6, 0)
        eyes(f, c, HAPPY, y=6)
        f.s(c, SMALL_SMILE, 6, 12)

    return frames_of(draw, [('up', 360), ('down', 360)])


PARTY_HAT = [
    '...aa....',
    '...aMK...',
    '...KMMK..',
    '..KaaaK..',
    '..KMMMMK.',
    '.KMMMMMK.',
    '.KaaaaaaK',
]


@smiley
def s_party():
    f = Face(d=18, ox=0, oy=2)
    conf = {0: [(17, 1, 'B'), (19, 4, 'G'), (0, 0, 'R'), (16, 3, 'a')], 1: [(18, 0, 'R'), (17, 3, 'B'), (1, 1, 'G'), (19, 2, 'M')]}

    def draw(c, st):
        f.draw(c)
        stamp(c, PARTY_HAT, 5, 0)
        eyes(f, c, HAPPY, y=6)
        f.s(c, ['.KK.', 'K..K', '.KK.'], 9, 12)
        if st == 0:
            stamp(c, ['BMBMBMa', 'BMBMBMa'], 13, 13)
        else:
            stamp(c, ['BMa', 'M.M', '.a.'], 13, 13)
        for x, y, col in conf[st]:
            put(c, x, y, col)

    return frames_of(draw, [(0, 420), (1, 420)])


@smiley
def s_confused():
    f = Face()

    def draw(c, st):
        f.s(c, ['KK'], 6, 4)
        f.s(c, ['.KK', 'K..'], 12, 3)
        eyes(f, c)
        mouth_wave(f, c, 0 if st == 'a' else 2, y=13, x0=6, x1=13)
        stamp(c, ['BBB', '..B', '.B.', '...', '.B.'], 16, 0 if st == 'a' else 1)

    return face_frames(f, draw, [('a', 600), ('b', 600)])


GLASSES = [
    '.KKKK....KKKK.',
    'KWWWWKKKKWWWWK',
    'KWKKWK..KWKKWK',
    'KWKKWK..KWKKWK',
    '.KKKK....KKKK.',
]
GLASSES_SHUT = [
    '.KKKK....KKKK.',
    'KWWWWKKKKWWWWK',
    'KWWWWK..KWWWWK',
    'KKKKKK..KKKKKK',
    '.KKKK....KKKK.',
]


@smiley
def s_nerd():
    f = Face()

    def draw(c, st):
        f.s(c, GLASSES if st == 'open' else GLASSES_SHUT, 3, 4)
        f.s(c, SMALL_SMILE, 6, 13)
        f.s(c, ['KWWK', '.KK.'], 8, 15)

    return face_frames(f, draw, [('open', 2400), ('shut', 140)])


@smiley
def s_smirk():
    f = Face()

    def draw(c, st):
        f.s(c, ['KKK'], 5, 5)
        f.s(c, ['KKK'], 12, 4 if st == 'up' else 5)
        eyes(f, c, EYE_LOW, y=7)
        f.s(c, ['.........K', '........K.', '..KKKKKK..'], 5, 12)

    return face_frames(f, draw, [('flat', 1100), ('up', 300), ('flat', 200), ('up', 300)])


@smiley
def s_happy():
    f = Face()

    def draw(c, st):
        dy = 0 if st == 'a' else 1
        eyes(f, c, HAPPY, y=6 + dy)
        f.s(c, ['K......K', '.KrrrrK.', '..KKKK..'], 6, 12 + dy)
        blush(f, c, 'p', y=10 + dy)

    return face_frames(f, draw, [('a', 360), ('b', 360)])


@smiley
def s_silly():
    f = Face()

    def draw(c, st):
        f.s(c, EYE, 6, 6)
        f.s(c, ['.KKK', 'K...'], 11, 7)
        f.s(c, ['KKKKKKKKKK'], 5, 12)
        f.s(c, TONGUE, 9 if st == 'a' else 10, 13)

    return face_frames(f, draw, [('a', 260), ('b', 260)])


@smiley
def s_shocked():
    f = Face()

    def draw(c, st):
        sx = {'l': -1, 'r': 1}.get(st, 0)
        f.s(c, ['KKK'], 5 + sx, 2)
        f.s(c, ['KKK'], 12 + sx, 2)
        eyes(f, c, WIDE_EYE, y=4, look=sx)
        f.s(c, O_SMALL, 8 + sx, 12)

    return face_frames(f, draw, [('c', 1100), ('l', 60), ('r', 60), ('l', 60), ('r', 60)])


@smiley
def s_neutral():
    f = Face()
    return blinker(f, lambda c: eyes(f, c), lambda c: f.s(c, FLAT, 7, 14))


@smiley
def s_meh():
    f = Face()

    def draw(c, y):
        f.s(c, ['KKKK'], 4, 7)
        f.s(c, ['KKKK'], 12, 7)
        f.s(c, FLAT, 7, 14)
        if y is not None:
            f.s(c, DROP, 15, y)

    return face_frames(f, draw, [(None, 700), (3, 260), (4, 260), (5, 260), (6, 500)])


@smiley
def s_nervous():
    f = Face()

    def draw(c, y):
        f.s(c, BROW_SAD_L, 4, 3)
        f.s(c, BROW_SAD_R, 12, 3)
        eyes(f, c, look=-1 if y == 6 else 0)
        f.s(c, ['KKKKKKKKKK', 'KWWKWWKWWK', 'KKKKKKKKKK'], 5, 12)
        if y is not None:
            f.s(c, DROP, 15, y)

    return face_frames(f, draw, [(None, 600), (3, 220), (4, 220), (5, 220), (6, 600)])


SWIRL = ['.KKK.', 'K...K', 'K.K.K', 'K...K', '.KKK.']
SWIRL_GAPS = [[(2, 0), (3, 0)], [(4, 2), (4, 3)], [(2, 4), (1, 4)], [(0, 2), (0, 1)]]


@smiley
def s_dizzy():
    f = Face()

    def draw(c, k):
        for x0 in (4, 11):
            f.s(c, SWIRL, x0, 4)
            for gx, gy in SWIRL_GAPS[k]:
                f.s(c, ['Y'], x0 + gx, 4 + gy)
        mouth_wave(f, c, k, y=13, x0=6, x1=13)

    return face_frames(f, draw, [(k, 140) for k in range(4)])


@smiley
def s_dead():
    f = Face(fill=(232, 210, 120), shade=(196, 156, 60), hi=(250, 236, 180))

    def draw(c, st):
        f.s(c, ['K.K', '.K.', 'K.K'], 5, 6)
        f.s(c, ['K.K', '.K.', 'K.K'], 12, 6)
        f.s(c, FLAT, 7, 14)
        if st == 't':
            f.s(c, ['KPK', 'KPK', '.K.'], 10, 14)

    return face_frames(f, draw, [('n', 1300), ('t', 900)])


@smiley
def s_drool():
    f = Face()

    def draw(c, n):
        eyes(f, c, HAPPY, y=5)
        f.s(c, ['KKKKKKKKKK', '.KrrrrrrK.', '..KKKKKK..'], 5, 12)
        if n:
            f.s(c, ['b'] * n if n < 4 else ['b', '.', 'b', 'B'], 13, 14)

    return face_frames(f, draw, [(0, 500), (1, 220), (2, 220), (3, 320), (4, 200)])


HAND_CHIN = [
    '.OOO.....',
    'OYYYO....',
    'OYYYOOOO.',
    'OYYYYYYYO',
    'OYYOYYYYO',
    'OYYYOYYYO',
    '.OYYYYYO.',
    '..OOOOO..',
]


@smiley
def s_think():
    f = Face()

    def draw(c, n):
        f.s(c, ['KK.'], 6, 4)
        f.s(c, ['.KK', 'K..'], 12, 3)
        f.s(c, EYE, 7, 6)
        f.s(c, EYE, 13, 6)
        f.s(c, ['KKKK.', '....K'], 8, 13)
        stamp(c, HAND_CHIN, 3, 13 if n == 2 else 12, pal={'Y': (255, 238, 150)})
        for i, (x, y) in enumerate([(15, 1), (17, 0), (19, 0)]):
            if i < n:
                put(c, x, y, 'D')

    return face_frames(f, draw, [(0, 500), (1, 400), (2, 400), (3, 900)])


NOTE = ['.KK', '.K.', 'KK.', 'KK.']


@smiley
def s_whistle():
    f = Face()
    notes = [(15, 3), (16, 1), (17, -1)]

    def draw(c, i):
        eyes(f, c, EYE_LOW, y=7, look=-1)
        f.s(c, ['KK..'], 5, 4)
        f.s(c, ['..KK'], 12, 4)
        f.s(c, ['.KK.', 'KrrK', '.KK.'], 10, 13)
        stamp(c, NOTE, *notes[i])

    return face_frames(f, draw, [(0, 360), (1, 360), (2, 360)])


@smiley
def s_rofl():
    f = Face()
    c0 = f.draw()
    f.s(c0, SQUINT_L, 5, 6)
    f.s(c0, SQUINT_R, 12, 6)
    f.s(c0, GRIN, 4, 11)
    f.s(c0, ['b', 'B'], 3, 9)
    f.s(c0, ['b', 'B'], 16, 9)
    return [(np.ascontiguousarray(np.rot90(c0, -k, axes=(0, 1))), 160) for k in range(4)]


@smiley
def s_sob():
    f = Face()

    def draw(c, ph):
        f.s(c, BROW_SAD_L, 4, 4)
        f.s(c, BROW_SAD_R, 12, 4)
        f.s(c, LINE3, 5, 7)
        f.s(c, LINE3, 12, 7)
        f.s(c, ['..KKKK..', '.KrrrrK.', 'KrrPPrrK', 'KKKKKKKK'], 6, 12)
        for y in range(8, 19):
            col = 'B' if (y + ph) % 3 else 'b'
            f.s(c, [col], 5, y)
            f.s(c, [col], 14, y)

    return face_frames(f, draw, [(k, 120) for k in range(3)])


@smiley
def s_yawn():
    f = Face()
    mouths = {
        0: (['.KKKK.', 'KrrrrK', '.KKKK.'], 7, 13),
        1: (['.KKKK.', 'KrrrrK', 'KrrrrK', '.KKKK.'], 7, 12),
        2: (['..KKKK..', '.KrrrrK.', 'KrrrrrrK', 'KrrrrrrK', 'KrrPPrrK', '.KKKKKK.'], 6, 11),
    }

    def draw(c, st):
        if st == 2:
            f.s(c, ['K..K', '.KK.'], 4, 6)
            f.s(c, ['K..K', '.KK.'], 12, 6)
            f.s(c, ['b'], 3, 8)
        else:
            f.s(c, LINE3, 5, 7)
            f.s(c, LINE3, 12, 7)
        m, x, y = mouths[st]
        f.s(c, m, x, y)

    return face_frames(f, draw, [(0, 800), (1, 250), (2, 1000), (1, 250)])


@smiley
def s_liar():
    f = Face()

    def draw(c, n):
        eyes(f, c, EYE_LOW, y=6, look=1)
        f.s(c, ['.........K', '..KKKKKKK.'], 5, 13)
        if n:
            stamp(c, ['O' * (n + 1), 'Y' * n + 'O', 'O' * (n + 1)], 11, 9)
        else:
            stamp(c, ['O', 'O'], 10, 9)

    return face_frames(f, draw, [(0, 700), (2, 200), (4, 200), (6, 200), (8, 900)])


COWBOY_HAT = [
    '.....OOOOOOOO.......',
    '....OnnnnnnnnO......',
    '....OnnnnnnnnO......',
    '.O..ONNNNNNNNO..O...',
    'ONOOOOOOOOOOOOOONO..',
    '.ONnnnnnnnnnnnnNO...',
    '..OOOOOOOOOOOOOO....',
]


@smiley
def s_cowboy():
    f = Face(d=18, ox=1, oy=2)

    def draw(c, st):
        f.draw(c)
        stamp(c, COWBOY_HAT, 1 if st == 'a' else 2, 0 if st == 'a' else -1)
        if st == 'a':
            eyes(f, c, EYE_LOW, y=7)
        else:
            f.s(c, EYE_LOW, 6, 7)
            f.s(c, ['KK'], 12, 8)
        f.s(c, SMILE, 5, 12)

    return frames_of(draw, [('a', 1500), ('b', 500)])


@smiley
def s_eyeroll():
    f = Face()
    path = [(0, 0), (-1, 0), (-1, -1), (0, -1), (1, -1), (1, 0)]

    def draw(c, i):
        px_, py_ = path[i]
        for x0 in (4, 11):
            f.s(c, ['.KKK.', 'KWWWK', 'KWWWK', 'KWWWK', '.KKK.'], x0, 4)
            f.s(c, ['K'], x0 + 2 + px_, 6 + py_)
        f.s(c, ['KKKKK.', '.....K'], 7, 14)

    return face_frames(f, draw, [(0, 900), (1, 130), (2, 130), (3, 200), (4, 130), (5, 130)])


FACEPALM = [
    '..O.O.O.O.....',
    '.OYOYOYOYO....',
    '.OYOYOYOYO....',
    '.OYOYOYOYO.OO.',
    '.OYYYYYYYYOYYO',
    '.OYYYYYYYYYYO.',
    '.OYYYYYYYYYO..',
    '..OYYYYYYYO...',
    '...OYYYYYO....',
]


@smiley
def s_facepalm():
    f = Face()

    def draw(c, st):
        f.s(c, FROWN, 5, 14 if st == 'a' else 13)
        stamp(c, FACEPALM, 3, 2 if st == 'a' else 3)

    return face_frames(f, draw, [('a', 900), ('b', 500)])


HAND_UP = [
    '.O.O.O..',
    'OYOYOYO.',
    'OYOYOYOO',
    'OYYYYYOY',
    'OYYYYYYO',
    '.OYYYYO.',
    '..OYYO..',
]
HAND_TILT = [
    '..O.O.O.',
    '.OYOYOYO',
    'OOYOYOYO',
    'YOYYYYYO',
    'OYYYYYYO',
    '.OYYYYO.',
    '..OYYO..',
]


@smiley
def s_wave():
    f = Face(d=17, ox=0, oy=3)

    def draw(c, st):
        f.draw(c)
        eyes(f, c, HAPPY, y=6)
        f.s(c, SMALL_SMILE, 6, 12)
        stamp(c, HAND_UP if st == 'a' else HAND_TILT, 12, 0)

    return frames_of(draw, [('a', 240), ('b', 240)])


@smiley
def s_pirate():
    f = Face()

    def draw(c, st):
        stamp(c, ['....RRRRRRRR....', '..RRRWRRRRWRRR..', '.RRRRRRRRRRRRRR.'], 2, 1)
        stamp(c, ['RRR', '.RR'], 17, 3)
        f.s(c, ['K.........K', '.K.......K.', '..K.....K..'], 4, 4)
        f.s(c, ['.KKKK.', 'KKKKKK', 'KKKKKK', '.KKKK.'], 10, 5)
        if st == 'open':
            f.s(c, EYE, 6, 6)
        else:
            f.s(c, BLINK, 6, 8)
        f.s(c, ['K.........K', '.KWWKWWKWK.', '..KKKKKKK..'], 4, 12)

    return face_frames(f, draw, [('open', 2200), ('shut', 140)])


MITT = ['.OOO.', 'OYYYO', 'OYYYO', '.OOO.']


@smiley
def s_hug():
    f = Face(d=18, ox=1, oy=0)

    def draw(c, st):
        f.draw(c)
        eyes(f, c, HAPPY, y=5)
        f.s(c, SMALL_SMILE, 6, 11)
        blush(f, c, 'p', y=9)
        dx = 0 if st == 'a' else 1
        stamp(c, MITT, dx, 14)
        stamp(c, MITT, 15 - dx, 14)

    return frames_of(draw, [('a', 500), ('b', 500)])


CAT_EAR = ['O...', 'OO..', 'OpO.', 'OppO', 'OppO']
CAT = dict(fill=(250, 172, 64), shade=(214, 112, 20), hi=(255, 222, 160))


@smiley
def s_cat():
    f = Face(d=18, ox=1, oy=2, **CAT)

    def draw(c, st):
        f.draw(c)
        stamp(c, CAT_EAR, 2, 0 if st != 'twitch' else 1)
        stamp(c, CAT_EAR, 14, 0, flip=True)
        if st == 'shut':
            eyes(f, c, BLINK, y=8)
        else:
            eyes(f, c, EYE_LOW, y=6)
        f.s(c, ['PP'], 9, 9)
        f.s(c, ['K..K..K', '.KK.KK.'], 6, 10)
        for y in (10, 12):
            f.s(c, ['OOO'], 1, y)
            f.s(c, ['OOO'], 16, y)

    return frames_of(draw, [('open', 1600), ('twitch', 160), ('open', 900), ('shut', 140)])


# ---------------------------------------------------------------- creatures

@smiley
def s_alien():
    m = np.zeros((N, N), bool)
    for y in range(1, 20):
        t = (y - 1) / 18
        k = (t - 0.42) / 0.58 if t >= 0.42 else (0.42 - t) / 0.44
        w = 9.2 * math.sqrt(max(0, 1 - k * k))
        if y > 13:
            w *= 1 - (y - 13) * 0.11
        for x in range(N):
            if abs(x + 0.5 - 10) <= w:
                m[y, x] = True

    def draw(c, st):
        blob(c, m, (124, 222, 90), shade=(60, 150, 50), hi=(196, 250, 170))
        if st == 'open':
            stamp(c, ['KKK..', 'KKKK.', 'WKKKK', '.KKKK', '..KK.'], 3, 7)
            stamp(c, ['..KKK', '.KKKK', 'KKKKW', 'KKKK.', '.KK..'], 12, 7)
        else:
            stamp(c, ['KKKK.', '..KKK'], 3, 9)
            stamp(c, ['.KKKK', 'KKK..'], 12, 9)
        stamp(c, ['KKK'], 9, 15)

    return frames_of(draw, [('open', 2200), ('shut', 140)])


@smiley
def s_ghost():
    def draw(c, st):
        dy, ph = st
        m = circle_mask(16, 2, 1 + dy)
        for y in range(9 + dy, 18 + dy):
            if y < N:
                m[y, 2:18] = True
        for x in range(2, 18):
            if ((x + ph) // 2) % 2 == 0 and 17 + dy < N:
                m[17 + dy, x] = False
        blob(c, m, (250, 250, 255), outline=(70, 80, 110), shade=(200, 206, 228), hi=(255, 255, 255))
        stamp(c, ['KK', 'KK'], 7, 7 + dy)
        stamp(c, ['KK', 'KK'], 11, 7 + dy)
        stamp(c, ['.K.', 'K.K', '.K.'], 9, 11 + dy)

    return frames_of(draw, [((0, 0), 320), ((1, 2), 320)])


@smiley
def s_robot():
    m = np.zeros((N, N), bool)
    m[5:19, 2:18] = True
    m[5, 2] = m[5, 17] = m[18, 2] = m[18, 17] = False
    eye = ['DDDD', 'DCCD', 'DCCD', 'DDDD']
    eye_shut = ['DDDD', 'DDDD', 'DCCD', 'DDDD']

    def draw(c, st):
        blob(c, m, (176, 184, 196), outline=(50, 54, 70), shade=(120, 126, 140), hi=(226, 232, 240))
        stamp(c, ['RR', 'RR'] if st == 'on' else ['rr', 'rr'], 9, 0)
        stamp(c, ['DD', 'DD', 'DD'], 9, 2)
        stamp(c, eye_shut if st == 'blink' else eye, 4, 8)
        stamp(c, eye_shut if st == 'blink' else eye, 12, 8)
        stamp(c, ['DDDDDDDD', 'DtDtDtDD', 'DDDDDDDD'], 6, 14)
        stamp(c, ['D', 'D', 'D'], 1, 10)
        stamp(c, ['D', 'D', 'D'], 18, 10)

    return frames_of(draw, [('on', 500), ('off', 500), ('on', 500), ('blink', 140)])


# ---------------------------------------------------------------- things

THUMB = [
    '......OOO...........',
    '.....OHYYO..........',
    '.....OHYYO..........',
    '.....OYYYO..........',
    '....OHYYO...........',
    '....OYYYO...........',
    'OOOOOYYYYOOOOOOOO...',
    'ObbBOYYYYYYYYYYYYO..',
    'ObBBOYYYYYYYOOOOOO..',
    'ObBBOYYYYYYYYYYYYO..',
    'ObBBOYYYYYYYOOOOOO..',
    'ObBBOYYYYYYYYYYYO...',
    'ObBBOYYYYYYYOOOOO...',
    'ObBBOSYYYYYYYYSSO...',
    'ObBBOSSSSSSSSSSO....',
    'OOOOOOOOOOOOOOO.....',
]


def thumb_frames(down):
    art = THUMB[::-1] if down else THUMB

    def draw(c, st):
        dy, spark = st
        stamp(c, art, 1, 2 - dy if down else 2 + dy)
        if spark:
            for x, y in [(14, 18), (16, 16), (15, 17)] if down else [(14, 1), (16, 3), (15, 2)]:
                put(c, x, y, 'a')

    return frames_of(draw, [((0, False), 600), ((1, False), 180), ((0, True), 180)])


@smiley
def s_thumbsup():
    return thumb_frames(False)


@smiley
def s_thumbsdown():
    return thumb_frames(True)


def heart_mask(scale, cx=10.0, cy=10.5):
    m = np.zeros((N, N), bool)
    for y in range(N):
        for x in range(N):
            u = (x + 0.5 - cx) / scale
            v = -(y + 0.5 - cy) / scale + 0.15
            if (u * u + v * v - 1) ** 3 - u * u * v ** 3 <= 0:
                m[y, x] = True
    return m


HEART_COLS = dict(outline=(110, 0, 16), shade=(176, 10, 30), hi=(255, 160, 170))


@smiley
def s_heart():
    return frames_of(lambda c, s: blob(c, heart_mask(s), PAL['R'], **HEART_COLS), [(7.4, 520), (8.1, 140), (7.4, 140), (8.1, 140)])


@smiley
def s_brokenheart():
    crack = {3: 10, 4: 9, 5: 9, 6: 10, 7: 11, 8: 10, 9: 9, 10: 10, 11: 10, 12: 9, 13: 10, 14: 10, 15: 10, 16: 10}
    base = new()
    blob(base, heart_mask(8.2), PAL['R'], **HEART_COLS)
    for y, x in crack.items():
        put(base, x, y, HEART_COLS['outline'])

    def draw(c, gap):
        for y in range(N):
            for x in range(N):
                if base[y, x, 3] == 0:
                    continue
                left = x < crack.get(y, 10)
                nx = x - gap if left else x + gap
                if 0 <= nx < N:
                    c[y, nx] = base[y, x]

    return frames_of(draw, [(0, 1000), (1, 400), (0, 300)])


ROSE = [
    '.....OOOO...........',
    '...OORRRROO.........',
    '..ORRrRRRRRO........',
    '..ORrRRrrRRO........',
    '.ORRRrRRRrRRO.......',
    '.ORRRRrrrRRRO.......',
    '..ORRRRRRRRO........',
    '..OORRRRRROO........',
    '...OOOOOOOO.........',
    '.......OgO..........',
    '.......OgO..OOO.....',
    '....OOOOgO.OGGGO....',
    '...OGGGOgOOGGGO.....',
    '....OOGOgOGGOO......',
    '.......OgOOO........',
    '.......OgO..........',
    '........OgO.........',
    '........OgO.........',
    '.........O..........',
]


@smiley
def s_rose():
    def draw(c, st):
        stamp(c, ROSE, 3, 0)
        if st:
            put(c, 15, 1, 'R')
            put(c, 16, 3, 'r')

    return frames_of(draw, [(0, 1000), (1, 300)])


def star_mask(r_out, r_in, cx=10.0, cy=10.5):
    img = Image.new('1', (N * 4, N * 4), 0)
    pts = []
    for i in range(10):
        r = r_out if i % 2 == 0 else r_in
        a = -math.pi / 2 + i * math.pi / 5
        pts.append(((cx + r * math.cos(a)) * 4, (cy + r * math.sin(a)) * 4))
    ImageDraw.Draw(img).polygon(pts, fill=1)
    a = np.array(img, dtype=np.uint8).reshape(N, 4, N, 4).mean(axis=(1, 3))
    return a > 0.45


@smiley
def s_star():
    m = star_mask(9.6, 4.2)
    small = [(17, 2), (3, 15)]
    big = small + [(18, 1), (17, 3)] + [(16, 2), (2, 15), (4, 15), (3, 16), (3, 14), (18, 2), (17, 1)][:5]

    def draw(c, sp):
        blob(c, m, PAL['a'], outline=(150, 96, 0), shade=(240, 170, 20), hi=(255, 255, 210))
        for p in sp:
            put(c, *p, 'a' if p in small else 'W')

    return frames_of(draw, [([], 700), (small, 180), (big, 180), (small, 180)])


MUG = [
    'OOOOOOOOOOO....',
    'OWWWWWWWWWO....',
    'OWEEEEEEEWOOOO.',
    'OWWWWWWWWWOWWWO',
    'OWWWWWWWWWO..WO',
    'OWWWWWWWWWO..WO',
    'OwWWWWWWWWOOOWO',
    'OwwWWWWWWWOWWO.',
    '.OwwwwwwwO.OO..',
    '..OOOOOOO......',
]


@smiley
def s_coffee():
    steams = [['.T..T', 'T..T.', '.T..T', 'T..T.'], ['T..T.', '.T..T', 'T..T.', '.T..T']]

    def draw(c, i):
        stamp(c, MUG, 2, 9)
        stamp(c, ['R.R', 'RRR', '.R.'], 5, 13)
        stamp(c, steams[i], 4, 3)

    return frames_of(draw, [(0, 380), (1, 380)])


STEIN = [
    '.wwWwwWww......',
    'wWWWWWWWWw.....',
    'OwWWwWWwWO.....',
    'OaaaaaaaaOOOO..',
    'OAaaaaaaaOaaaO.',
    'OAaaaaaaaO...O.',
    'OAaaaaaaaO...O.',
    'OAaaaaaaaO...O.',
    'OAaaaaaaaOaaaO.',
    'OAaaaaaaaOOOO..',
    'OAAaaaaaaO.....',
    'OAAAAAAAAO.....',
    '.OOOOOOOO......',
]


@smiley
def s_beer():
    def draw(c, i):
        stamp(c, STEIN, 4, 5)
        for bx, by in [(7, 15 - i * 2), (10, 14 - ((i + 1) % 3) * 2), (8, 16 - ((i + 2) % 3) * 2)]:
            put(c, bx, by, 'W')

    return frames_of(draw, [(i, 300) for i in range(3)])


CAKE = [
    '..OOOOOOOOOOOOOO..',
    '.OWWWmWWWWWmWWWWO.',
    '.OWmWWWWmWWWWWmWO.',
    '.OPPPPPPPPPPPPPPO.',
    '.OnnnnnnnnnnnnnnO.',
    '.OPPPPPPPPPPPPPPO.',
    '.OnnnnnnnnnnnnnnO.',
    '.ONNNNNNNNNNNNNNO.',
    '.OOOOOOOOOOOOOOOO.',
    'OttttttttttttttttO',
    '.OOOOOOOOOOOOOOOO.',
]
FLAMES = [['.a.', 'aAa', '.A.'], ['a..', 'aA.', '.Aa'], ['..a', '.Aa', 'aA.']]


@smiley
def s_cake():
    def draw(c, i):
        stamp(c, CAKE, 1, 9)
        stamp(c, ['OBO', 'ObO', 'OBO', 'ObO'], 9, 5)
        stamp(c, FLAMES[i], 9, 2)

    return frames_of(draw, [(i, 260) for i in range(3)])


GIFT_BOX = [
    'OOOOOOOROOOOOOO',
    'OBBBBBBRBBBBBBO',
    'ObBBBBBRBBBBBBO',
    'ObBBBBBRBBBBBBO',
    'RRRRRRRRRRRRRRR',
    'ObBBBBBRBBBBBBO',
    'ObBBBBBRBBBBBBO',
    'OOOOOOOROOOOOOO',
]
GIFT_LID = [
    '.....OO.OO.....',
    '....ORRORRO....',
    '.....OOROO.....',
    'OOOOOOOROOOOOOO',
    'OBBBBBBRBBBBBBO',
    'OOOOOOOROOOOOOO',
]


@smiley
def s_gift():
    def draw(c, up):
        stamp(c, GIFT_BOX, 2, 11)
        stamp(c, GIFT_LID, 2, 6 - up)

    return frames_of(draw, [(0, 900), (2, 160), (1, 160), (2, 160), (0, 300)])


BULB = [
    '....OOOOO....',
    '...OaaaaaO...',
    '..OaWWaaaaO..',
    '..OaWaaaaaO..',
    '..OaaaaaaaO..',
    '..OaaaaaaaO..',
    '...OaaaaaO...',
    '....OaaaO....',
    '....OtttO....',
    '....OTTTO....',
    '....OtttO....',
    '.....OOO.....',
]


@smiley
def s_idea():
    off = [r.replace('a', 'w') for r in BULB]

    def draw(c, st):
        stamp(c, off if st == 'off' else BULB, 4, 5)
        if st == 'rays':
            for x, y in [(10, 0), (10, 1), (3, 3), (4, 4), (17, 3), (16, 4), (1, 9), (2, 9), (18, 9), (19, 9)]:
                put(c, x, y, 'A')

    return frames_of(draw, [('on', 700), ('rays', 700), ('on', 300), ('off', 250)])


NOTES = [
    '....OOOOOOOO',
    '....OVVVVVVO',
    '....OVOOOOVO',
    '....OVO..OVO',
    '....OVO..OVO',
    '....OVO..OVO',
    '.OOOOVO.OOVO',
    'OVVVVVOOVVVO',
    'OVVVVVOVVVVO',
    '.OOOOO.OOOO.',
]


@smiley
def s_music():
    return frames_of(lambda c, dy: stamp(c, NOTES, 4, 5 + dy), [(0, 300), (-1, 300), (0, 300), (1, 300)])


@smiley
def s_sun():
    f = Face(d=12, ox=4, oy=4, fill=PAL['a'], shade=(250, 170, 20), hi=(255, 250, 200))

    def draw(c, k):
        rays = [(10, 0), (10, 1), (10, 18), (10, 19), (0, 10), (1, 10), (18, 10), (19, 10)] if k == 0 else [(3, 3), (4, 4), (16, 3), (15, 4), (3, 16), (4, 15), (16, 16), (15, 15)]
        for x, y in rays:
            put(c, x, y, 'A')
        f.draw(c)
        stamp(c, ['KK..KK'], 7, 8)
        stamp(c, ['K..K', '.KK.'], 8, 11)

    return frames_of(draw, [(0, 400), (1, 400)])


# ---------------------------------------------------------------- output

def upscale(c):
    return Image.fromarray(c.repeat(SCALE, 0).repeat(SCALE, 1), 'RGBA')


def save(sid, frames, out_dir):
    ims = [upscale(c) for c, _ in frames]
    path = os.path.join(out_dir, f'{sid}.png')
    if len(ims) == 1:
        ims[0].save(path, optimize=True)
    else:
        ims[0].save(
            path,
            save_all=True,
            append_images=ims[1:],
            duration=[ms for _, ms in frames],
            loop=0,
            disposal=0,
            blend=0,
            optimize=True,
        )
    return os.path.getsize(path)


def font(size):
    for name in ('tahoma.ttf', 'arial.ttf', 'DejaVuSans.ttf'):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


def contact_sheet(all_frames, path, cols=10, k=4):
    cell = N * SCALE * k
    rows = math.ceil(len(all_frames) / cols)
    sheet = Image.new('RGBA', (cols * (cell + 16), rows * (cell + 36)), (255, 255, 255, 255))
    d = ImageDraw.Draw(sheet)
    fnt = font(15)
    for i, (sid, frames) in enumerate(all_frames.items()):
        x, y = (i % cols) * (cell + 16) + 8, (i // cols) * (cell + 36) + 4
        sheet.alpha_composite(upscale(frames[0][0]).resize((cell, cell), Image.NEAREST), (x, y))
        d.text((x + cell // 2, y + cell + 4), sid, fill=(0, 0, 0), font=fnt, anchor='ma')
    sheet.convert('RGB').save(path)


def frame_strips(all_frames, prefix, per=22, k=4):
    items = list(all_frames.items())
    cell = N * k
    fnt = font(13)
    for part in range(0, len(items), per):
        chunk = items[part:part + per]
        width = max(len(f) for _, f in chunk) * (cell + 6) + 110
        sheet = Image.new('RGBA', (width, len(chunk) * (cell + 6)), (236, 233, 216, 255))
        d = ImageDraw.Draw(sheet)
        for j, (sid, frames) in enumerate(chunk):
            d.text((4, j * (cell + 6) + cell // 2), sid, fill=(0, 0, 0), font=fnt, anchor='lm')
            for i, (c, _) in enumerate(frames):
                sheet.alpha_composite(Image.fromarray(c, 'RGBA').resize((cell, cell), Image.NEAREST), (110 + i * (cell + 6), j * (cell + 6)))
        sheet.convert('RGB').save(f'{prefix}-{part // per + 1}.png')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--sheet', help='write a contact sheet of first frames here')
    ap.add_argument('--frames', help='write strips of all frames as <prefix>-N.png')
    ap.add_argument('--out', default=OUT)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    all_frames = {sid: fn() for sid, fn in SMILEYS.items()}
    total = 0
    for sid, frames in all_frames.items():
        size = save(sid, frames, a.out)
        total += size
        print(f'{sid:12s} {len(frames):2d} frames {size:5d} B{"  <-- over 4 KB" if size > 4096 else ""}')
    print(f'{len(all_frames)} smileys, {total} bytes')
    if a.sheet:
        contact_sheet(all_frames, a.sheet)
    if a.frames:
        frame_strips(all_frames, a.frames)


if __name__ == '__main__':
    main()
