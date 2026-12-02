"""Original 48x48 animated buddy icons in the style of early-2000s icon sites."""
import math, os, random
import numpy as np
from PIL import Image, ImageDraw, ImageFont

# Writes into the web app's buddy icon folder. Set MOL_ICON_PREVIEW=1 to also write preview.png/gif (not committed).
OUT = os.environ.get('MOL_ICON_OUT') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'packages', 'web', 'public', 'buddyicons')
os.makedirs(OUT, exist_ok=True)
N = 48

PAL = [
    (255, 0, 255),   # 0 transparent
    (0, 0, 0),       # 1 black
    (255, 255, 255), # 2 white
    (220, 20, 20),   # 3 red
    (140, 0, 0),     # 4 dark red
    (40, 150, 40),   # 5 green
    (15, 85, 15),    # 6 dark green
    (130, 210, 60),  # 7 light green
    (120, 70, 20),   # 8 brown
    (250, 210, 0),   # 9 yellow
    (130, 130, 130), # 10 gray
    (205, 205, 205), # 11 light gray
    (70, 70, 70),    # 12 dark gray
    (30, 70, 210),   # 13 blue
    (25, 35, 95),    # 14 navy
    (255, 80, 170),  # 15 pink
    (255, 140, 0),   # 16 orange
    (150, 160, 90),  # 17 camo light
    (80, 95, 40),    # 18 camo dark
    (110, 60, 20),   # 19 hair brown
    (240, 200, 60),  # 20 hair blond
    (210, 245, 70),  # 21 fizz
    (90, 50, 15),    # 22 dark brown
]
FLAT = [c for rgb in PAL for c in rgb] + [0] * (768 - 3 * len(PAL))

_GLYPHS = {
    'A': '.#. #.# ### #.# #.#', 'B': '##. #.# ##. #.# ##.', 'C': '.## #.. #.. #.. .##',
    'D': '##. #.# #.# #.# ##.', 'E': '### #.. ##. #.. ###', 'F': '### #.. ##. #.. #..',
    'G': '.## #.. #.# #.# .##', 'H': '#.# #.# ### #.# #.#', 'I': '### .#. .#. .#. ###',
    'J': '..# ..# ..# #.# .#.', 'K': '#.# #.# ##. #.# #.#', 'L': '#.. #.. #.. #.. ###',
    'M': '#...# ##.## #.#.# #...# #...#', 'N': '#..# ##.# #.## #..# #..#', 'O': '.#. #.# #.# #.# .#.',
    'P': '##. #.# ##. #.. #..', 'Q': '.#. #.# #.# ##. .##', 'R': '##. #.# ##. #.# #.#',
    'S': '.## #.. .#. ..# ##.', 'T': '### .#. .#. .#. .#.', 'U': '#.# #.# #.# #.# ###',
    'V': '#.# #.# #.# #.# .#.', 'W': '#...# #...# #.#.# ##.## #...#', 'X': '#.# #.# .#. #.# #.#',
    'Y': '#.# #.# .#. .#. .#.', 'Z': '### ..# .#. #.. ###', '!': '.#. .#. .#. ... .#.',
    '?': '##. ..# .#. ... .#.', "'": '.#. .#. ... ... ...', '.': '... ... ... ... .#.',
    ' ': '. . . . .', '0': '### #.# #.# #.# ###', '1': '.#. ##. .#. .#. ###',
    '2': '##. ..# .#. #.. ###', '3': '##. ..# .#. ..# ##.', '4': '#.# #.# ### ..# ..#',
    '5': '### #.. ##. ..# ##.', '7': '### ..# .#. .#. .#.', ':': '... .#. ... .#. ...',
    '-': '... ... ### ... ...', '<': '..# .#. #.. .#. ..#', '3_': '##. ..# ##. ..# ##.',
}
FONT = {k: v.split(' ') for k, v in _GLYPHS.items()}
for k, v in FONT.items():
    assert len(v) == 5 and len(set(map(len, v))) == 1, k


def text_w(s):
    return sum(len(FONT[c][0]) + 1 for c in s) - 1


