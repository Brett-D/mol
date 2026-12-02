"""Generates MOL's original art and sounds.

Everything here is drawn or synthesized from scratch (no third-party art):
- animated pixel-art buddy icons (48x48 GIF)
- smileys / Expressions (PNG)
- toolbar and desktop icons (PNG)
- door open/close and alert sounds (WAV)
- the desktop wallpaper (SVG)

Run: python tools/generate_assets.py
Outputs go to packages/web/public/ (committed, so building the app needs no Python).
"""

from __future__ import annotations

import math
import random
import shutil
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "packages" / "web" / "public"
BUDDY = PUB / "buddyicons"
SMILEY = PUB / "smileys"
UI = PUB / "ui"
SOUNDS = PUB / "sounds"

OUTLINE = (24, 24, 32, 255)
YELLOW = (255, 214, 40, 255)
YELLOW_D = (226, 160, 18, 255)
WHITE = (255, 255, 255, 255)
BLACK = (0, 0, 0, 255)
RED = (220, 40, 40, 255)
PINK = (255, 140, 170, 255)
CLEAR = (0, 0, 0, 0)


def rgba(hex_: str, a: int = 255):
    hex_ = hex_.lstrip("#")
    return (int(hex_[0:2], 16), int(hex_[2:4], 16), int(hex_[4:6], 16), a)


# ---------------------------------------------------------------- buddy icons
# Each icon is drawn on a 24x24 canvas and scaled 2x (nearest) to 48x48.

S = 24


def canvas(bg_top: str, bg_bot: str):
    im = Image.new("RGBA", (S, S))
    top, bot = rgba(bg_top), rgba(bg_bot)
    px = im.load()
    for y in range(S):
        t = y / (S - 1)
        c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,)
        for x in range(S):
            px[x, y] = c
    return im, ImageDraw.Draw(im)


def ellipse(d, box, fill, outline=OUTLINE):
    d.ellipse(box, fill=fill, outline=outline)


def eyes(d, y, x1, x2, closed=False, color=BLACK):
    if closed:
        d.line([(x1 - 1, y), (x1 + 1, y)], fill=color)
        d.line([(x2 - 1, y), (x2 + 1, y)], fill=color)
    else:
        d.rectangle([x1, y - 1, x1 + 1, y + 1], fill=color)
        d.rectangle([x2, y - 1, x2 + 1, y + 1], fill=color)


def smile(d, cx, y, w=4, color=BLACK):
    d.arc([cx - w, y - w, cx + w, y + w // 2], 20, 160, fill=color)


def icon_smiley(f):
    im, d = canvas("#7ec8ff", "#2a7fd4")
    ellipse(d, [3, 3, 20, 20], YELLOW)
    eyes(d, 10, 8, 14, closed=f in (3,))
    if f in (1, 2):
        d.line([(13, 10), (16, 10)], fill=BLACK)  # wink
        d.rectangle([8, 9, 9, 11], fill=BLACK)
    smile(d, 12, 14)
    return im


def icon_cool(f):
    im, d = canvas("#ff9a3c", "#d9480f")
    ellipse(d, [3, 3, 20, 20], YELLOW)
    d.rectangle([6, 8, 17, 11], fill=BLACK)
    d.line([(4, 9), (6, 9)], fill=BLACK)
    d.line([(17, 9), (19, 9)], fill=BLACK)
    sx = 6 + (f * 3) % 12
    if sx < 17:
        d.line([(sx, 8), (sx + 1, 9)], fill=WHITE)
    d.arc([8, 11, 16, 17], 20, 160, fill=BLACK)
    return im


def icon_cat(f):
    im, d = canvas("#ffd6e8", "#ff8fbf")
    fur = rgba("#f29a38")
    ear_l = [(4, 9), (6, 2 if f != 2 else 3), (10, 6)]
    d.polygon(ear_l, fill=fur, outline=OUTLINE)
    d.polygon([(19, 9), (17, 2), (13, 6)], fill=fur, outline=OUTLINE)
    ellipse(d, [3, 5, 20, 21], fur)
    eyes(d, 12, 8, 14, closed=f == 3, color=rgba("#1e6b2a"))
    d.point((11, 15), fill=PINK)
    d.point((12, 15), fill=PINK)
    d.line([(9, 17), (11, 16), (12, 16), (14, 17)], fill=OUTLINE)
    for y in (14, 16):
        d.line([(1, y), (6, y)], fill=WHITE)
        d.line([(17, y), (22, y)], fill=WHITE)
    return im


def icon_dog(f):
    im, d = canvas("#c3f0ca", "#3fa34d")
    fur = rgba("#c58b4b")
    ellipse(d, [5, 4, 18, 20], fur)
    d.ellipse([1, 5, 7, 15], fill=rgba("#7a4a22"), outline=OUTLINE)
    d.ellipse([16, 5, 22, 15], fill=rgba("#7a4a22"), outline=OUTLINE)
    eyes(d, 10, 9, 13)
    d.ellipse([10, 13, 13, 15], fill=BLACK)
    tongue_y = 18 + (1 if f % 2 else 0)
    d.rectangle([11, 16, 12, tongue_y], fill=PINK)
    return im


def icon_frog(f):
    im, d = canvas("#a8e6ff", "#4aa8d8")
    green = rgba("#3cb43c")
    ellipse(d, [3, 8, 20, 20], green)
    ellipse(d, [4, 4, 10, 10], green)
    ellipse(d, [13, 4, 19, 10], green)
    d.rectangle([6, 6, 8, 8], fill=WHITE)
    d.rectangle([15, 6, 17, 8], fill=WHITE)
    d.point((7, 7), fill=BLACK)
    d.point((16, 7), fill=BLACK)
    d.line([(7, 15), (16, 15)], fill=OUTLINE)
    if f == 2:
        d.line([(12, 15), (21, 12)], fill=RED, width=1)
        d.ellipse([20, 10, 22, 12], fill=RED)
    return im


def icon_ghost(f):
    im, d = canvas("#3b2a6b", "#120b2e")
    dy = [0, -1, -2, -1][f]
    body = rgba("#f4f4ff", 255 if f % 2 == 0 else 220)
    d.pieslice([5, 3 + dy, 18, 16 + dy], 180, 360, fill=body, outline=OUTLINE)
    d.rectangle([5, 9 + dy, 18, 18 + dy], fill=body)
    d.line([(5, 9 + dy), (5, 19 + dy)], fill=OUTLINE)
    d.line([(18, 9 + dy), (18, 19 + dy)], fill=OUTLINE)
    for i, x in enumerate(range(5, 18, 3)):
        yy = 19 + dy + (1 if (i + f) % 2 else 0)
        d.line([(x, yy), (x + 3, 19 + dy)], fill=OUTLINE)
    d.ellipse([8, 8 + dy, 10, 11 + dy], fill=rgba("#1a1a40"))
    d.ellipse([13, 8 + dy, 15, 11 + dy], fill=rgba("#1a1a40"))
    d.ellipse([10, 13 + dy, 13, 15 + dy], fill=rgba("#1a1a40"))
    return im


def icon_alien(f):
    im, d = canvas("#0b1640", "#000814")
    for sx, sy in ((2, 3), (20, 5), (17, 20), (3, 18)):
        d.point((sx, sy), fill=WHITE)
    green = rgba("#7ee35a")
    d.line([(12, 1), (12, 5)], fill=OUTLINE)
    d.ellipse([10, 0, 14, 3], fill=rgba("#ff4040") if f % 2 == 0 else rgba("#ffe040"), outline=OUTLINE)
    ellipse(d, [4, 4, 19, 21], green)
    d.ellipse([6, 9, 11, 14], fill=BLACK)
    d.ellipse([13, 9, 18, 14], fill=BLACK)
    d.point((8, 10), fill=WHITE)
    d.point((15, 10), fill=WHITE)
    d.line([(10, 17), (13, 17)], fill=OUTLINE)
    return im


def icon_robot(f):
    im, d = canvas("#d6d6d6", "#8a8a8a")
    metal = rgba("#9fb4c8")
    d.line([(12, 1), (12, 4)], fill=OUTLINE)
    d.ellipse([11, 0, 13, 2], fill=RED if f % 2 else rgba("#40ff60"))
    d.rectangle([4, 4, 19, 19], fill=metal, outline=OUTLINE)
    d.rectangle([6, 7, 10, 10], fill=BLACK)
    d.rectangle([13, 7, 17, 10], fill=BLACK)
    eye = rgba("#40e0ff")
    d.rectangle([7 + (f % 2), 8, 8 + (f % 2), 9], fill=eye)
    d.rectangle([14 + (f % 2), 8, 15 + (f % 2), 9], fill=eye)
    for i, x in enumerate(range(7, 17, 3)):
        d.rectangle([x, 14, x + 1, 16], fill=rgba("#ffd23f") if (i + f) % 2 else rgba("#555555"))
    d.rectangle([1, 9, 3, 13], fill=metal, outline=OUTLINE)
    d.rectangle([20, 9, 22, 13], fill=metal, outline=OUTLINE)
    return im


def icon_pizza(f):
    im, d = canvas("#fff3c4", "#ffc94d")
    d.polygon([(3, 4), (20, 4), (12, 22)], fill=rgba("#ffd34d"), outline=OUTLINE)
    d.rectangle([3, 3, 20, 5], fill=rgba("#c97a2b"), outline=OUTLINE)
    for (x, y) in ((8, 8), (14, 9), (11, 13), (12, 17)):
        d.ellipse([x - 1, y - 1, x + 1, y + 1], fill=rgba("#d6332b"))
    drip = [0, 1, 2, 3][f]
    d.line([(16, 10), (16, 11 + drip)], fill=rgba("#ffe680"))
    return im


def icon_coffee(f):
    im, d = canvas("#e6d2b5", "#a07850")
    d.rectangle([5, 10, 16, 20], fill=WHITE, outline=OUTLINE)
    d.rectangle([6, 11, 15, 12], fill=rgba("#5a3214"))
    d.arc([14, 12, 20, 18], 270, 90, fill=OUTLINE)
    d.line([(3, 21), (19, 21)], fill=OUTLINE)
    steam = rgba("#ffffff", 200)
    for i, x in enumerate((7, 10, 13)):
        off = (f + i) % 3
        d.point((x + (off % 2), 8 - off), fill=steam)
        d.point((x + ((off + 1) % 2), 6 - off), fill=steam)
        d.point((x + (off % 2), 4 - off), fill=steam)
    return im


def icon_rocket(f):
    im, d = canvas("#1b1f4b", "#05061a")
    random.seed(f)
    for _ in range(6):
        d.point((random.randrange(S), random.randrange(S)), fill=WHITE)
    dy = -f % 2
    body = rgba("#e8e8f0")
    d.polygon([(12, 1 + dy), (16, 7 + dy), (16, 16 + dy), (8, 16 + dy), (8, 7 + dy)], fill=body, outline=OUTLINE)
    d.ellipse([10, 7 + dy, 14, 11 + dy], fill=rgba("#40a0ff"), outline=OUTLINE)
    d.polygon([(8, 12 + dy), (4, 18 + dy), (8, 16 + dy)], fill=RED, outline=OUTLINE)
    d.polygon([(16, 12 + dy), (20, 18 + dy), (16, 16 + dy)], fill=RED, outline=OUTLINE)
    flame = [rgba("#ffd23f"), rgba("#ff7a1a")][f % 2]
    d.polygon([(9, 17 + dy), (15, 17 + dy), (12, 22 + dy - (f % 2))], fill=flame)
    return im


def icon_heart(f):
    im, d = canvas("#ffe0ea", "#ff7aa8")
    k = [0, 1, 0, -1][f]
    red = rgba("#e8243c")
    d.ellipse([4 - k, 5 - k, 12 + k, 13 + k], fill=red)
    d.ellipse([11 - k, 5 - k, 19 + k, 13 + k], fill=red)
    d.polygon([(4 - k, 10), (19 + k, 10), (12, 20 + k)], fill=red)
    d.point((8, 8), fill=WHITE)
    d.point((7, 9), fill=WHITE)
    return im


def icon_star(f):
    im, d = canvas("#1c2a6b", "#0a0f2e")
    pts = []
    for i in range(10):
        r = 9 if i % 2 == 0 else 4
        a = -math.pi / 2 + i * math.pi / 5
        pts.append((12 + r * math.cos(a), 12 + r * math.sin(a)))
    d.polygon(pts, fill=YELLOW, outline=YELLOW_D)
    sparkle = [(3, 4), (20, 3), (19, 19), (4, 19)][f]
    d.line([(sparkle[0] - 1, sparkle[1]), (sparkle[0] + 1, sparkle[1])], fill=WHITE)
    d.line([(sparkle[0], sparkle[1] - 1), (sparkle[0], sparkle[1] + 1)], fill=WHITE)
    return im


def icon_sun(f):
    im, d = canvas("#9ad8ff", "#4ab0f0")
    for i in range(8):
        a = i * math.pi / 4 + f * math.pi / 16
        d.line([(12 + 7 * math.cos(a), 12 + 7 * math.sin(a)), (12 + 11 * math.cos(a), 12 + 11 * math.sin(a))], fill=rgba("#ff9a1a"))
    ellipse(d, [6, 6, 17, 17], YELLOW, outline=YELLOW_D)
    eyes(d, 11, 9, 13)
    smile(d, 12, 13, 3)
    return im


def icon_moon(f):
    im, d = canvas("#22306b", "#0a0f30")
    d.ellipse([5, 3, 19, 19], fill=rgba("#fff3b0"))
    d.ellipse([9, 1, 23, 17], fill=rgba("#1a2660"))
    stars = [(4, 20), (20, 19), (16, 5), (3, 7)]
    for i, (x, y) in enumerate(stars):
        if (i + f) % 2 == 0:
            d.point((x, y), fill=WHITE)
            d.point((x + 1, y), fill=rgba("#ffffff", 140))
    d.point((8, 9), fill=BLACK)
    d.arc([6, 11, 11, 15], 20, 160, fill=BLACK)
    return im


def icon_fish(f):
    im, d = canvas("#5ad0ff", "#0a5fa8")
    dx = [0, 1, 2, 1][f]
    orange = rgba("#ff8a1a")
    d.ellipse([4 + dx, 8, 16 + dx, 17], fill=orange, outline=OUTLINE)
    tail = [(16 + dx, 12), (21 + dx, 8 + (f % 2)), (21 + dx, 17 - (f % 2))]
    d.polygon(tail, fill=orange, outline=OUTLINE)
    d.point((7 + dx, 11), fill=BLACK)
    for i in range(3):
        by = 8 - ((f + i * 2) % 6)
        if by > 0:
            d.ellipse([4 + i * 2, by, 5 + i * 2, by + 1], outline=WHITE)
    return im


def icon_duck(f):
    im, d = canvas("#9ee4ff", "#3aa0e0")
    d.rectangle([0, 18, 23, 23], fill=rgba("#2f7fd0"))
    bob = f % 2
    yel = rgba("#ffe23a")
    d.ellipse([5, 11 + bob, 19, 20 + bob], fill=yel, outline=OUTLINE)
    d.ellipse([12, 4 + bob, 19, 12 + bob], fill=yel, outline=OUTLINE)
    d.polygon([(19, 8 + bob), (23, 9 + bob), (19, 10 + bob)], fill=rgba("#ff8a1a"), outline=OUTLINE)
    d.point((16, 7 + bob), fill=BLACK)
    for x in range(0, 24, 4):
        d.point(((x + f) % 24, 18), fill=WHITE)
    return im


def icon_music(f):
    im, d = canvas("#d9b8ff", "#7b3fd0")
    for i, x in enumerate((5, 14)):
        dy = [0, -2, 0, 2][(f + i * 2) % 4]
        d.ellipse([x, 15 + dy, x + 4, 19 + dy], fill=BLACK)
        d.line([(x + 4, 6 + dy), (x + 4, 17 + dy)], fill=BLACK)
        d.line([(x + 4, 6 + dy), (x + 7, 9 + dy)], fill=BLACK)
    return im


def icon_ball(f):
    im, d = canvas("#b8f0b0", "#3aa03a")
    y = [3, 7, 10, 7][f]
    d.ellipse([7, y, 17, y + 10], fill=WHITE, outline=OUTLINE)
    d.polygon([(12, y + 3), (14, y + 5), (13, y + 7), (11, y + 7), (10, y + 5)], fill=BLACK)
    d.line([(4, 21), (20, 21)], fill=rgba("#1e6b1e"))
    return im


def icon_gamepad(f):
    im, d = canvas("#ffe9a8", "#ffb23f")
    d.rounded_rectangle([2, 7, 21, 17], radius=4, fill=rgba("#3a3a4a"), outline=OUTLINE)
    d.rectangle([5, 11, 9, 12], fill=WHITE)
    d.rectangle([6, 10, 8, 13], fill=WHITE)
    colors = [RED, rgba("#40c040"), rgba("#4060ff"), YELLOW]
    for i, (x, y) in enumerate(((15, 10), (17, 12), (15, 14), (13, 12))):
        c = colors[i] if i == f else rgba("#777777")
        d.ellipse([x - 1, y - 1, x + 1, y + 1], fill=c)
    return im


def icon_storm(f):
    im, d = canvas("#5a6478", "#2a3040")
    grey = rgba("#c8ccd8")
    for box in ([2, 5, 11, 12], [7, 2, 17, 11], [12, 5, 21, 12]):
        d.ellipse(box, fill=grey)
    if f in (1, 2):
        d.polygon([(12, 12), (9, 17), (12, 17), (10, 22), (15, 15), (12, 15), (14, 12)], fill=YELLOW)
    for i in range(4):
        x = 4 + i * 5 + (f % 2)
        d.line([(x, 14 + (f % 3)), (x - 1, 16 + (f % 3))], fill=rgba("#7ab8ff"))
    return im


def icon_cactus(f):
    im, d = canvas("#ffd9a0", "#e88a3a")
    green = rgba("#3a9a4a")
    d.rounded_rectangle([9, 5, 14, 21], radius=2, fill=green, outline=OUTLINE)
    d.rounded_rectangle([4, 9, 8, 15], radius=2, fill=green, outline=OUTLINE)
    d.rounded_rectangle([15, 7, 19, 13], radius=2, fill=green, outline=OUTLINE)
    d.rectangle([6, 21, 17, 23], fill=rgba("#c0582a"))
    petals = [PINK, rgba("#ff5ab0"), rgba("#ff2a8a"), rgba("#ff5ab0")][f]
    r = 1 + (f % 3 > 0)
    d.ellipse([11 - r, 4 - r, 12 + r, 5 + r], fill=petals)
    return im


def icon_pumpkin(f):
    im, d = canvas("#2a1a40", "#0e0618")
    orange = rgba("#ff8a1a")
    d.rectangle([11, 2, 12, 5], fill=rgba("#3a7a2a"))
    ellipse(d, [3, 5, 20, 21], orange)
    d.arc([7, 5, 16, 21], 90, 270, fill=rgba("#c85a0a"))
    glow = [rgba("#ffe23a"), rgba("#ffb020"), rgba("#ffe23a"), rgba("#fff080")][f]
    d.polygon([(7, 11), (10, 11), (8, 8)], fill=glow)
    d.polygon([(13, 11), (16, 11), (15, 8)], fill=glow)
    d.polygon([(7, 15), (16, 15), (14, 18), (9, 18)], fill=glow)
    return im


def icon_rainbow(f):
    im, d = canvas("#c8ecff", "#7ac8ff")
    cols = ["#ff3b3b", "#ff9a1a", "#ffe23a", "#4ad04a", "#3a8aff", "#8a4aff"]
    cols = cols[f:] + cols[:f]
    for i, c in enumerate(cols):
        d.arc([1 + i, 4 + i, 22 - i, 26 - i], 180, 360, fill=rgba(c), width=1)
    d.ellipse([0, 15, 7, 21], fill=WHITE)
    d.ellipse([16, 15, 23, 21], fill=WHITE)
    return im


def icon_icecream(f):
    im, d = canvas("#ffe6f2", "#ffb3d6")
    d.polygon([(7, 11), (17, 11), (12, 22)], fill=rgba("#e0a050"), outline=OUTLINE)
    d.line([(9, 13), (14, 18)], fill=rgba("#b07020"))
    d.line([(15, 13), (10, 18)], fill=rgba("#b07020"))
    ellipse(d, [6, 3, 18, 13], rgba("#ff9ad0"))
    d.ellipse([10, 1, 14, 5], fill=RED)
    sprinkles = [(8, 7), (12, 9), (15, 6), (10, 5)]
    cols = [rgba("#40c0ff"), YELLOW, rgba("#60e060"), WHITE]
    for i, p in enumerate(sprinkles):
        d.point(p, fill=cols[(i + f) % 4])
    return im


def icon_bunny(f):
    im, d = canvas("#d8ffd0", "#80d870")
    white = rgba("#fafafa")
    ear = 0 if f != 2 else 2
    d.ellipse([6, 0 + ear, 10, 11], fill=white, outline=OUTLINE)
    d.ellipse([13, 0, 17, 11], fill=white, outline=OUTLINE)
    d.ellipse([7, 2 + ear, 9, 9], fill=PINK)
    d.ellipse([14, 2, 16, 9], fill=PINK)
    ellipse(d, [4, 8, 19, 21], white)
    eyes(d, 13, 8, 14, closed=f == 3)
    d.point((11, 16), fill=PINK)
    d.point((12, 16), fill=PINK)
    d.line([(10, 18), (13, 18)], fill=OUTLINE)
    return im


BUDDY_ICONS = [
    ("smiley", icon_smiley, [0, 0, 1, 2, 0, 3]),
    ("cool", icon_cool, [0, 1, 2, 3, 4, 5]),
    ("cat", icon_cat, [0, 0, 2, 0, 3, 0]),
    ("dog", icon_dog, [0, 1, 0, 1]),
    ("frog", icon_frog, [0, 0, 0, 2, 0]),
    ("ghost", icon_ghost, [0, 1, 2, 3]),
    ("alien", icon_alien, [0, 1]),
    ("robot", icon_robot, [0, 1, 0, 1]),
    ("pizza", icon_pizza, [0, 1, 2, 3]),
    ("coffee", icon_coffee, [0, 1, 2]),
    ("rocket", icon_rocket, [0, 1, 2, 3]),
    ("heart", icon_heart, [0, 1, 0, 3]),
    ("star", icon_star, [0, 1, 2, 3]),
    ("sun", icon_sun, [0, 1, 2, 3]),
    ("moon", icon_moon, [0, 1]),
    ("fish", icon_fish, [0, 1, 2, 3]),
    ("duck", icon_duck, [0, 1, 2, 3]),
    ("music", icon_music, [0, 1, 2, 3]),
    ("ball", icon_ball, [0, 1, 2, 3]),
    ("gamepad", icon_gamepad, [0, 1, 2, 3]),
    ("storm", icon_storm, [0, 0, 1, 2, 0]),
    ("cactus", icon_cactus, [0, 1, 2, 3]),
    ("pumpkin", icon_pumpkin, [0, 1, 2, 3]),
    ("rainbow", icon_rainbow, [0, 1, 2, 3, 4, 5]),
    ("icecream", icon_icecream, [0, 1, 2, 3]),
    ("bunny", icon_bunny, [0, 0, 2, 0, 3]),
]


def write_gif(path: Path, frames: list[Image.Image], ms: int):
    big = [f.convert("RGB").resize((48, 48), Image.NEAREST) for f in frames]
    pal = [f.quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE) for f in big]
    pal[0].save(path, save_all=True, append_images=pal[1:], duration=ms, loop=0, disposal=1, optimize=False)


def make_buddy_icons():
    BUDDY.mkdir(parents=True, exist_ok=True)
    names = []
    for name, fn, seq in BUDDY_ICONS:
        frames = [fn(i) for i in seq]
        write_gif(BUDDY / f"{name}.gif", frames, 220)
        names.append(name)
    (BUDDY / "index.json").write_text('{"icons": [' + ", ".join(f'"{n}"' for n in names) + "]}\n")


# ---------------------------------------------------------------- smileys

def make_smileys():
    SMILEY.mkdir(parents=True, exist_ok=True)
    Z = 20

    def base():
        im = Image.new("RGBA", (Z, Z), CLEAR)
        d = ImageDraw.Draw(im)
        d.ellipse([1, 1, 18, 18], fill=YELLOW, outline=rgba("#8a5a00"))
        return im, d

    def e(d, closed=False, left_wink=False):
        if left_wink:
            d.line([(5, 7), (8, 7)], fill=BLACK)
        else:
            d.rectangle([6, 6, 7, 8] if not closed else [5, 7, 8, 7], fill=BLACK)
        d.rectangle([12, 6, 13, 8] if not closed else [11, 7, 14, 7], fill=BLACK)

    def draw(name):
        im, d = base()
        if name == "smile":
            e(d); d.arc([5, 7, 14, 15], 20, 160, fill=BLACK)
        elif name == "frown":
            e(d); d.arc([5, 12, 14, 18], 200, 340, fill=BLACK)
        elif name == "wink":
            e(d, left_wink=True); d.arc([5, 7, 14, 15], 20, 160, fill=BLACK)
        elif name == "tongue":
            e(d); d.line([(6, 12), (13, 12)], fill=BLACK); d.rectangle([9, 13, 11, 15], fill=PINK)
        elif name == "surprised":
            e(d); d.ellipse([8, 11, 11, 15], fill=BLACK)
        elif name == "kiss":
            e(d, closed=True); d.ellipse([8, 11, 11, 14], fill=RED)
        elif name == "yell":
            d.line([(5, 5), (8, 7)], fill=BLACK); d.line([(14, 5), (11, 7)], fill=BLACK)
            e(d); d.ellipse([6, 10, 13, 16], fill=rgba("#7a1010"))
        elif name == "cool":
            d.rectangle([4, 6, 15, 9], fill=BLACK); d.point((6, 7), fill=WHITE); d.arc([5, 7, 14, 15], 20, 160, fill=BLACK)
        elif name == "money":
            e(d); d.rectangle([6, 11, 13, 15], fill=rgba("#3aa03a")); d.text((8, 10), "$", fill=WHITE)
        elif name == "foot":
            e(d); d.ellipse([7, 11, 15, 16], fill=rgba("#e8b080"), outline=BLACK)
        elif name == "embarrassed":
            e(d); d.ellipse([3, 10, 6, 12], fill=PINK); d.ellipse([13, 10, 16, 12], fill=PINK); d.line([(7, 13), (12, 13)], fill=BLACK)
        elif name == "innocent":
            im2 = Image.new("RGBA", (Z, Z), CLEAR); d2 = ImageDraw.Draw(im2)
            d2.ellipse([2, 3, 17, 18], fill=YELLOW, outline=rgba("#8a5a00"))
            d2.ellipse([4, 0, 15, 3], outline=rgba("#f0c000"))
            im, d = im2, d2
            d.rectangle([6, 8, 7, 9], fill=BLACK); d.rectangle([12, 8, 13, 9], fill=BLACK)
            d.arc([6, 9, 13, 16], 20, 160, fill=BLACK)
        elif name == "undecided":
            e(d); d.line([(6, 14), (13, 12)], fill=BLACK)
        elif name == "cry":
            e(d); d.arc([5, 12, 14, 18], 200, 340, fill=BLACK); d.line([(6, 9), (6, 12)], fill=rgba("#40a0ff")); d.line([(13, 9), (13, 13)], fill=rgba("#40a0ff"))
        elif name == "sealed":
            e(d); d.line([(5, 13), (14, 13)], fill=BLACK)
            for x in range(6, 14, 2):
                d.line([(x, 12), (x + 1, 14)], fill=BLACK)
        elif name == "laugh":
            d.arc([4, 5, 9, 9], 200, 340, fill=BLACK); d.arc([10, 5, 15, 9], 200, 340, fill=BLACK)
            d.chord([5, 9, 14, 16], 0, 180, fill=rgba("#7a1010"), outline=BLACK); d.line([(6, 12), (13, 12)], fill=WHITE)
        return im

    ids = ["smile", "frown", "wink", "tongue", "surprised", "kiss", "yell", "cool", "money", "foot",
           "embarrassed", "innocent", "undecided", "cry", "sealed", "laugh"]
    for name in ids:
        draw(name).resize((40, 40), Image.NEAREST).save(SMILEY / f"{name}.png")


# ---------------------------------------------------------------- UI icons

def make_ui_icons():
    UI.mkdir(parents=True, exist_ok=True)
    Z = 24

    def new():
        im = Image.new("RGBA", (Z, Z), CLEAR)
        return im, ImageDraw.Draw(im)

    icons = {}

    im, d = new()  # Warn: jagged red/yellow bolt
    d.polygon([(13, 1), (5, 13), (11, 13), (8, 23), (19, 9), (13, 9), (16, 1)], fill=rgba("#ffd23f"), outline=rgba("#c0281e"))
    icons["warn"] = im

    im, d = new()  # Block: person with no-sign
    d.ellipse([8, 4, 15, 11], fill=rgba("#f0c090"), outline=OUTLINE)
    d.pieslice([5, 11, 18, 26], 180, 360, fill=rgba("#4a7ad0"), outline=OUTLINE)
    d.ellipse([2, 2, 21, 21], outline=rgba("#d02020"), width=2)
    d.line([(5, 5), (18, 18)], fill=rgba("#d02020"), width=2)
    icons["block"] = im

    im, d = new()  # Expressions: paint palette
    d.ellipse([1, 4, 22, 21], fill=rgba("#d8a060"), outline=rgba("#7a4a1a"))
    d.ellipse([14, 13, 18, 17], fill=CLEAR, outline=rgba("#7a4a1a"))
    for c, (x, y) in zip(["#e02020", "#2060e0", "#20a020", "#ffd020", "#a020c0"], [(5, 9), (9, 6), (14, 6), (18, 9), (6, 14)]):
        d.ellipse([x - 2, y - 2, x + 1, y + 1], fill=rgba(c))
    icons["expressions"] = im

    im, d = new()  # Send: envelope with speed lines
    d.rectangle([6, 6, 22, 18], fill=WHITE, outline=OUTLINE)
    d.line([(6, 6), (14, 13), (22, 6)], fill=OUTLINE)
    for y in (8, 12, 16):
        d.line([(0, y), (4, y)], fill=rgba("#2a6ad0"))
    icons["send"] = im

    im, d = new()  # Image
    d.rectangle([2, 4, 21, 19], fill=rgba("#bfe4ff"), outline=OUTLINE)
    d.polygon([(3, 18), (9, 10), (13, 15), (16, 12), (20, 18)], fill=rgba("#3aa03a"))
    d.ellipse([14, 6, 18, 10], fill=YELLOW)
    icons["image"] = im

    im, d = new()  # File: paperclip
    d.rounded_rectangle([8, 2, 15, 20], radius=3, outline=rgba("#6a6a7a"), width=2)
    d.rounded_rectangle([10, 6, 13, 17], radius=2, outline=rgba("#6a6a7a"), width=1)
    icons["file"] = im

    im, d = new()  # Link: chain
    d.rounded_rectangle([2, 8, 12, 15], radius=3, outline=rgba("#2050c0"), width=2)
    d.rounded_rectangle([11, 8, 21, 15], radius=3, outline=rgba("#2050c0"), width=2)
    icons["link"] = im

    im, d = new()  # IM: speech bubble with pencil lines
    d.rounded_rectangle([2, 3, 21, 16], radius=4, fill=WHITE, outline=OUTLINE)
    d.polygon([(6, 16), (5, 21), (11, 16)], fill=WHITE, outline=OUTLINE)
    for y in (7, 10, 13):
        d.line([(6, y), (17, y)], fill=rgba("#2a6ad0"))
    icons["im"] = im

    im, d = new()  # Chat: two heads
    for x, col in ((3, "#e06a2a"), (11, "#2a8ad0")):
        d.ellipse([x + 2, 4, x + 8, 10], fill=rgba("#f0c090"), outline=OUTLINE)
        d.pieslice([x, 10, x + 10, 24], 180, 360, fill=rgba(col), outline=OUTLINE)
    icons["chat"] = im

    im, d = new()  # Info: i in blue circle
    d.ellipse([2, 2, 21, 21], fill=rgba("#2a6ad0"), outline=rgba("#16408a"))
    d.rectangle([11, 9, 12, 17], fill=WHITE)
    d.rectangle([11, 5, 12, 6], fill=WHITE)
    icons["info"] = im

    im, d = new()  # Setup: wrench
    d.line([(5, 19), (15, 9)], fill=rgba("#8a8a9a"), width=4)
    d.ellipse([12, 3, 21, 12], fill=rgba("#8a8a9a"))
    d.rectangle([16, 3, 20, 7], fill=CLEAR)
    icons["setup"] = im

    im, d = new()  # Away: moon with zzz
    d.ellipse([2, 6, 16, 20], fill=rgba("#ffe680"))
    d.ellipse([7, 3, 21, 17], fill=CLEAR)
    d.text((15, 2), "z", fill=rgba("#2a4ad0"))
    icons["away"] = im

    im, d = new()  # Add buddy
    d.ellipse([5, 3, 12, 10], fill=rgba("#f0c090"), outline=OUTLINE)
    d.pieslice([2, 10, 15, 24], 180, 360, fill=rgba("#3aa03a"), outline=OUTLINE)
    d.rectangle([17, 8, 19, 18], fill=rgba("#2aa02a"))
    d.rectangle([13, 12, 23, 14], fill=rgba("#2aa02a"))
    icons["addbuddy"] = im

    im, d = new()  # Smiley button
    d.ellipse([2, 2, 21, 21], fill=YELLOW, outline=rgba("#8a5a00"))
    d.rectangle([8, 8, 9, 10], fill=BLACK)
    d.rectangle([14, 8, 15, 10], fill=BLACK)
    d.arc([6, 9, 17, 17], 20, 160, fill=BLACK)
    icons["smiley"] = im

    for name, im in icons.items():
        im.save(UI / f"{name}.png")

    # Desktop icons (48x48 from 24x24 art)
    desk = {}
    im, d = new()  # My Computer look-alike: beige monitor + tower
    d.rectangle([2, 3, 17, 15], fill=rgba("#e8e2c8"), outline=OUTLINE)
    d.rectangle([4, 5, 15, 13], fill=rgba("#2a6ad0"))
    d.line([(5, 6), (9, 6)], fill=rgba("#9ad0ff"))
    d.rectangle([7, 16, 12, 18], fill=rgba("#c8c2a8"), outline=OUTLINE)
    d.rectangle([4, 19, 20, 21], fill=rgba("#e8e2c8"), outline=OUTLINE)
    d.rectangle([18, 6, 22, 18], fill=rgba("#e8e2c8"), outline=OUTLINE)
    desk["computer"] = im
    im, d = new()  # Recycle bin look-alike: wire basket
    d.polygon([(5, 6), (19, 6), (17, 22), (7, 22)], fill=rgba("#c8d8e8", 200), outline=rgba("#5a6a7a"))
    for x in range(7, 18, 3):
        d.line([(x, 7), (x - (1 if x < 12 else -1), 21)], fill=rgba("#7a8a9a"))
    d.rectangle([4, 4, 20, 6], fill=rgba("#a8b8c8"), outline=rgba("#5a6a7a"))
    desk["recycle"] = im
    im, d = new()  # Read me: notepad
    d.rectangle([5, 2, 19, 22], fill=WHITE, outline=OUTLINE)
    d.rectangle([5, 2, 19, 4], fill=rgba("#2a6ad0"))
    for y in range(7, 21, 3):
        d.line([(7, y), (17, y)], fill=rgba("#9a9aaa"))
    desk["readme"] = im
    for name, im in desk.items():
        im.resize((48, 48), Image.NEAREST).save(UI / f"desk-{name}.png")


# ---------------------------------------------------------------- sounds

RATE = 22050


def write_wav(path: Path, samples: np.ndarray):
    samples = np.clip(samples, -1, 1)
    data = (samples * 32767 * 0.85).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(data)


def env(n, attack=0.005, release=0.1):
    t = np.arange(n) / RATE
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    r = np.clip((n / RATE - t) / max(release, 1e-4), 0, 1)
    return a * r


def tone(freq, dur, kind="sine", decay=None):
    n = int(RATE * dur)
    t = np.arange(n) / RATE
    if callable(freq):
        phase = 2 * np.pi * np.cumsum(freq(t)) / RATE
    else:
        phase = 2 * np.pi * freq * t
    if kind == "sine":
        s = np.sin(phase)
    elif kind == "saw":
        s = 2 * ((phase / (2 * np.pi)) % 1) - 1
    else:
        s = np.sign(np.sin(phase))
    if decay:
        s *= np.exp(-t / decay)
    return s


def lowpass(x, a=0.2):
    y = np.zeros_like(x)
    acc = 0.0
    for i, v in enumerate(x):
        acc += a * (v - acc)
        y[i] = acc
    return y


def click(dur=0.02, bright=0.6):
    rng = np.random.default_rng(1)
    n = int(RATE * dur)
    return rng.uniform(-1, 1, n) * np.exp(-np.arange(n) / (RATE * 0.004)) * bright


def make_sounds():
    SOUNDS.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(7)

    # Door open: latch click, then a rising wooden creak
    creak_d = 0.55
    n = int(RATE * creak_d)
    t = np.arange(n) / RATE
    f = 140 + 160 * t / creak_d + 25 * np.sin(2 * np.pi * 11 * t)
    creak = tone(lambda tt: 140 + 160 * tt / creak_d + 25 * np.sin(2 * np.pi * 11 * tt), creak_d, "saw")
    creak = lowpass(creak * (0.6 + 0.4 * rng.uniform(0, 1, n)), 0.15) * env(n, 0.05, 0.2) * 1.6
    door_open = np.concatenate([click(0.03), np.zeros(int(RATE * 0.03)), creak])
    write_wav(SOUNDS / "door-open.wav", door_open)

    # Door close: short creak then a low thud and latch
    short = tone(lambda tt: 260 - 120 * tt / 0.18, 0.18, "saw")
    short = lowpass(short, 0.15) * env(len(short), 0.02, 0.08) * 1.2
    thud = tone(lambda tt: 90 - 40 * tt, 0.3, "sine", decay=0.07)
    thud += lowpass(rng.uniform(-1, 1, len(thud)), 0.08) * np.exp(-np.arange(len(thud)) / (RATE * 0.03)) * 2
    door_close = np.concatenate([short, thud * 1.1 + np.pad(click(0.03, 0.5), (0, len(thud) - int(RATE * 0.03)))])
    write_wav(SOUNDS / "door-close.wav", door_close)

    # IM received: bubbly two-step "blip-bloop"
    a = tone(lambda tt: 700 + 500 * tt / 0.08, 0.08, "sine") * env(int(RATE * 0.08), 0.005, 0.03)
    b = tone(lambda tt: 1100 - 300 * tt / 0.14, 0.14, "sine") * env(int(RATE * 0.14), 0.005, 0.08)
    write_wav(SOUNDS / "im-receive.wav", np.concatenate([a, np.zeros(int(RATE * 0.02)), b]))

    # IM sent: soft swoosh
    n = int(RATE * 0.22)
    noise = rng.uniform(-1, 1, n)
    sweep = np.linspace(0.05, 0.5, n)
    y = np.zeros(n)
    acc = 0.0
    for i in range(n):
        acc += sweep[i] * (noise[i] - acc)
        y[i] = acc
    write_wav(SOUNDS / "im-send.wav", y * env(n, 0.06, 0.12) * 0.9)

    # Chat invite: three-note bell
    notes = []
    for fr in (659.25, 783.99, 1046.5):
        s = tone(fr, 0.35, "sine", decay=0.15) + 0.3 * tone(fr * 2.01, 0.35, "sine", decay=0.08)
        notes.append(s[: int(RATE * 0.16)])
    tail = tone(1046.5, 0.4, "sine", decay=0.18)
    write_wav(SOUNDS / "invite.wav", np.concatenate(notes[:2] + [tail]) * 0.7)

    # File received: ding-dong
    ding = tone(880, 0.35, "sine", decay=0.18) + 0.25 * tone(1760, 0.35, "sine", decay=0.1)
    dong = tone(660, 0.5, "sine", decay=0.25) + 0.25 * tone(1320, 0.5, "sine", decay=0.12)
    write_wav(SOUNDS / "file.wav", np.concatenate([ding[: int(RATE * 0.2)], dong]) * 0.7)

    # Warned: low buzz
    buzz = tone(110, 0.35, "square") * env(int(RATE * 0.35), 0.01, 0.1)
    write_wav(SOUNDS / "warn.wav", lowpass(buzz, 0.1) * 1.2)


# ---------------------------------------------------------------- wallpaper and app icons

WALLPAPER = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1f5fd1"/>
      <stop offset="0.55" stop-color="#6aa8f0"/>
      <stop offset="1" stop-color="#b9dcff"/>
    </linearGradient>
    <linearGradient id="hill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#6ccf3a"/>
      <stop offset="0.5" stop-color="#3e9e22"/>
      <stop offset="1" stop-color="#2a7314"/>
    </linearGradient>
    <linearGradient id="hill2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#8ee05a"/>
      <stop offset="1" stop-color="#3f9a24"/>
    </linearGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="18"/></filter>
  </defs>
  <rect width="1600" height="1000" fill="url(#sky)"/>
  <g fill="#ffffff" opacity="0.85" filter="url(#soft)">
    <ellipse cx="300" cy="200" rx="190" ry="45"/>
    <ellipse cx="420" cy="170" rx="140" ry="50"/>
    <ellipse cx="1150" cy="140" rx="230" ry="50"/>
    <ellipse cx="1300" cy="180" rx="160" ry="40"/>
    <ellipse cx="800" cy="300" rx="120" ry="25"/>
  </g>
  <path d="M0 760 C 300 610, 620 600, 900 680 S 1400 760, 1600 690 L1600 1000 L0 1000 Z" fill="url(#hill2)"/>
  <path d="M0 640 C 260 560, 520 600, 760 700 C 980 790, 1250 820, 1600 860 L1600 1000 L0 1000 Z" fill="url(#hill)"/>
</svg>
"""


def make_wallpaper_and_icons():
    (PUB / "wallpaper.svg").write_text(WALLPAPER)
    icons_src = ROOT / "assets" / "icons"
    dst = PUB / "app-icons"
    dst.mkdir(parents=True, exist_ok=True)
    for f in icons_src.iterdir():
        if f.suffix in (".png", ".ico"):
            shutil.copy(f, dst / f.name)
    shutil.copy(icons_src / "mol.ico", PUB / "favicon.ico")
    for name in ("mol-logo-256.png", "mol-logo-512.png"):
        shutil.copy(ROOT / "assets" / "logo" / name, dst / name)


if __name__ == "__main__":
    make_buddy_icons()
    make_smileys()
    make_ui_icons()
    make_sounds()
    make_wallpaper_and_icons()
    print("assets written to", PUB)