def new():
    im = Image.new('P', (N, N), 0)
    im.putpalette(FLAT)
    return im


def px(im, x, y, c):
    if 0 <= x < N and 0 <= y < N and c is not None:
        im.putpixel((x, y), c)


def text(im, s, x, y, c=1):
    for ch in s:
        rows = FONT[ch]
        for j, r in enumerate(rows):
            for i, b in enumerate(r):
                if b == '#':
                    px(im, x + i, y + j, c)
        x += len(rows[0]) + 1


def bubble(im, s, cx, y, tail_x=None):
    """Pill-shaped speech bubble with a small tail, like the classic icon-site bubbles."""
    tw = text_w(s)
    w = min(N, tw + 6)
    h = 9
    x0 = max(0, min(N - w, cx - w // 2))
    x1, y1 = x0 + w - 1, y + h - 1
    d = ImageDraw.Draw(im)
    tx = tail_x if tail_x is not None else cx
    tx = max(x0 + 4, min(x1 - 6, tx))
    d.polygon([(tx, y1 - 1), (tx + 4, y1 - 1), (tx + 1, y1 + 3)], fill=2, outline=1)
    d.rounded_rectangle((x0, y, x1, y1), radius=4, fill=2, outline=1)
    d.line((tx + 1, y1, tx + 3, y1), fill=2)
    text(im, s, x0 + (w - tw + 1) // 2, y + 2)


# ---------------------------------------------------------------- people
HEAD = [
    '..KKKKK..',
    '.KWWWWWK.',
    'KWWWWWWLK',
    'KWWKWKWLK',
    'KWWWWWWLK',
    'KWWWKWWLK',
    '.KWWWWLK.',
    '..KKKKK..',
]
HAIR_HEAD = [
    '..HHHHH..',
    '.HHHHHHH.',
    'HHHHHHHHH',
    'HHWKWKWHH',
    'HHWWWWWHH',
    'HHWWKWWHH',
    '.HWWWWLH.',
    '..KKKKK..',
]
SLEEP_HEAD = [
    '..KKKKK..',
    '.KWWWWWK.',
    'KWWWWWWLK',
    'KWKKWKKLK',
    'KWWWWWWLK',
    'KWWWKWWLK',
    '.KWWWWLK.',
    '..KKKKK..',
]
BODY = [
    '..KKKKKKK..',
    '.KSSSSSSDK.',
    '.KSSSSSSDK.',
    'KSSSSSSSSDK',
    'KKKKKKKKKKK',
    '..KK...KK..',
]
BODY_WALK = BODY[:5] + ['...KK.KK...']
BODY_WALK2 = BODY[:5] + ['.KK.....KK.']
BODY_UP = list(BODY)
BODY_SUIT = [
    '..KKWRWKK..',
    '.KSSWRWSDK.',
    '.KSSSRSSDK.',
    'KSSSSSSSSDK',
    'KKKKKKKKKKK',
    '..KK...KK..',
]
ARMS_UP = [
    '.K.......K.',
    'KSK.....KSK',
    'KSK.....KSK',
    'KSK.....KSK',
    '.KSK...KSK.',
]
SHADE = {3: 4, 13: 14, 9: 16, 15: 4, 5: 6, 14: 1, 1: 12, 17: 18}
HEAD_CM = {'K': 1, 'W': 2, 'L': 11, '.': None}


def grid(rows, cmap):
    return [[cmap.get(ch) for ch in r] for r in rows]


def rot(g, turns=1):
    for _ in range(turns % 4):
        g = [list(r) for r in zip(*g[::-1])]
    return g


def flip(g):
    return [r[::-1] for r in g]


def stamp(im, g, x, y):
    for j, r in enumerate(g):
        for i, c in enumerate(r):
            px(im, x + i, y + j, c)


def person(shirt=3, hair=None, body=BODY, head_dy=0, head=None):
    """11x16 sprite in the classic icon-site style: big round bald head, bell-shaped shirt, tiny feet."""
    cm = {'K': 1, 'W': 2, 'L': 11, 'S': shirt, 'D': SHADE.get(shirt, 1), 'H': hair, 'R': 3, '.': None}
    g = [[None] * 11 for _ in range(16)]

    def put(rows, top, left):
        for j, r in enumerate(grid(rows, cm)):
            for i, c in enumerate(r):
                if c is not None and 0 <= top + j < 16:
                    g[top + j][left + i] = c

    put(body, 9, 0)
    put(head or (HAIR_HEAD if hair else HEAD), 2 + head_dy, 1)
    if body is BODY_UP:
        put(ARMS_UP, 4 + head_dy, 0)
    return g


frames_out = {}


def save(name, frames, durs):
    if isinstance(durs, int):
        durs = [durs] * len(frames)
    frames[0].save(os.path.join(OUT, name + '.gif'), save_all=True, append_images=frames[1:],
                   duration=durs, loop=0, transparency=0, disposal=2, optimize=False)
    frames_out[name] = (frames, durs)


# ---------------------------------------------------------------- Paintball Buddy
def bush(im, box, seed):
    d = ImageDraw.Draw(im)
    d.ellipse(box, fill=5, outline=6)
    r = random.Random(seed)
    x0, y0, x1, y1 = box
    for _ in range(60):
        x, y = r.randint(x0 + 2, x1 - 2), r.randint(y0 + 2, y1 - 2)
        if im.getpixel((x, y)) == 5:
            px(im, x, y, r.choice((6, 6, 7)))


def scene_bushes(rustle, eyes):
    im = new()
    d = ImageDraw.Draw(im)
    d.rectangle((1, 6, 46, 41), fill=1)
    bush(im, (2, 9, 26, 40), 1)
    bush(im, (21 + (1 if rustle else 0), 13, 46, 41), 2 + (rustle or 0))
    d.line((12, 22, 12, 38), fill=8, width=2)
    d.line((12, 26, 7, 21), fill=8); d.line((13, 24, 18, 19), fill=8)
    bush(im, (4, 12, 20, 22), 9)
    if eyes:
        px(im, 31, 26, 2); px(im, 35, 26, 2); px(im, 32, 26, 1) if eyes == 2 else None
    return im


def shooter(im, x, y, recoil=0):
    d = ImageDraw.Draw(im)
    x -= recoil
    d.ellipse((x + 1, y, x + 8, y + 7), fill=11, outline=1)       # face
    d.rectangle((x + 1, y, x + 8, y + 2), fill=18)                   # helmet
    px(im, x + 3, y + 1, 17); px(im, x + 6, y + 1, 17)
    d.rectangle((x + 3, y + 3, x + 8, y + 4), fill=1)               # goggles
    px(im, x + 5, y + 3, 9); px(im, x + 7, y + 3, 9)
    d.rectangle((x + 1, y + 8, x + 9, y + 14), fill=17, outline=1)  # torso
    px(im, x + 3, y + 10, 18); px(im, x + 6, y + 12, 18); px(im, x + 7, y + 9, 18)
    d.rectangle((x + 0, y + 15, x + 11, y + 17), fill=18, outline=1)  # crouched legs
    d.rectangle((x + 6, y + 10, x + 19, y + 11), fill=1)             # gun
    d.ellipse((x + 9, y + 6, x + 13, y + 10), fill=12, outline=1)    # hopper


def tree(im):
    d = ImageDraw.Draw(im)
    d.rectangle((40, 6, 43, 44), fill=8, outline=22)
    d.ellipse((28, 1, 47, 11), fill=5, outline=6)
    bush(im, (28, 1, 47, 11), 5)


def enemy(im, y, splat=0):
    stamp(im, grid(BODY[:4], {'K': 1, 'S': 13, 'D': 14, '.': None}), 32, y + 8)
    stamp(im, grid(HEAD, HEAD_CM), 33, y)
    if splat:
        r = random.Random(splat)
        for _ in range(10 + splat * 3):
            px(im, 37 + r.randint(-3, 3), y + 3 + r.randint(-3, 3), r.choice((15, 15, 16)))


def paintball():
    fr, du = [], []
    for i in range(8):
        fr.append(scene_bushes(i % 2, 0 if i < 4 else (1 if i < 7 else 2))); du.append(180)
    ball = [None, 20, 25, 30, None, None, None, None, None]
    for i in range(9):
        im = new()
        ey = 24 if i < 7 else 24 + (i - 6) * 6
        enemy(im, ey, splat=(i - 3) if 4 <= i <= 6 else 0)
        tree(im)
        shooter(im, 2, 24, recoil=1 if i == 1 else 0)
        if ball[i]:
            ImageDraw.Draw(im).ellipse((ball[i], 33, ball[i] + 2, 35), fill=15, outline=4)
        if i == 1:
            px(im, 22, 33, 9); px(im, 22, 35, 9); px(im, 23, 34, 9)
        fr.append(im); du.append(140)
    du[-1] = 500
    save('paintball-buddy', fr, du)


# ---------------------------------------------------------------- Can Man (soda can)
def can_sprite():
    w, h = 30, 14
    im = Image.new('P', (w, h), 0); im.putpalette(FLAT)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((2, 0, w - 3, h - 1), 3, fill=5, outline=1)
    d.line((4, 2, w - 5, 2), fill=7); d.line((4, h - 3, w - 5, h - 3), fill=6)
    d.ellipse((0, 0, 5, h - 1), fill=11, outline=1); d.ellipse((1, 3, 3, h - 4), fill=10)
    d.ellipse((w - 6, 0, w - 1, h - 1), fill=11, outline=1)
    d.polygon([(9, h - 2), (13, 1), (23, 1), (19, h - 2)], fill=3)
    text(im, 'MOL', 11, 4, 2)
    return im


def can_man():
    base = can_sprite()
    ang = 32
    rc = base.rotate(ang, expand=True, resample=Image.NEAREST, fillcolor=0)
    # where the can's right end lands after rotation
    cx, cy = base.width / 2, base.height / 2
    ex, ey = base.width - 3, base.height / 2
    a = math.radians(ang)
    rx = (ex - cx) * math.cos(a) + (ey - cy) * math.sin(a) + rc.width / 2
    ry = -(ex - cx) * math.sin(a) + (ey - cy) * math.cos(a) + rc.height / 2
    lx = (2 - cx) * math.cos(a) + (ey - cy) * math.sin(a) + rc.width / 2
    ly = -(2 - cx) * math.sin(a) + (ey - cy) * math.cos(a) + rc.height / 2
    ox, oy = 8, 16
    r = random.Random(7)
    parts = [(r.uniform(0, 1), r.uniform(-0.5, 0.5)) for _ in range(22)]
    fr = []
    for t in range(12):
        im = new()
        # fizz spraying out of the bottom end, down and to the left
        for ph, spread in parts:
            k = (ph + t / 12) % 1
            x = ox + lx - k * 14 - spread * 3
            y = oy + ly + k * 6 + spread * 8 * k
            px(im, int(x), int(y), 21 if k < .6 else 7)
        bob = -1 if (t // 3) % 2 else 0
        stamp(im, grid(HEAD, HEAD_CM), int(ox + rx) - 4, int(oy + ry) - 9 + bob)
        hand = grid(['K.K', 'KSK', '.K.'], {'K': 1, 'S': 3, '.': None})
        stamp(im, hand, int(ox + rx) + 3, int(oy + ry) - 4 + (0 if t % 4 < 2 else -1))
        im.paste(rc, (ox, oy), Image.fromarray((np.array(rc) != 0).astype('uint8') * 255, 'L'))
        fr.append(im)
    save('can-man', fr, 110)


# ---------------------------------------------------------------- A.D.D.
def butterfly(im, x, y, t):
    wings = 15 if t % 2 else 9
    px(im, x, y, wings); px(im, x + 2, y, wings); px(im, x + 1, y + 1, 1)
    px(im, x, y + 2, wings); px(im, x + 2, y + 2, wings)
    if t % 2 == 0:
        px(im, x - 1, y + 1, wings); px(im, x + 3, y + 1, wings)


def add():
    fr, du = [], []
    X, Y = 19, 30

    def f(bub=None, bx=None, by=None, px_=X, body=BODY, flipx=False, d=150):
        im = new()
        g = person(3, body=body)
        stamp(im, flip(g) if flipx else g, px_, Y)
        if bub:
            bubble(im, bub, 24, 12, tail_x=px_ + 4)
        if bx is not None:
            butterfly(im, bx, by, len(fr))
        fr.append(im); du.append(d)

    f(d=500)
    for _ in range(5): f("HEY I DON'T")
    for _ in range(3): f('HAVE')
    f('HAVE', 2, 6)
    f(None, 6, 4); f(None, 10, 7)
    f('OOH!', 13, 5)
    f('OOH!', 11, 3, d=300)
    for i in range(6):
        f(None, 8 - i * 3, 4 + (i % 2), px_=X - 4 - i * 5, body=BODY_WALK if i % 2 else BODY_WALK2, flipx=True, d=110)
    f(d=500)
    for i in range(5):
        f(None, px_=N - 4 - i * 5, body=BODY_WALK if i % 2 else BODY_WALK2, flipx=True, d=120)
    save('add', fr, du)


# ---------------------------------------------------------------- Spaz
def spaz():
    seq = [
        (19, 30, BODY, 0, 300), (19, 24, BODY_UP, 0, 90), (12, 18, BODY_UP, 0, 90), (4, 12, BODY_UP, 1, 90),
        (0, 20, BODY, 1, 120), (2, 30, BODY_UP, 2, 90), (10, 38, BODY, 3, 140), (20, 38, BODY, 3, 140),
        (21, 38, BODY, 1, 100), (20, 38, BODY, 3, 100), (21, 38, BODY, 1, 100), (28, 26, BODY_UP, 0, 90),
        (34, 14, BODY_UP, 1, 90), (32, 2, BODY_UP, 2, 120), (26, 8, BODY_UP, 3, 90), (19, 20, BODY_UP, 0, 90),
        (19, 30, BODY, 0, 300), (18, 30, BODY_UP, 0, 80), (20, 30, BODY_UP, 0, 80), (19, 30, BODY, 0, 300),
    ]
    fr, du = [], []
    for x, y, body, turns, d in seq:
        im = new()
        g = rot(person(3, body=body), turns)
        if turns % 2:
            y = min(y, N - 11)
        stamp(im, g, x, y)
        fr.append(im); du.append(d)
    save('spaz', fr, du)


# ---------------------------------------------------------------- Pothead (cooking pot on head)
POT = [
    '..KKKKKKK..',
    '..KGLGGGK..',
    '..KGLGGGK..',
    'KKKGGGGGKKK',
    '..KDDDDDK..',
    '.KKKKKKKKK.',
]


def pothead():
    fr, du = [], []
    sway = [0, 1, 2, 2, 1, 0, -1, -2, -2, -1]
    pot = grid(POT, {'K': 1, 'G': 10, 'L': 11, 'D': 12, '.': None})
    for t in range(20):
        im = new()
        s = sway[t % len(sway)]
        x = 18 + s * 2
        body = BODY_WALK if t % 2 else BODY_WALK2
        g = person(9, body=body)
        stamp(im, flip(g) if s < 0 else g, x, 30)
        tilt = 1 if s > 0 else (-1 if s < 0 else 0)
        stamp(im, pot, x + tilt, 31)
        if t < 8:
            bubble(im, 'WHERE AM I?', 24, 10, tail_x=x + 4)
        else:
            a = t * 0.9
            for k in range(3):
                sx = x + 4 + int(7 * math.cos(a + k * 2.1))
                sy = 26 + int(2 * math.sin(a + k * 2.1))
                px(im, sx, sy, 9); px(im, sx + 1, sy, 9); px(im, sx, sy - 1, 9)
        fr.append(im); du.append(160)
    save('pothead', fr, du)


# ---------------------------------------------------------------- Punk Band
def logo(im, s, color, y):
    w = text_w(s) * 2
    x0 = (N - w) // 2
    m = Image.new('L', (N, N), 0)
    cx = x0
    for i, ch in enumerate(s):
        rows = FONT[ch]
        for j, r in enumerate(rows):
            for k, b in enumerate(r):
                if b == '#':
                    xx, yy = cx + k * 2, y + j * 2 + (1 if i % 2 else 0)
                    for a in (0, 1):
                        for bb in (0, 1):
                            m.putpixel((xx + a, yy + bb), 255)
        cx += (len(rows[0]) + 1) * 2
    for x in range(N):
        for yy in range(N):
            if m.getpixel((x, yy)):
                continue
            near = [m.getpixel((x + dx, yy + dy)) for dx in (-2, -1, 0, 1, 2) for dy in (-2, -1, 0, 1, 2)
                    if 0 <= x + dx < N and 0 <= yy + dy < N]
            near1 = [m.getpixel((x + dx, yy + dy)) for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                     if 0 <= x + dx < N and 0 <= yy + dy < N]
            if any(near1):
                px(im, x, yy, 2)
            elif any(near):
                px(im, x, yy, 1)
    for x in range(N):
        for yy in range(N):
            if m.getpixel((x, yy)):
                px(im, x, yy, color)


def band():
    fr, du = [], []
    for t in range(6):
        im = new()
        logo(im, 'PUNK', 3 if t % 2 == 0 else 13, 14)
        if t % 2:
            for (sx, sy) in ((4, 8), (42, 34), (40, 9)):
                px(im, sx, sy, 9); px(im, sx - 1, sy, 9); px(im, sx + 1, sy, 9); px(im, sx, sy - 1, 9); px(im, sx, sy + 1, 9)
        fr.append(im); du.append(150)
    members = [(20, 14), (19, 1), (19, 13), (20, 14)]
    for t in range(16):
        im = new()
        for i, (hair, shirt) in enumerate(members):
            bang = 1 if (t + i) % 2 else 0
            jump = -6 if (i == 2 and 8 <= t <= 10) else 0
            body = BODY_UP if (i == 2 and 8 <= t <= 10) else BODY
            g = person(shirt, hair=hair, body=BODY_UP if body is BODY_UP else BODY_SUIT, head_dy=bang)
            stamp(im, g, 1 + i * 12 - (1 if i == 3 else 0), 28 + jump)
        fr.append(im); du.append(150)
    save('punk-band', fr, du)


paintball(); can_man(); add(); spaz(); pothead(); band()


# ================================================================ originals
def walk_body(i):
    return BODY_WALK if i % 2 else BODY_WALK2


def brb():
    fr, du = [], []

    def f(x, body=BODY, bub=None, flipx=False, sign=False, d=150):
        im = new()
        if sign:
            dr = ImageDraw.Draw(im)
            dr.rectangle((13, 16, 34, 30), fill=9, outline=1)
            dr.line((23, 31, 23, 42), fill=8, width=2)
            text(im, 'BRB', 18, 21)
        if x is not None:
            g = person(13, body=body)
            stamp(im, flip(g) if flipx else g, x, 30)
        if bub:
            bubble(im, bub, 24, 12, tail_x=(x or 19) + 4)
        fr.append(im); du.append(d)

    f(19, d=400)
    for _ in range(4): f(19, bub='BRB')
    for i in range(6): f(19 + i * 5, walk_body(i), d=110)
    for _ in range(6): f(None, sign=True, d=250)
    for i in range(6): f(-6 + i * 5, walk_body(i), d=110)
    for _ in range(5): f(19, BODY_UP, bub='BACK!')
    save('brb', fr, du)


def monitor(im, x, y, screen):
    d = ImageDraw.Draw(im)
    d.rectangle((x, y, x + 17, y + 13), fill=11, outline=1)
    d.rectangle((x + 2, y + 2, x + 15, y + 10), fill=screen, outline=12)
    d.rectangle((x + 6, y + 14, x + 11, y + 15), fill=10, outline=1)
    d.line((x - 4, y + 16, x + 21, y + 16), fill=8)


def dialup():
    fr, du = [], []
    r = random.Random(3)
    for t in range(22):
        im = new()
        connected = t >= 15
        monitor(im, 26, 24, 5 if connected else 1)
        if not connected and t >= 4:
            for _ in range(14):
                px(im, 29 + r.randint(0, 11), 27 + r.randint(0, 6), r.choice((2, 7, 13, 15)))
            for k in range(3):
                ox = 20 - k * 3 - (t % 3)
                for yy in range(25, 33, 2):
                    px(im, ox + ((yy // 2 + t) % 2), yy, 12)
        if connected:
            text(im, 'OK', 32, 28, 2)
        stamp(im, person(3, body=BODY_UP if connected and t % 2 else BODY), 6, 26)
        if t < 4:
            bubble(im, 'CONNECTING', 24, 6, tail_x=10)
        elif not connected:
            bubble(im, '.' * (1 + t % 4), 10, 8, tail_x=10)
        else:
            bubble(im, 'CONNECTED!', 24, 6, tail_x=10)
        fr.append(im); du.append(170)
    save('dial-up', fr, du)


def rofl():
    fr, du = [], []
    for t in range(4):
        im = new()
        stamp(im, person(15, body=BODY_UP), 19 + (t % 2), 30)
        bubble(im, 'LOL', 24, 14, tail_x=23)
        fr.append(im); du.append(150)
    xs = [17, 21, 25, 29, 25, 21, 17, 13, 9, 13]
    for t, x in enumerate(xs):
        im = new()
        stamp(im, rot(person(15, body=BODY_UP), 1 if t % 2 else 3), x, 39)
        text(im, 'HA', x + 2 + (t % 2) * 4, 28 - (t % 3) * 3, 1)
        if t > 4:
            text(im, 'HA', x + 9, 20 - (t % 2) * 2, 12)
        fr.append(im); du.append(120)
    for t in range(3):
        im = new()
        stamp(im, person(15), 19, 30)
        bubble(im, 'ROFL', 24, 14, tail_x=23)
        fr.append(im); du.append(250)
    save('rofl', fr, du)


# SLEEP_HEAD is defined with the other sprites


def sleepy():
    fr, du = [], []
    cm = {'K': 1, 'W': 2, 'L': 11, 'S': 14, '.': None}
    for t in range(16):
        im = new()
        dr = ImageDraw.Draw(im)
        dr.rectangle((6, 40, 41, 44), fill=13, outline=1)        # blanket
        dr.rectangle((4, 34, 14, 40), fill=2, outline=1)         # pillow
        stamp(im, grid(SLEEP_HEAD, cm), 4 + (t // 4) % 2, 30)
        dr.rectangle((14, 37, 41, 40), fill=13, outline=1)       # body under blanket
        for k in range(3):
            ph = (t + k * 5) % 15
            zx, zy = 16 + ph + k, 28 - ph
            if zy > 2:
                text(im, 'Z', zx, zy, 13 if k % 2 else 1)
        fr.append(im); du.append(180)
    save('sleepy', fr, du)


def dance():
    fr, du = [], []
    r = random.Random(11)
    for t in range(16):
        im = new()
        dr = ImageDraw.Draw(im)
        dr.line((24, 0, 24, 3), fill=12)
        dr.ellipse((19, 3, 29, 13), fill=10, outline=1)
        for k in range(6):
            a = t * 0.8 + k
            px(im, 24 + int(4 * math.cos(a)), 8 + int(4 * math.sin(a)), 2)
        for _ in range(10):
            px(im, r.randint(2, 45), r.randint(16, 46), r.choice((3, 9, 13, 15, 7, 16)))
        step = [0, 2, 0, -2][t % 4]
        body = BODY_UP if t % 2 else BODY
        g = person(15 if (t // 4) % 2 else 13, body=body, head_dy=t % 2)
        stamp(im, flip(g) if step < 0 else g, 19 + step, 29)
        dr.line((2, 46, 45, 46), fill=12)
        fr.append(im); du.append(140)
    save('dance-party', fr, du)


def gamer():
    fr, du = [], []
    bx, by, vx, vy = 30, 29, 1, 1
    for t in range(24):
        im = new()
        monitor(im, 25, 22, 1)
        bx += vx; by += vy
        if bx <= 29 or bx >= 38: vx = -vx
        if by <= 25 or by >= 31: vy = -vy
        px(im, bx, by, 2)
        for yy in range(by - 1, by + 2): px(im, 28, yy, 7)
        for yy in range(27 + (t % 4 > 1), 30 + (t % 4 > 1)): px(im, 40, yy, 7)
        stamp(im, person(5, body=BODY), 4, 29)
        dr = ImageDraw.Draw(im)
        dr.rectangle((7, 39, 13, 41), fill=12, outline=1)
        px(im, 12, 40, 3 if t % 2 else 9)
        if t >= 18:
            bubble(im, '1 MORE!', 20, 8, tail_x=8)
        fr.append(im); du.append(120)
    save('gamer', fr, du)


brb(); dialup(); rofl(); sleepy(); dance(); gamer()

# ---------------------------------------------------------------- previews
captions = [('paintball-buddy', 'Paintball Buddy'), ('can-man', 'Can Man'), ('add', 'A.D.D.'),
            ('spaz', 'Spaz'), ('pothead', 'Pothead'), ('punk-band', 'Punk Band'),
            ('brb', 'BRB'), ('dial-up', 'Dial-Up'), ('rofl', 'ROFL'),
            ('sleepy', 'Sleepy'), ('dance-party', 'Dance Party'), ('gamer', 'Gamer')]
S, TW, TH, PER_ROW = 3, 60, 76, 6
try:
    font = ImageFont.truetype('micross.ttf', 11)
except OSError:
    font = ImageFont.load_default()


def caption_img(cap):
    """Caption in a crisp, non-antialiased Windows bitmap-style font with the first letter underlined."""
    lines, cur = [], ''
    for word in cap.split(' '):
        trial = (cur + ' ' + word).strip()
        if cur and font.getlength(trial) > TW - 4:
            lines.append(cur); cur = word
        else:
            cur = trial
    lines.append(cur)
    im = Image.new('L', (TW, 13 * len(lines) + 2), 0)
    d = ImageDraw.Draw(im)
    d.fontmode = '1'
    for i, line in enumerate(lines):
        w = d.textlength(line, font=font)
        x = int((TW - w) / 2)
        d.text((x, i * 13), line, fill=255, font=font)
        if i == 0:
            fw = int(d.textlength(line[0], font=font))
            d.line((x, 11, x + fw - 1, 11), fill=255)
    return im


def frame_at(name, ms):
    frames, durs = frames_out[name]
    total = sum(durs)
    ms %= total
    for f, d in zip(frames, durs):
        if ms < d:
            return f
        ms -= d
    return frames[-1]


CAPS = {name: caption_img(cap) for name, cap in captions}


def tile_row(ms):
    rows = (len(captions) + PER_ROW - 1) // PER_ROW
    W = (TW * PER_ROW + 4 * (PER_ROW + 1)) * S
    img = Image.new('RGB', (W, ((TH + 4) * rows + 4) * S), 'white')
    d = ImageDraw.Draw(img)
    for i, (name, cap) in enumerate(captions):
        x = (4 + (i % PER_ROW) * (TW + 4)) * S
        y = (4 + (i // PER_ROW) * (TH + 4)) * S
        d.rectangle((x, y, x + TW * S - 1, y + TH * S - 1), fill=(204, 204, 204))
        src = frame_at(name, ms)
        f = src.convert('RGBA')
        f.putalpha(Image.fromarray((np.array(src) != 0).astype('uint8') * 255, 'L'))
        f = f.resize((N * S, N * S), Image.NEAREST)
        img.paste(f, (x + (TW - N) * S // 2, y + 2 * S), f)
        c = CAPS[name]
        c = c.resize((c.width * S, c.height * S), Image.NEAREST)
        img.paste((0, 0, 0), (x, y + (N + 3) * S), c)
    return img


if os.environ.get('MOL_ICON_PREVIEW'):
    tile_row(0).save(os.path.join(OUT, 'preview.png'))
    anim = [tile_row(ms) for ms in range(0, 6000, 100)]
    anim[0].save(os.path.join(OUT, 'preview.gif'), save_all=True, append_images=anim[1:], duration=100, loop=0)

# Captions for tools/generate_assets.py, which merges these icons into index.json.
STARTER_CAPTIONS = dict(captions)
print('starter icons written to', os.path.abspath(OUT))
