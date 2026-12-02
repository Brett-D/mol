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

import json
import math
import runpy
import random
import re
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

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


# ------------------------------------------- pixel font, speech bubbles, sprites

# Hand-made 3x5 pixel font (a few glyphs are narrower). "~" is a tiny heart.
FONT = {
    "A": [".#.", "#.#", "###", "#.#", "#.#"],
    "B": ["##.", "#.#", "##.", "#.#", "##."],
    "C": [".##", "#..", "#..", "#..", ".##"],
    "D": ["##.", "#.#", "#.#", "#.#", "##."],
    "E": ["###", "#..", "##.", "#..", "###"],
    "F": ["###", "#..", "##.", "#..", "#.."],
    "G": [".##", "#..", "#.#", "#.#", ".##"],
    "H": ["#.#", "#.#", "###", "#.#", "#.#"],
    "I": ["###", ".#.", ".#.", ".#.", "###"],
    "J": ["..#", "..#", "..#", "#.#", ".#."],
    "K": ["#.#", "#.#", "##.", "#.#", "#.#"],
    "L": ["#..", "#..", "#..", "#..", "###"],
    "M": ["#.#", "###", "###", "#.#", "#.#"],
    "N": ["##.", "#.#", "#.#", "#.#", "#.#"],
    "O": ["###", "#.#", "#.#", "#.#", "###"],
    "P": ["##.", "#.#", "##.", "#..", "#.."],
    "Q": [".#.", "#.#", "#.#", "##.", ".##"],
    "R": ["##.", "#.#", "##.", "#.#", "#.#"],
    "S": [".##", "#..", ".#.", "..#", "##."],
    "T": ["###", ".#.", ".#.", ".#.", ".#."],
    "U": ["#.#", "#.#", "#.#", "#.#", "###"],
    "V": ["#.#", "#.#", "#.#", "#.#", ".#."],
    "W": ["#.#", "#.#", "###", "###", "#.#"],
    "X": ["#.#", "#.#", ".#.", "#.#", "#.#"],
    "Y": ["#.#", "#.#", ".#.", ".#.", ".#."],
    "Z": ["###", "..#", ".#.", "#..", "###"],
    "0": [".#.", "#.#", "#.#", "#.#", ".#."],
    "1": [".#.", "##.", ".#.", ".#.", "###"],
    "2": ["##.", "..#", ".#.", "#..", "###"],
    "3": ["##.", "..#", ".#.", "..#", "##."],
    "4": ["#.#", "#.#", "###", "..#", "..#"],
    "5": ["###", "#..", "##.", "..#", "##."],
    "6": [".##", "#..", "###", "#.#", "###"],
    "7": ["###", "..#", ".#.", ".#.", ".#."],
    "8": ["###", "#.#", "###", "#.#", "###"],
    "9": ["###", "#.#", "###", "..#", "##."],
    "?": ["##.", "..#", ".#.", "...", ".#."],
    "!": ["#", "#", "#", ".", "#"],
    ".": [".", ".", ".", ".", "#"],
    " ": ["..", "..", "..", "..", ".."],
    "~": [".#.#.", "#####", "#####", ".###.", "..#.."],
}


def text_w(s: str) -> int:
    s = s.upper()
    return sum(len(FONT[c][0]) for c in s) + len(s) - 1


def text(d, x, y, s, color=BLACK):
    for c in s.upper():
        g = FONT[c]
        for r, row in enumerate(g):
            for i, ch in enumerate(row):
                if ch == "#":
                    d.point((x + i, y + r), fill=color)
        x += len(g[0]) + 1


def bubble(d, x, y, s, tail=None, fill=WHITE, ink=BLACK):
    """Speech bubble with top-left (x, y), 9px tall; tail=(tx, -1|1) hangs 2px below."""
    w = text_w(s)
    x2, y2 = x + w + 3, y + 8
    d.rectangle([x + 1, y + 1, x2 - 1, y2 - 1], fill=fill)
    d.line([(x + 1, y), (x2 - 1, y)], fill=OUTLINE)
    d.line([(x + 1, y2), (x2 - 1, y2)], fill=OUTLINE)
    d.line([(x, y + 1), (x, y2 - 1)], fill=OUTLINE)
    d.line([(x2, y + 1), (x2, y2 - 1)], fill=OUTLINE)
    text(d, x + 2, y + 2, s, ink)
    if tail is not None:
        tx, k = tail
        d.point((tx, y2), fill=fill)
        d.point((tx - k, y2), fill=fill)
        d.point((tx + k, y2 + 1), fill=OUTLINE)
        d.point((tx, y2 + 1), fill=fill)
        d.point((tx - k, y2 + 1), fill=OUTLINE)
        d.point((tx + k, y2 + 2), fill=OUTLINE)
        d.point((tx, y2 + 2), fill=OUTLINE)


def cbubble(d, y, s, tail_x=None, k=-1, **kw):
    """Horizontally centred bubble."""
    x = (S - (text_w(s) + 4)) // 2
    bubble(d, x, y, s, None if tail_x is None else (tail_x, k), **kw)


def _c(v):
    return rgba(v) if isinstance(v, str) else v


def sprite(d, x, y, rows, pal):
    for r, row in enumerate(rows):
        for c, ch in enumerate(row):
            col = pal.get(ch)
            if col is not None:
                d.point((x + c, y + r), fill=col)


SKIN = rgba("#ffd2a6")
SKIN_TAN = rgba("#e0a070")
MOUTH = rgba("#a02a2a")


def pal(**kw):
    p = {"o": OUTLINE, "k": BLACK, "w": WHITE, "S": SKIN, "m": MOUTH, "p": PINK, "r": RED, "y": YELLOW}
    p.update({k: _c(v) for k, v in kw.items()})
    return p


HEART_S = [".R.R.", "RRRRR", "RRRRR", ".RRR.", "..R.."]
HEART3 = ["R.R", "RRR", ".R."]
SPARK = ["..w..", "..w..", "wwWww", "..w..", "..w.."]
SPARK_S = [".w.", "wWw", ".w."]

# Full-body chibi (10x14). H hair, S skin, T top, P pants, b shoes.
BOY = [
    "...oooo...",
    "..oHHHHo..",
    ".oHHHHHHo.",
    "oHHHHHHHHo",
    "oHSSSSSSHo",
    "oSSkSSkSSo",
    "oSSSSSSSSo",
    ".oSSmmSSo.",
    "..oooooo..",
    ".oTTTTTTo.",
    "oSoTTTToSo",
    ".ooPPPPoo.",
    "..oPooPo..",
    "..bb..bb..",
]
GIRL = [
    "...oooo...",
    "..oHHHHo..",
    ".oHHHHHHo.",
    "oHHHHHHHHo",
    "oHSSSSSSHo",
    "oHSkSSkSHo",
    "oHpSSSSpHo",
    "oHHSmmSHHo",
    ".oHooooHo.",
    "..oTTTTo..",
    ".oSTTTTSo.",
    ".oTTTTTTo.",
    "..oSooSo..",
    "..bb..bb..",
]


def chibi(d, x, y, rows=BOY, hair="#5a3214", top="#3a7aff", pants="#2a3a6a", skin=None, shoes="#202020", **extra):
    p = pal(H=hair, T=top, P=pants, b=shoes, **extra)
    if skin is not None:
        p["S"] = _c(skin)
    sprite(d, x, y, rows, p)


def bust(d, x, y, *, w=12, h=11, skin=SKIN, hair="#5a3214", shirt="#3a7aff", girl=False,
         look=0, eyes="open", mouth="smile", blush=False):
    """Big head-and-shoulders character; (x, y) is the head's top-left."""
    skin = _c(skin)
    if shirt:
        d.rounded_rectangle([x - 1, y + h - 2, x + w, y + h + 8], radius=3, fill=_c(shirt), outline=OUTLINE)
    if girl and hair:
        d.rounded_rectangle([x - 1, y + 3, x + w, y + h + 1], radius=3, fill=_c(hair), outline=OUTLINE)
    ellipse(d, [x, y, x + w - 1, y + h - 1], skin)
    if hair:
        d.chord([x, y, x + w - 1, y + h - 1], 200, 340, fill=_c(hair), outline=OUTLINE)
        d.line([(x + 1, y + 3), (x + 1, y + h // 2)], fill=_c(hair))
        d.line([(x + w - 2, y + 3), (x + w - 2, y + h // 2)], fill=_c(hair))
        d.point((x + w // 2 - 2, y + 4), fill=_c(hair))
        d.point((x + w // 2 + 1, y + 4), fill=_c(hair))
    cx = x + w // 2
    ey = y + h // 2 + 1
    e1, e2 = cx - 3 + look, cx + 2 + look
    if eyes == "open":
        d.rectangle([e1, ey, e1, ey + 1], fill=BLACK)
        d.rectangle([e2, ey, e2, ey + 1], fill=BLACK)
    elif eyes == "closed":
        d.line([(e1 - 1, ey + 1), (e1, ey + 1)], fill=BLACK)
        d.line([(e2, ey + 1), (e2 + 1, ey + 1)], fill=BLACK)
    elif eyes == "happy":
        for ex in (e1, e2):
            d.point((ex - 1, ey + 1), fill=BLACK)
            d.point((ex, ey), fill=BLACK)
            d.point((ex + 1, ey + 1), fill=BLACK)
    elif eyes == "lidded":
        d.line([(e1 - 1, ey), (e1 + 1, ey)], fill=BLACK)
        d.line([(e2 - 1, ey), (e2 + 1, ey)], fill=BLACK)
        d.point((e1, ey + 1), fill=BLACK)
        d.point((e2, ey + 1), fill=BLACK)
    elif eyes == "wide":
        for ex in (e1 - 1, e2):
            d.rectangle([ex, ey - 2, ex + 2, ey + 1], fill=WHITE, outline=OUTLINE)
            d.point((ex + 1, ey), fill=BLACK)
    my = y + h - 3
    if mouth == "smile":
        d.line([(cx - 2, my), (cx + 1, my)], fill=MOUTH)
        d.point((cx - 3, my - 1), fill=MOUTH)
        d.point((cx + 2, my - 1), fill=MOUTH)
    elif mouth == "o":
        d.rectangle([cx - 1, my - 1, cx, my], fill=MOUTH)
    elif mouth == "big_o":
        d.rectangle([cx - 1, my - 1, cx, my + 1], fill=MOUTH, outline=OUTLINE)
    elif mouth == "open":
        d.rectangle([cx - 2, my - 1, cx + 1, my], fill=MOUTH)
        d.line([(cx - 1, my), (cx, my)], fill=PINK)
    elif mouth == "flat":
        d.line([(cx - 1, my), (cx, my)], fill=MOUTH)
    elif mouth == "smirk":
        d.line([(cx - 1, my), (cx + 1, my)], fill=MOUTH)
        d.point((cx + 2, my - 1), fill=MOUTH)
    if blush:
        d.point((e1 - 1, ey + 2), fill=PINK)
        d.point((e2 + 1, ey + 2), fill=PINK)


def star_pts(cx, cy, r1, r2, n=5, rot=0.0):
    pts = []
    for i in range(n * 2):
        r = r1 if i % 2 == 0 else r2
        a = -math.pi / 2 + rot + i * math.pi / n
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def twinkles(d, pts, f, color=WHITE):
    for i, (x, y) in enumerate(pts):
        if (i + f) % 3 != 0:
            d.point((x, y), fill=color)


# ------------------------------------------- "most popular" style icons

def icon_paintball(f):
    im, d = canvas("#bfe6ff", "#e8f8ff")
    d.rectangle([0, 21, 23, 23], fill=rgba("#4f9a3a"))
    d.line([(0, 21), (23, 21)], fill=rgba("#2f6a22"))
    cols = [rgba("#ff2f9a"), rgba("#20d040")]
    shot, step = divmod(f, 3)
    splats = ([0] if f >= 2 else []) + ([1] if f == 5 else [])
    for i in splats:
        sy = [4, 12][i]
        sprite(d, 17, sy, [
            "..c.c..",
            ".ccccc.",
            "cccccc.",
            ".cccccc",
            "ccccc..",
            ".c.cc..",
            "...c...",
            "...c...",
        ], {"c": cols[i]})
    x0 = 2 - (1 if step == 0 else 0)
    col = cols[shot]
    # stick guy with helmet and goggles
    ellipse(d, [x0, 6, x0 + 6, 12], SKIN)
    d.chord([x0, 5, x0 + 6, 12], 180, 360, fill=rgba("#3a6a2a"), outline=OUTLINE)
    d.rectangle([x0 + 2, 9, x0 + 6, 10], fill=rgba("#ffcc00"), outline=OUTLINE)
    d.line([(x0 + 3, 13), (x0 + 3, 17)], fill=OUTLINE, width=2)
    d.line([(x0 + 3, 17), (x0 + 1, 20)], fill=OUTLINE, width=2)
    d.line([(x0 + 4, 17), (x0 + 6, 20)], fill=OUTLINE, width=2)
    d.line([(x0 + 4, 14), (x0 + 7, 14)], fill=OUTLINE, width=1)
    d.rectangle([x0 + 6, 13, x0 + 11, 15], fill=rgba("#555a66"), outline=OUTLINE)
    d.line([(x0 + 12, 14), (x0 + 13, 14)], fill=OUTLINE)
    d.ellipse([x0 + 7, 10, x0 + 9, 12], fill=col, outline=OUTLINE)
    if step == 0:
        for p in ((x0 + 15, 14), (x0 + 15, 12), (x0 + 15, 16), (x0 + 16, 14)):
            d.point(p, fill=rgba("#ffe23a"))
    if step < 2:
        bx, by = [(13, 12), (17, 10)][step] if shot == 0 else [(13, 14), (17, 15)][step]
        d.ellipse([bx, by, bx + 2, by + 2], fill=col, outline=OUTLINE)
        d.line([(bx - 3, by + 1), (bx - 1, by + 1)], fill=rgba("#8aa0b0"))
    return im


def icon_soda(f):
    im, d = canvas("#fff2a8", "#ffb347")
    shake = [0, -1, 1, 0, 0, 0][f]
    x = 5 + shake
    body, light, dark = rgba("#7a3cff"), rgba("#b08aff"), rgba("#4a1fb0")
    silver = rgba("#d8dce4")
    d.rectangle([x, 8, x + 12, 22], fill=body, outline=OUTLINE)
    d.line([(x + 2, 9), (x + 2, 21)], fill=light)
    d.line([(x + 10, 9), (x + 10, 21)], fill=dark)
    d.rectangle([x + 1, 6, x + 11, 8], fill=silver, outline=OUTLINE)
    d.line([(x + 1, 21), (x + 11, 21)], fill=silver)
    d.rectangle([x + 1, 12, x + 11, 18], fill=rgba("#ff8a1a"))
    text(d, x + 1, 13, "POP", WHITE)
    if f < 3:
        d.line([(x + 5, 6), (x + 7, 6)], fill=rgba("#9aa0aa"))
    else:
        d.line([(x + 7, 4), (x + 7, 6)], fill=rgba("#9aa0aa"))
    if shake:
        for yy in (10, 14, 18):
            d.point((x - 2 if shake > 0 else x + 14, yy), fill=OUTLINE)
    fizz = {
        3: [(11, 4), (12, 3), (10, 2)],
        4: [(11, 4), (12, 2), (10, 1), (13, 0), (9, 3), (14, 3)],
        5: [(11, 4), (12, 3), (9, 1), (14, 1), (7, 3), (16, 4), (11, 0), (5, 6), (18, 6)],
    }.get(f, [])
    for i, (fx, fy) in enumerate(fizz):
        c = WHITE if i % 2 == 0 else rgba("#bfe8ff")
        d.rectangle([fx, fy, fx + 1, fy + 1], fill=c)
    return im


def icon_add(f):
    im, d = canvas(["#c4f1ff", "#ffe9a8", "#c4f1ff", "#ffd0e8"][f], "#5ab8f0")
    words = ["HEY!", "LOOK!", "SQUIR", "REL!!"]
    jit = [0, 1, -1, 1][f]
    look = [-1, 1, 1, -1][f]
    bust(d, 6 + jit, 11, w=12, h=11, hair="#e06a1a", shirt="#20b070", look=look,
         eyes="open", mouth=["open", "o", "big_o", "smile"][f])
    for sx in (7, 10, 13, 16):
        d.point((sx + jit, 10 + (sx % 2)), fill=OUTLINE)
        d.point((sx + jit, 11 + (sx % 2)), fill=rgba("#e06a1a"))
    cbubble(d, 0, words[f], tail_x=12 + jit, k=-1 if f % 2 else 1)
    return im


def icon_spaz(f):
    im, d = canvas(["#fffb7a", "#9affc8", "#ffb0f0", "#9ad8ff"][f], "#ffffff")
    ox, oy = [(0, 0), (2, -1), (-2, 1), (1, 1)][f]
    cx = 12 + ox
    arms = [
        ((-6, -4), (6, 2)),
        ((-6, 3), (6, -5)),
        ((-5, -6), (6, -4)),
        ((-6, 1), (5, 4)),
    ][f]
    for ax, ay in arms:
        d.line([(cx, 15 + oy), (cx + ax, 15 + oy + ay)], fill=OUTLINE, width=2)
        d.rectangle([cx + ax - 1, 15 + oy + ay - 1, cx + ax, 15 + oy + ay], fill=SKIN, outline=OUTLINE)
    d.rounded_rectangle([cx - 3, 13 + oy, cx + 3, 19 + oy], radius=1, fill=rgba("#ff3a3a"), outline=OUTLINE)
    legs = [((-3, 4), (3, 4)), ((-4, 3), (2, 4)), ((-2, 4), (4, 3)), ((-4, 4), (4, 4))][f]
    for lx, ly in legs:
        d.line([(cx + (1 if lx > 0 else -1), 19 + oy), (cx + lx, 19 + oy + ly)], fill=OUTLINE, width=2)
    hair = rgba("#7a3a1a")
    for i, hx in enumerate(range(cx - 6, cx + 6, 2)):
        tip = hx + 1 + [-1, 1][(i + f) % 2]
        d.polygon([(hx, 4 + oy), (tip, 0 + oy + (i % 2)), (hx + 2, 4 + oy)], fill=hair, outline=OUTLINE)
    ellipse(d, [cx - 6, 2 + oy, cx + 6, 13 + oy], SKIN)
    d.chord([cx - 6, 2 + oy, cx + 6, 13 + oy], 200, 340, fill=hair, outline=OUTLINE)
    e = [(-1, 0), (1, -1), (0, 1), (-1, -1)][f]
    for ex in (cx - 4, cx + 1):
        d.rectangle([ex, 5 + oy, ex + 3, 8 + oy], fill=WHITE, outline=OUTLINE)
        px = ex + 1 + (1 if e[0] > 0 else 0)
        py = 6 + oy + (1 if e[1] > 0 else 0)
        d.point((px, py), fill=BLACK)
    d.line([(cx - 3, 11 + oy), (cx - 2, 10 + oy), (cx - 1, 11 + oy), (cx, 10 + oy), (cx + 1, 11 + oy), (cx + 2, 10 + oy)], fill=MOUTH)
    for mx, my in [((1, 6), (21, 4), (3, 20)), ((22, 9), (2, 3), (20, 20)), ((1, 12), (22, 15), (12, 23)), ((21, 2), (2, 17), (19, 21))][f]:
        d.line([(mx, my), (mx + 1, my + 1)], fill=OUTLINE)
    return im


def icon_couch_potatoes(f):
    im, d = canvas("#4a3a8a", "#1a1440")
    glow = [rgba("#bcd8ff"), rgba("#e8f0ff"), rgba("#9ac0ff"), rgba("#d0e4ff")][f]
    lit = [rgba("#e0e8ff"), SKIN, rgba("#d0dcff"), SKIN][f]
    d.rectangle([16, 1, 21, 6], fill=rgba("#e8c060"), outline=OUTLINE)
    d.line([(18, 0), (19, 0)], fill=OUTLINE)
    couch, couch_d = rgba("#c8503a"), rgba("#8a3024")
    d.rounded_rectangle([1, 9, 22, 17], radius=2, fill=couch, outline=OUTLINE)
    # left guy (remote)
    d.rectangle([3, 12, 9, 18], fill=rgba("#3aaa3a"), outline=OUTLINE)
    ellipse(d, [2, 3, 10, 11], lit)
    d.chord([2, 3, 10, 11], 200, 340, fill=rgba("#3a2a1a"), outline=OUTLINE)
    d.line([(4, 7), (5, 7)], fill=BLACK)
    d.line([(7, 7), (8, 7)], fill=BLACK)
    d.point((4, 8), fill=BLACK)
    d.point((7, 8), fill=BLACK)
    d.line([(5, 10), (7, 10)], fill=MOUTH)
    d.rectangle([8, 14, 11, 15], fill=BLACK)
    d.point((11, 14), fill=RED if f % 2 else rgba("#40ff60"))
    # right guy (snacks)
    d.rectangle([14, 12, 20, 18], fill=rgba("#2a7aff"), outline=OUTLINE)
    ellipse(d, [13, 3, 21, 11], lit)
    d.chord([13, 3, 21, 11], 200, 340, fill=rgba("#e0902a"), outline=OUTLINE)
    d.line([(15, 7), (16, 7)], fill=BLACK)
    d.line([(18, 7), (19, 7)], fill=BLACK)
    d.point((15, 8), fill=BLACK)
    d.point((18, 8), fill=BLACK)
    if f in (1, 2):
        d.rectangle([16, 9, 18, 10], fill=MOUTH)
        d.rectangle([17, 11, 18, 12], fill=SKIN, outline=OUTLINE)
        d.point((17, 10), fill=YELLOW)
    else:
        d.line([(16, 10), (18, 10)], fill=MOUTH)
    # bowl of chips between them
    d.chord([9, 14, 15, 20], 0, 180, fill=rgba("#e8e8f0"), outline=OUTLINE)
    for cxp in (10, 12, 14):
        d.point((cxp, 16), fill=YELLOW)
    d.point((11, 15), fill=YELLOW)
    d.point((13, 15), fill=YELLOW_D)
    d.rectangle([0, 17, 23, 21], fill=couch_d, outline=OUTLINE)
    d.line([(12, 18), (12, 20)], fill=OUTLINE)
    d.rectangle([0, 11, 2, 21], fill=couch, outline=OUTLINE)
    d.rectangle([21, 11, 23, 21], fill=couch, outline=OUTLINE)
    d.line([(1, 22), (1, 23)], fill=OUTLINE)
    d.line([(22, 22), (22, 23)], fill=OUTLINE)
    d.line([(3, 23), (20, 23)], fill=glow)
    return im


def icon_taken(f):
    im, d = canvas("#ffe0ee", "#ff9ac8")
    chibi(d, 1, 10, BOY, hair="#3a2a1a", top="#3a7aff", pants="#2a3a6a")
    chibi(d, 12, 10, GIRL, hair="#f0c040", top="#ff4a9a", skin=SKIN)
    d.rectangle([10, 20, 12, 20], fill=SKIN)
    hearts = [(3, 7), (10, 3), (16, 6)]
    for i, (hx, hy) in enumerate(hearts):
        t = (f + i) % 4
        y = hy - t + 1
        x = hx + [0, 1, 0, -1][(f + i) % 4]
        if y > -3:
            sprite(d, x, y, HEART_S if i == 1 else HEART3, {"R": rgba("#e8243c") if i != 2 else rgba("#ff5ab0")})
    return im


def icon_first_kiss(f):
    im, d = canvas("#ffd8ec", "#ff8ac0")
    dx = [0, 1, 2, 2][f]
    bust(d, 1 + dx, 11, w=10, h=10, hair="#3a2a1a", shirt="#3a7aff", look=1,
         eyes="closed" if f >= 2 else "open", mouth="smile", blush=f >= 1)
    bust(d, 13 - dx, 11, w=10, h=10, hair="#a0401a", shirt="#ff4a9a", girl=True, look=-1,
         eyes="closed" if f >= 2 else "open", mouth="smile", blush=True)
    if f == 0:
        bubble(d, 0, 0, "KISS?", (6, 1))
    elif f == 1:
        bubble(d, 9, 0, "OK!", (16, -1))
    elif f == 2:
        sprite(d, 10, 4, HEART_S, {"R": RED})
    else:
        sprite(d, 7, 0, [
            ".ooo.ooo.",
            "oRRRoRRRo",
            "oRwRRRRRo",
            "oRRRRRRRo",
            ".oRRRRRo.",
            "..oRRRo..",
            "...oRo...",
            "....o....",
        ], pal(R="#e8243c"))
        for sx, sy in ((3, 3), (19, 2), (4, 8), (19, 8)):
            sprite(d, sx - 1, sy - 1, SPARK_S, pal(W="#ffffff", w="#ffe0f0"))
    return im


def icon_shooting_star(f):
    im, d = canvas("#060c30", "#2a1a60")
    twinkles(d, [(3, 4), (8, 12), (19, 3), (14, 9), (21, 13), (5, 17), (11, 5)], f)
    d.ellipse([-6, 18, 14, 30], fill=rgba("#0a1a18"))
    d.ellipse([8, 19, 30, 32], fill=rgba("#12241e"))
    d.rectangle([15, 16, 19, 20], fill=rgba("#1a1420"))
    d.polygon([(14, 16), (17, 13), (20, 16)], fill=rgba("#1a1420"))
    d.point((17, 18), fill=YELLOW)
    hx, hy = -2 + f * 5, 1 + f * 2
    trail = [rgba("#fff6c0"), rgba("#ffe070"), rgba("#ffb040"), rgba("#c06aff"), rgba("#5a3ab0")]
    for i, c in enumerate(trail):
        for w in (0, 1):
            d.point((hx - 2 - i * 2 - w, hy - 1 - i), fill=c)
    if 0 <= hx <= 23:
        sprite(d, hx - 2, hy - 2, SPARK, pal(W="#ffffff", w="#fff07a"))
    return im


def icon_blob(f):
    im, d = canvas("#eaffb8", "#7ad04a")
    box = [[6, 4, 17, 21], [4, 8, 19, 21], [2, 12, 21, 21], [4, 8, 19, 21]][f]
    purple, light = rgba("#a04ae0"), rgba("#d08aff")
    d.ellipse([box[0] - 2, 19, box[2] + 2, 23], fill=purple, outline=OUTLINE)
    d.rounded_rectangle(box, radius=6, fill=purple, outline=OUTLINE)
    d.line([(box[0] + 2, 20), (box[2] - 2, 20)], fill=purple)
    d.point((box[0] + 2, box[1] + 3), fill=light)
    d.point((box[0] + 3, box[1] + 2), fill=light)
    cx = (box[0] + box[2]) // 2
    ey = box[1] + 2 + (1 if f == 2 else 0)
    if f == 2:
        d.line([(cx - 2, ey + 2), (cx + 2, ey + 2)], fill=OUTLINE)
    else:
        d.ellipse([cx - 3, ey, cx + 3, ey + 5], fill=WHITE, outline=OUTLINE)
        d.rectangle([cx - 1, ey + 2, cx, ey + 3], fill=BLACK)
    my = min(box[3] - 3, ey + 8)
    d.line([(cx - 3, my), (cx + 3, my)], fill=OUTLINE)
    d.point((cx - 2, my + 1), fill=WHITE)
    d.point((cx + 2, my + 1), fill=WHITE)
    if f in (1, 2):
        d.line([(cx + 1, my + 1), (cx + 1, my + 1 + f)], fill=rgba("#9affff"))
    return im


def icon_ninja(f):
    im, d = canvas("#ffd08a", "#e0502a")
    d.ellipse([13, 2, 22, 11], fill=rgba("#fff0c0"))
    navy = rgba("#1c1c34")
    d.rounded_rectangle([5, 14, 14, 22], radius=2, fill=navy, outline=OUTLINE)
    d.line([(6, 18), (13, 18)], fill=rgba("#8a2a2a"))
    ellipse(d, [4, 3, 15, 14], navy)
    d.rectangle([6, 7, 13, 9], fill=SKIN, outline=OUTLINE)
    d.point((8, 8), fill=BLACK)
    d.point((11, 8), fill=BLACK)
    d.line([(8, 7), (9, 6)] if f % 2 else [(8, 7), (9, 7)], fill=OUTLINE)
    d.line([(5, 5), (14, 5)], fill=RED)
    tails = [[(4, 5), (1, 4), (0, 6)], [(4, 5), (1, 6), (0, 4)]][f % 2]
    d.line(tails[:2], fill=RED, width=1)
    d.line([tails[0], tails[2]], fill=RED, width=1)
    d.line([(14, 16), (16, 15)], fill=navy, width=2)
    sx = [17, 19, 21, 23][f]
    sy = [15, 12, 9, 6][f]
    star = [["..o..", ".ooo.", "oowoo", ".ooo.", "..o.."], ["o...o", ".ooo.", ".owo.", ".ooo.", "o...o"]][f % 2]
    sprite(d, sx - 2, sy - 2, star, {"o": rgba("#8a96a8"), "w": OUTLINE})
    return im


def icon_pirate(f):
    im, d = canvas("#a8e0ff", "#2a7fd4")
    for x in range(0, 24, 4):
        d.arc([x, 20, x + 4, 24], 180, 360, fill=WHITE)
    words = ["AHOY!", "AHOY!", "ARRR!", "ARRR!"]
    bust(d, 6, 11, w=12, h=11, hair=None, shirt="#f0f0f0", eyes="open",
         mouth="open" if f >= 2 else "smile", look=0)
    d.line([(6, 21), (17, 21)], fill=RED)
    d.chord([6, 11, 17, 21], 180, 360, fill=RED, outline=OUTLINE)
    for px in (8, 11, 14):
        d.point((px, 13), fill=WHITE)
    d.line([(17, 15), (20, 18)], fill=RED)
    d.line([(17, 16), (19, 19)], fill=RED)
    d.rectangle([13, 16, 15, 18], fill=BLACK)
    d.line([(6, 16), (13, 17)], fill=BLACK)
    d.ellipse([5, 18, 7, 20], outline=YELLOW)
    if f >= 2:
        d.point((11, 19), fill=YELLOW)
    d.line([(9, 15), (10, 14 if f % 2 else 15)], fill=OUTLINE)
    cbubble(d, 0, words[f], tail_x=9, k=-1)
    return im


def icon_robot_dj(f):
    im, d = canvas(["#3a1a6a", "#1a2a6a", "#5a1a5a", "#1a3a5a"][f], "#08061a")
    beams = [rgba("#ff4aa0"), rgba("#4ad0ff"), rgba("#ffe04a"), rgba("#7aff6a")]
    for i in range(2):
        c = beams[(f + i * 2) % 4]
        x = [2, 21][i]
        d.line([(x, 0), (x + (4 if i == 0 else -4) * ((f % 2) * 2 - 1), 12)], fill=c)
    metal = rgba("#9fb4c8")
    d.line([(12, 0), (12, 2)], fill=OUTLINE)
    d.point((12, 0), fill=beams[f])
    d.rectangle([7, 2, 16, 10], fill=metal, outline=OUTLINE)
    d.rectangle([8, 5, 15, 7], fill=BLACK)
    for i in range(4):
        h = [1, 2, 3, 2, 1, 3][(i + f) % 6]
        d.line([(9 + i * 2, 7), (9 + i * 2, 7 - h + 1)], fill=rgba("#40e0ff"))
    d.arc([5, 0, 18, 10], 180, 360, fill=OUTLINE)
    d.rectangle([4, 4, 6, 8], fill=RED, outline=OUTLINE)
    d.rectangle([17, 4, 19, 8], fill=RED, outline=OUTLINE)
    d.rectangle([9, 11, 14, 14], fill=metal, outline=OUTLINE)
    arm_x = [5, 4, 6, 4][f]
    d.line([(9, 12), (arm_x, 15)], fill=OUTLINE, width=2)
    d.line([(14, 12), (18, 15)], fill=OUTLINE, width=2)
    d.rectangle([0, 15, 23, 23], fill=rgba("#3a3a46"), outline=OUTLINE)
    for rx in (1, 13):
        d.ellipse([rx, 16, rx + 9, 21], fill=BLACK, outline=rgba("#555566"))
        d.ellipse([rx + 3, 17, rx + 6, 20], fill=RED if rx == 1 else YELLOW)
        a = (f * math.pi / 2) + (0 if rx == 1 else 1)
        d.point((rx + 4.5 + 3.5 * math.cos(a), 18.5 + 2 * math.sin(a)), fill=WHITE)
    note = [(20, 4), (21, 2), (20, 1), (21, 3)][f]
    d.point(note, fill=WHITE)
    d.line([(note[0] + 1, note[1]), (note[0] + 1, note[1] - 3)], fill=WHITE)
    d.point((2, [10, 8, 6, 9][f]), fill=WHITE)
    d.line([(3, [10, 8, 6, 9][f]), (3, [7, 5, 3, 6][f])], fill=WHITE)
    return im


def icon_skater(f):
    im, d = canvas("#8ad0ff", "#e0f4ff")
    d.rectangle([0, 21, 23, 23], fill=rgba("#9a9aa6"))
    for x in range(0, 24, 6):
        d.line([((x - f * 3) % 24, 22), ((x - f * 3) % 24 + 2, 22)], fill=WHITE)
    dy = [0, 0, -4, -1][f]
    tilt = [0, 0, -1, 0][f]
    sk = BOY[:]
    sk[1], sk[2], sk[3] = "..oHHHHo..", ".oHHHHHHoo", "oHHHHHHHHH"
    chibi(d, 7, 5 + dy, sk, hair="#ff3a3a", top="#ffd23a", pants="#2a4ab0")
    by = 19 + dy
    d.line([(5, by + tilt), (16, by - tilt)], fill=rgba("#6a3a1a"), width=1)
    d.line([(5, by + 1 + tilt), (16, by + 1 - tilt)], fill=OUTLINE)
    d.point((4, by - 1 + tilt), fill=OUTLINE)
    d.point((17, by - 1 - tilt), fill=OUTLINE)
    d.rectangle([7, by + 2, 8, by + 2], fill=WHITE)
    d.rectangle([13, by + 2, 14, by + 2], fill=WHITE)
    if f < 2:
        for yy in (8, 12, 16):
            d.line([(0, yy + f), (3, yy + f)], fill=WHITE)
    return im


def icon_wizard(f):
    im, d = canvas("#1a1050", "#5a2a9a")
    twinkles(d, [(2, 3), (20, 2), (3, 14), (21, 20)], f, rgba("#c0a0ff"))
    robe = rgba("#3a4ad0")
    d.polygon([(5, 23), (8, 14), (16, 14), (19, 23)], fill=robe, outline=OUTLINE)
    ellipse(d, [7, 8, 16, 16], SKIN)
    d.polygon([(7, 13), (16, 13), (14, 20), (12, 22), (10, 20)], fill=WHITE, outline=OUTLINE)
    d.point((9, 11), fill=BLACK)
    d.point((14, 11), fill=BLACK)
    d.line([(11, 14), (12, 14)], fill=MOUTH)
    d.polygon([(4, 9), (19, 9), (14, 2), (12, 0), (10, 3)], fill=robe, outline=OUTLINE)
    d.line([(4, 9), (19, 9)], fill=OUTLINE)
    d.point((10, 6), fill=YELLOW)
    d.point((14, 5), fill=YELLOW)
    d.point((12, 3), fill=YELLOW)
    d.line([(18, 18), (21, 11)], fill=rgba("#8a5a2a"), width=1)
    d.rectangle([17, 17, 18, 18], fill=SKIN, outline=OUTLINE)
    tip = (21, 10)
    cols = [rgba("#ffe23a"), rgba("#ff7ad0"), rgba("#7affff"), WHITE]
    sprite(d, tip[0] - 2, tip[1] - 2, SPARK if f % 2 == 0 else SPARK_S, {"W": cols[f], "w": cols[(f + 1) % 4]})
    for i, (sx, sy) in enumerate([(18, 5), (22, 6), (16, 8), (20, 3)]):
        if (i + f) % 2 == 0:
            d.point((sx, sy), fill=cols[(i + f) % 4])
    return im


def icon_alien_tourist(f):
    im, d = canvas("#9ae8ff", "#ffe08a")
    green = rgba("#7ee35a")
    d.line([(5, 9), (3, 6)], fill=OUTLINE)
    d.line([(12, 9), (14, 6)], fill=OUTLINE)
    d.rectangle([2, 5, 3, 6], fill=rgba("#ff4a4a"))
    d.rectangle([14, 5, 15, 6], fill=rgba("#ff4a4a"))
    d.rounded_rectangle([3, 18, 14, 25], radius=2, fill=rgba("#ff8a1a"), outline=OUTLINE)
    for p in ((5, 20), (9, 22), (12, 20)):
        d.point(p, fill=rgba("#ff4ab0"))
        d.point((p[0] + 1, p[1]), fill=YELLOW)
    ellipse(d, [2, 8, 15, 19], green)
    d.ellipse([4, 11, 7, 15], fill=BLACK)
    d.ellipse([10, 11, 13, 15], fill=BLACK)
    d.point((5, 12), fill=WHITE)
    d.point((11, 12), fill=WHITE)
    d.line([(7, 17), (10, 17)], fill=OUTLINE)
    d.rectangle([14, 15, 21, 20], fill=rgba("#4a4a5a"), outline=OUTLINE)
    d.ellipse([16, 16, 19, 19], fill=rgba("#40a0ff"), outline=OUTLINE)
    d.rectangle([19, 14, 20, 14], fill=OUTLINE)
    if f == 2:
        sprite(d, 13, 9, [
            "...w...",
            ".w.w.w.",
            "..www..",
            "wwwWwww",
            "..www..",
            ".w.w.w.",
            "...w...",
        ], pal(W="#ffffff", w="#fff07a"))
    else:
        word = {0: "HI!", 1: "EARTH", 3: "COOL!"}[f]
        x = 23 - (text_w(word) + 4)
        bubble(d, x, 0, word, (x + 3, -1))
    return im


def icon_zombie(f):
    im, d = canvas("#3a2a5a", "#5a8a5a")
    twinkles(d, [(1, 3), (2, 10), (21, 12)], f)
    green = rgba("#9ad07a")
    bob = f % 2
    bust(d, 3, 11 + bob, w=12, h=11, skin=green, hair="#2a3a2a", shirt="#4a6ab0", eyes="open", mouth="smile")
    d.rectangle([5, 16 + bob, 7, 18 + bob], fill=WHITE, outline=OUTLINE)
    d.point((6, 17 + bob), fill=BLACK)
    for sx in (11, 13):
        d.line([(sx, 14 + bob), (sx + 1, 15 + bob)], fill=OUTLINE)
    d.line([(10, 15 + bob), (14, 15 + bob)], fill=OUTLINE)
    d.line([(8, 20 + bob), (9, 21 + bob)], fill=WHITE)
    ay = 21 + bob
    d.rectangle([14, ay - 1, 20, ay + 1], fill=rgba("#4a6ab0"), outline=OUTLINE)
    d.rectangle([20, ay - 1 - bob, 22, ay + 1 - bob], fill=green, outline=OUTLINE)
    word = ["HUG?", "HUG?", "PLZ?", "PLZ?"][f]
    bubble(d, 5, 0, word, (11, 1))
    return im


def icon_sparkle_heart(f):
    im, d = canvas("#ff7ad8", "#9a1aa0")
    k = [0, 1, 0, 0][f]
    rows = [
        "..ooo...ooo..",
        ".oRRRo.oRRRo.",
        "oRwwRRoRRRRRo",
        "oRwRRRRRRRRRo",
        "oRRRRRRRRRRRo",
        "oRRRRRRRRRRRo",
        ".oRRRRRRRRRo.",
        "..oRRRRRRRo..",
        "...oRRRRRo...",
        "....oRRRo....",
        ".....oRo.....",
        "......o......",
    ]
    rng = random.Random(f)
    sprite(d, 5, 6 - k, rows, pal(R="#ff2a7a"))
    for _ in range(9):
        r = rng.randrange(1, 9)
        row = rows[r]
        cs = [i for i, ch in enumerate(row) if ch == "R"]
        c = rng.choice(cs)
        d.point((5 + c, 6 - k + r), fill=rng.choice([rgba("#ffb0d8"), WHITE, rgba("#ff7ab8")]))
    spots = [(3, 3), (20, 4), (20, 19), (3, 18)]
    for i, (sx, sy) in enumerate(spots):
        if (i + f) % 4 == 0:
            sprite(d, sx - 2, sy - 2, SPARK, pal(W="#ffffff", w="#ffe0f8"))
        elif (i + f) % 4 == 2:
            sprite(d, sx - 1, sy - 1, SPARK_S, pal(W="#ffffff", w="#ffb0e0"))
    return im


def icon_butterfly(f):
    im, d = canvas("#c8f4ff", "#a8e890")
    for fx, c in ((3, rgba("#ff5ab0")), (19, rgba("#ffe23a"))):
        d.ellipse([fx - 1, 19, fx + 1, 21], fill=c)
        d.point((fx, 20), fill=rgba("#ff8a1a"))
        d.line([(fx, 22), (fx, 23)], fill=rgba("#2a8a2a"))
    bob = [0, -1, -1, 0][f]
    span = [9, 6, 3, 6][f]
    up, lo = rgba("#b05aff"), rgba("#ff7ac8")
    cx, cy = 12, 10 + bob
    d.ellipse([cx - span - 1, cy - 7, cx, cy + 1], fill=up, outline=OUTLINE)
    d.ellipse([cx + 1, cy - 7, cx + span + 2, cy + 1], fill=up, outline=OUTLINE)
    d.ellipse([cx - span + 1, cy, cx, cy + 7], fill=lo, outline=OUTLINE)
    d.ellipse([cx + 1, cy, cx + span, cy + 7], fill=lo, outline=OUTLINE)
    if span > 6:
        for px, py in ((cx - 5, cy - 4), (cx + 6, cy - 4)):
            d.rectangle([px, py, px + 1, py + 1], fill=YELLOW)
        d.point((cx - 3, cy + 3), fill=WHITE)
        d.point((cx + 4, cy + 3), fill=WHITE)
    d.rectangle([cx, cy - 4, cx + 1, cy + 5], fill=rgba("#3a2a4a"))
    d.line([(cx, cy - 4), (cx - 2, cy - 8)], fill=OUTLINE)
    d.line([(cx + 1, cy - 4), (cx + 3, cy - 8)], fill=OUTLINE)
    return im


def icon_glitter_star(f):
    im, d = canvas("#ffd0f0", "#b050e0")
    rot = [0, 0.08, 0, -0.08][f]
    d.polygon(star_pts(12, 13, 10, 5, rot=rot), fill=rgba("#ff5ac8"), outline=OUTLINE)
    rng = random.Random(f * 7)
    for _ in range(7):
        x, y = rng.randrange(8, 17), rng.randrange(9, 19)
        if im.getpixel((x, y)) == rgba("#ff5ac8"):
            d.point((x, y), fill=rng.choice([WHITE, rgba("#ffd0f0"), rgba("#ffe23a")]))
    d.point((10, 12), fill=BLACK)
    d.point((14, 12), fill=BLACK)
    d.point((10, 11), fill=BLACK)
    d.point((14, 11), fill=BLACK)
    d.line([(11, 15), (13, 15)], fill=MOUTH)
    d.point((9, 14), fill=rgba("#ff9ad8"))
    d.point((15, 14), fill=rgba("#ff9ad8"))
    for i, (sx, sy) in enumerate([(3, 3), (21, 5), (4, 20), (20, 20)]):
        if (i + f) % 2 == 0:
            sprite(d, sx - 1, sy - 1, SPARK_S, pal(W="#ffffff", w="#fff07a"))
    return im


def icon_kitty_bow(f):
    im, d = canvas("#fff0f8", "#ffb0d8")
    fur, stripe = rgba("#b8b0c8"), rgba("#7a7090")
    d.polygon([(4, 10), (5, 3), (10, 7)], fill=fur, outline=OUTLINE)
    d.polygon([(19, 10), (18, 3), (13, 7)], fill=fur, outline=OUTLINE)
    d.point((6, 6), fill=PINK)
    d.point((17, 6), fill=PINK)
    ellipse(d, [3, 6, 20, 21], fur)
    for sx in (10, 12, 14):
        d.line([(sx - 1, 7), (sx - 1, 9)], fill=stripe)
    if f == 3:
        d.line([(6, 13), (9, 13)], fill=OUTLINE)
        d.line([(14, 13), (17, 13)], fill=OUTLINE)
    else:
        for ex in (6, 14):
            d.rectangle([ex, 11, ex + 3, 14], fill=rgba("#2a6a3a"), outline=OUTLINE)
            d.rectangle([ex + 1, 12, ex + 1, 12], fill=WHITE)
    d.point((11, 16), fill=PINK)
    d.point((12, 16), fill=PINK)
    d.point((10, 18), fill=OUTLINE)
    d.point((11, 17), fill=OUTLINE)
    d.point((12, 17), fill=OUTLINE)
    d.point((13, 18), fill=OUTLINE)
    d.point((5, 16), fill=PINK)
    d.point((18, 16), fill=PINK)
    for y in (15, 17):
        d.line([(0, y - 1), (4, y)], fill=OUTLINE)
        d.line([(19, y), (23, y - 1)], fill=OUTLINE)
    by = 2 + [0, 0, -1, 0][f]
    sprite(d, 7, by, [
        "oo...oo..",
        "oPPoOoPPo",
        "oPPPOPPPo",
        "oPPoOoPPo",
        "oo...oo..",
    ], pal(P="#ff3a9a", O="#ff9ad0"))
    if f in (1, 2):
        sprite(d, 18 + (f - 1), 0, SPARK_S, pal(W="#ffffff", w="#fff07a"))
    return im


def icon_pony(f):
    im, d = canvas("#c8eaff", "#ffd0f0")
    white = rgba("#fdfaff")
    d.polygon([(6, 23), (8, 12), (14, 11), (16, 23)], fill=white, outline=OUTLINE)
    ellipse(d, [7, 5, 17, 14], white)
    d.rounded_rectangle([13, 8, 21, 15], radius=3, fill=white, outline=OUTLINE)
    d.rectangle([12, 9, 14, 13], fill=white)
    d.polygon([(9, 6), (10, 1), (12, 5)], fill=white, outline=OUTLINE)
    d.line([(12, 5), (15, 0)], fill=rgba("#ffd23a"), width=1)
    d.line([(13, 5), (16, 0)], fill=rgba("#e0a020"), width=1)
    d.rectangle([12, 8, 13, 9], fill=BLACK)
    d.point((11, 7), fill=BLACK)
    d.point((19, 11), fill=OUTLINE)
    d.line([(16, 13), (19, 13)], fill=MOUTH)
    d.point((14, 11), fill=PINK)
    rainbow = ["#ff3b3b", "#ff9a1a", "#ffe23a", "#4ad04a", "#3a8aff", "#a04aff"]
    for y in range(3, 24):
        c = rgba(rainbow[(y // 3 + f) % 6])
        x = 7 - (y - 3) // 6 if y < 12 else 6 - (y - 12) // 5
        d.line([(x - 1, y), (x + 1, y)], fill=c)
    for i, (sx, sy) in enumerate([(20, 3), (19, 19), (2, 4)]):
        if (i + f) % 2 == 0:
            sprite(d, sx - 1, sy - 1, SPARK_S, pal(W="#ffffff", w="#ffe0f8"))
    return im


def icon_lip_gloss(f):
    im, d = canvas("#ffe4f2", "#ff8ac8")
    d.rounded_rectangle([8, 1, 15, 9], radius=1, fill=rgba("#d8dce8"), outline=OUTLINE)
    d.line([(9, 2), (9, 8)], fill=WHITE)
    d.rounded_rectangle([7, 9, 16, 22], radius=2, fill=rgba("#ffc0e0"), outline=OUTLINE)
    d.rectangle([8, 13, 15, 21], fill=rgba("#ff3a9a"))
    d.line([(8, 13), (15, 13)], fill=rgba("#ff8ac8"))
    sprite(d, 10, 16, HEART_S[:4], {"R": WHITE})
    gy = [11, 14, 17, 20][f]
    d.line([(9, gy), (9, gy + 1)], fill=WHITE)
    if f >= 2:
        sprite(d, 17, 3, [
            ".rr.rr.",
            "rRRrRRr",
            "rrrrrrr",
            ".rrrrr.",
        ], pal(R="#ff6a8a", r="#e8243c"))
    for i, (sx, sy) in enumerate([(3, 4), (20, 16), (3, 18)]):
        if (i + f) % 2 == 0:
            sprite(d, sx - 1, sy - 1, SPARK_S, pal(W="#ffffff", w="#fff07a"))
    return im


def icon_flower(f):
    im, d = canvas("#8ad4ff", "#e0f8ff")
    d.rectangle([0, 20, 23, 23], fill=rgba("#5ac04a"))
    for x in range(0, 24, 3):
        d.line([(x, 20), (x + 1, 18 + (x + f) % 2)], fill=rgba("#3a9a3a"))
    sway = [-1, 0, 1, 0][f]
    cx, cy = 12 + sway, 9
    d.line([(12, 22), (12, 16), (cx, 12)], fill=rgba("#2a8a2a"), width=2)
    d.ellipse([13, 15, 17, 18], fill=rgba("#4ac04a"), outline=OUTLINE)
    for i in range(8):
        a = i * math.pi / 4 + f * 0.1
        px, py = cx + 5 * math.cos(a), cy + 5 * math.sin(a)
        d.ellipse([px - 2, py - 2, px + 2, py + 2], fill=WHITE, outline=OUTLINE)
    ellipse(d, [cx - 3, cy - 3, cx + 3, cy + 3], YELLOW, outline=YELLOW_D)
    d.point((cx - 1, cy - 1), fill=BLACK)
    d.point((cx + 1, cy - 1), fill=BLACK)
    d.line([(cx - 1, cy + 1), (cx + 1, cy + 1)], fill=MOUTH)
    return im


def icon_where_am_i(f):
    im, d = canvas("#ffe8a0", "#f0b060")
    d.rectangle([18, 12, 19, 23], fill=rgba("#8a5a2a"), outline=OUTLINE)
    d.polygon([(15, 12), (23, 12), (23, 15), (15, 15), (14, 13)], fill=rgba("#c88a4a"), outline=OUTLINE)
    d.polygon([(15, 16), (22, 16), (23, 17), (22, 18), (15, 18)], fill=rgba("#c88a4a"), outline=OUTLINE)
    look = [-1, 1, -1, 1][f]
    bust(d, 3, 12, w=11, h=10, hair="#3a2a1a", shirt="#4a8aff", look=look, eyes="open",
         mouth=["flat", "o", "flat", "o"][f])
    d.point((13 if look > 0 else 3, 15), fill=rgba("#6ad0ff"))
    d.point((13 if look > 0 else 3, 16), fill=rgba("#6ad0ff"))
    word = ["WHERE", "WHERE", "AM I?", "AM I?"][f]
    bubble(d, 0, 0, word, (6, 1))
    return im


def icon_brb(f):
    im, d = canvas("#d8e8ff", "#90b0e0")
    d.rectangle([0, 21, 23, 23], fill=rgba("#a07a5a"))
    d.rectangle([0, 10, 12, 18], fill=rgba("#e8e0c8"), outline=OUTLINE)
    on = f < 3 or f % 2 == 1
    d.rectangle([1, 11, 11, 17], fill=rgba("#2a4ac0"))
    if f >= 3 and on:
        text(d, 1, 12, "BRB", WHITE)
    elif f < 3:
        for yy in (13, 15):
            d.line([(3, yy), (8, yy)], fill=rgba("#8ab0ff"))
    d.rectangle([4, 19, 8, 20], fill=rgba("#c8c0a8"), outline=OUTLINE)
    d.line([(6, 18), (6, 19)], fill=OUTLINE)
    gx = [13, 16, 21][f] if f < 3 else None
    if gx is not None:
        g = BOY[:]
        if f > 0:
            g[12], g[13] = [("..oPo.oo..", ".bb...bb.."), ("..oo.Po...", "..bb.bb...")][f - 1]
        chibi(d, gx, 9, g, hair="#3a2a1a", top="#ff8a1a", pants="#2a3a6a")
    if f == 0:
        bubble(d, 7, 0, "BRB!", (16, 1))
    return im


def icon_lol(f):
    im, d = canvas("#a8e0ff", "#3a8ae0")
    t = [0, 1, 0, -1][f]
    ellipse(d, [4 + t, 8, 19 + t, 23], YELLOW)
    cx = 12 + t
    for ex in (cx - 4, cx + 2):
        d.point((ex, 14), fill=BLACK)
        d.point((ex + 1, 13), fill=BLACK)
        d.point((ex + 2, 14), fill=BLACK)
    d.chord([cx - 4, 14, cx + 4, 21], 0, 180, fill=MOUTH, outline=OUTLINE)
    d.line([(cx - 3, 18), (cx + 3, 18)], fill=MOUTH)
    d.rectangle([cx - 1, 19, cx + 1, 20], fill=PINK)
    d.line([(cx - 3, 18), (cx + 3, 18)], fill=OUTLINE)
    d.line([(cx - 3, 17), (cx + 3, 17)], fill=WHITE)
    tears = [((3, 13), (21, 13)), ((2, 11), (22, 11)), ((1, 13), (22, 14)), ((2, 11), (21, 12))][f]
    for tx, ty in tears:
        d.rectangle([tx, ty, tx, ty + 1], fill=rgba("#40c0ff"))
    word = ["LOL", "LOL!", "HAHA", "LOL"][f]
    x = [1, 6, 4, 9][f]
    bubble(d, x, 0, word, None, ink=[RED, rgba("#2a4ac0"), rgba("#20a040"), rgba("#c020c0")][f])
    return im


def icon_omg(f):
    im, d = canvas(["#ff6a6a", "#ffd23a", "#ff6a6a"][f], "#ffffff")
    bust(d, 6, 11, w=12, h=11, hair="#e0b030", shirt="#a04ae0", eyes="wide", mouth="big_o")
    d.rectangle([4, 16, 6, 19], fill=SKIN, outline=OUTLINE)
    d.rectangle([17, 16, 19, 19], fill=SKIN, outline=OUTLINE)
    cbubble(d, 0, ["OMG", "OMG!", "OMG!!"][f], tail_x=13, k=-1, ink=[BLACK, RED, BLACK][f])
    return im


def icon_sup(f):
    im, d = canvas("#c0c8d8", "#6a7490")
    nod = [0, 1, 0, 0][f]
    bust(d, 4, 11 + nod, w=12, h=11, hair="#ff3a3a", shirt="#2a2a3a", eyes="lidded",
         mouth="smirk")
    d.chord([4, 11 + nod, 15, 21 + nod], 180, 360, fill=rgba("#ff3a3a"), outline=OUTLINE)
    d.rectangle([0, 15 + nod, 4, 16 + nod], fill=rgba("#c02020"), outline=OUTLINE)
    d.line([(9, 12 + nod), (9, 14 + nod)], fill=WHITE)
    d.line([(4, 21), (6, 23)], fill=rgba("#c0c0c0"))
    d.rectangle([13, 20, 13, 21], fill=YELLOW)
    bubble(d, 4, 0, "SUP?", (10, -1))
    return im


def icon_zzz(f):
    im, d = canvas("#141a48", "#3a2a7a")
    d.ellipse([18, 1, 22, 5], fill=rgba("#fff3b0"))
    d.ellipse([20, 0, 24, 4], fill=rgba("#141a48"))
    d.rectangle([0, 14, 23, 20], fill=rgba("#7a4a2a"), outline=OUTLINE)
    d.rectangle([1, 12, 8, 16], fill=WHITE, outline=OUTLINE)
    d.rounded_rectangle([7, 13, 22, 19], radius=2, fill=rgba("#3a7aff"), outline=OUTLINE)
    for x in range(9, 22, 3):
        d.point((x, 15), fill=rgba("#9ac0ff"))
        d.point((x + 1, 17), fill=YELLOW)
    d.line([(0, 21), (0, 23)], fill=OUTLINE)
    d.line([(23, 21), (23, 23)], fill=OUTLINE)
    ellipse(d, [2, 7, 10, 15], SKIN)
    d.polygon([(2, 10), (10, 9), (6, 4), (0, 3)], fill=RED, outline=OUTLINE)
    d.ellipse([-1, 2, 1, 4], fill=WHITE)
    d.line([(4, 12), (5, 12)], fill=BLACK)
    d.line([(7, 12), (8, 12)], fill=BLACK)
    if f % 2:
        d.rectangle([6, 13, 6, 14], fill=MOUTH)
    else:
        d.point((6, 14), fill=MOUTH)
    zs = [(11, 9), (14, 5), (18, 1)]
    for i, (zx, zy) in enumerate(zs):
        if i <= f % 4 and i < 3:
            text(d, zx, zy - (f % 2), "Z", [WHITE, rgba("#c0d0ff"), rgba("#8ab0ff")][i])
    return im


def icon_hi(f):
    im, d = canvas("#c8ffc0", "#4ac04a")
    bust(d, 3, 12, w=12, h=11, hair="#f0c040", shirt="#ff4a4a", eyes="happy", mouth="open")
    hand = [(19, 13), (21, 11), (19, 13), (21, 11)][f]
    d.line([(15, 22), (hand[0], hand[1] + 2)], fill=rgba("#ff4a4a"), width=2)
    d.rectangle([hand[0] - 1, hand[1] - 1, hand[0] + 1, hand[1] + 1], fill=SKIN, outline=OUTLINE)
    d.line([(hand[0] + 2, hand[1] - 2), (hand[0] + 3, hand[1] - 3)], fill=OUTLINE)
    word = ["HI!", "HI!!", "HI!!!", "HI!!!"][f]
    bubble(d, 0, 0, word, (6, 1))
    return im


def icon_pick_me(f):
    im, d = canvas("#2a6a3a", "#1a4a2a")
    d.rectangle([0, 0, 23, 23], outline=rgba("#a07040"))
    jump = [0, -2, 0, -2][f]
    g = BOY[:]
    g[10] = "oSoTTTToo."
    chibi(d, 4, 9 + jump, g, hair="#a0401a", top="#ffd23a", pants="#3a3ad0")
    d.line([(13, 18 + jump), (14, 10 + jump)], fill=rgba("#ffd23a"), width=2)
    d.rectangle([13, 8 + jump, 15, 10 + jump], fill=SKIN, outline=OUTLINE)
    word = ["PICK", "PICK", "ME!", "ME!!"][f]
    bubble(d, 1 if f < 2 else 3, 0, word, (6, 1))
    d.line([(14, 9 + jump), (16, 7 + jump)] if f % 2 else [(16, 9 + jump), (17, 8 + jump)], fill=WHITE)
    return im


def icon_penguin(f):
    im, d = canvas("#d8f4ff", "#9ad0f0")
    d.rectangle([0, 20, 23, 23], fill=WHITE)
    d.line([(0, 20), (23, 20)], fill=rgba("#b0d8f0"))
    for i, (sx, sy) in enumerate([(3, 2), (19, 5), (8, 1), (21, 12), (2, 13)]):
        d.point((sx, (sy + f * 2 + i) % 19), fill=WHITE)
    t = [0, 1, 0, -1][f]
    navy = rgba("#1a2030")
    feet = [(9, 21), (14, 21)]
    for i, (fx, fy) in enumerate(feet):
        lift = 1 if (f == 1 and i == 0) or (f == 3 and i == 1) else 0
        d.rectangle([fx - 1, fy - lift, fx + 1, fy + 1 - lift], fill=rgba("#ff9a1a"), outline=OUTLINE)
    ellipse(d, [5 + t, 4, 18 + t, 21], navy)
    d.ellipse([7 + t, 8, 16 + t, 20], fill=WHITE)
    fl = [0, 1, 0, 1][f]
    d.polygon([(5 + t, 11), (2 + t, 16 - fl * 2), (6 + t, 15)], fill=navy, outline=OUTLINE)
    d.polygon([(18 + t, 11), (21 + t, 16 - (1 - fl) * 2), (17 + t, 15)], fill=navy, outline=OUTLINE)
    d.rectangle([9 + t, 8, 10 + t, 9], fill=BLACK)
    d.rectangle([13 + t, 8, 14 + t, 9], fill=BLACK)
    d.point((9 + t, 8), fill=WHITE)
    d.point((13 + t, 8), fill=WHITE)
    d.polygon([(10 + t, 11), (13 + t, 11), (11 + t, 13)], fill=rgba("#ff9a1a"), outline=OUTLINE)
    d.point((8 + t, 12), fill=PINK)
    d.point((15 + t, 12), fill=PINK)
    return im


def icon_hamster(f):
    im, d = canvas("#fff0c8", "#f0c070")
    d.line([(6, 22), (11, 12)], fill=rgba("#8a8a9a"), width=2)
    d.line([(17, 22), (12, 12)], fill=rgba("#8a8a9a"), width=2)
    d.ellipse([2, 1, 21, 20], outline=rgba("#5a6aa0"), width=2)
    for i in range(6):
        a = f * math.pi / 12 + i * math.pi / 3
        d.line([(11.5, 10.5), (11.5 + 8.5 * math.cos(a), 10.5 + 8.5 * math.sin(a))], fill=rgba("#a0b0e0"))
    d.ellipse([10, 9, 13, 12], fill=rgba("#5a6aa0"))
    fur, cream = rgba("#e8902a"), rgba("#fff0d8")
    lg = f % 2
    for lx in ((8, 14), (9, 13))[lg]:
        d.line([(lx, 17), (lx + (1 if lg else -1), 19)], fill=OUTLINE)
    ellipse(d, [6, 11, 16, 18], fur)
    d.ellipse([12, 13, 17, 18], fill=cream, outline=OUTLINE)
    d.ellipse([12, 10, 14, 12], fill=PINK, outline=OUTLINE)
    d.point((15, 14), fill=BLACK)
    d.point((17, 15), fill=PINK)
    d.point((5, 14), fill=fur)
    for i in range(2):
        d.point((2 + ((f + i) % 2), 14 + i * 2), fill=OUTLINE)
    return im


def icon_bee(f):
    im, d = canvas("#bfe8ff", "#fff4b0")
    for (fx, c) in ((5, rgba("#ff5ab0")), (18, rgba("#ff8a1a"))):
        d.line([(fx, 19), (fx, 23)], fill=rgba("#2a8a2a"))
        for a in range(5):
            px, py = fx + 2 * math.cos(a * 1.26), 18 + 2 * math.sin(a * 1.26)
            d.point((px, py), fill=c)
        d.point((fx, 18), fill=YELLOW)
    ox, oy = [(0, 0), (1, -1), (2, 0), (1, 1)][f]
    x, y = 6 + ox, 6 + oy
    wing = rgba("#e8f8ff")
    if f % 2 == 0:
        d.ellipse([x + 3, y - 5, x + 7, y + 1], fill=wing, outline=OUTLINE)
        d.ellipse([x + 6, y - 4, x + 10, y + 1], fill=wing, outline=OUTLINE)
    else:
        d.ellipse([x + 2, y - 2, x + 7, y + 2], fill=wing, outline=OUTLINE)
        d.ellipse([x + 6, y - 2, x + 11, y + 2], fill=wing, outline=OUTLINE)
    d.ellipse([x, y, x + 11, y + 8], fill=YELLOW, outline=OUTLINE)
    for sx in (x + 3, x + 6):
        d.line([(sx, y + 1), (sx, y + 7)], fill=OUTLINE, width=2)
    d.polygon([(x, y + 4), (x - 2, y + 4), (x, y + 5)], fill=OUTLINE)
    d.point((x + 9, y + 3), fill=BLACK)
    d.point((x + 9, y + 6), fill=MOUTH)
    d.line([(x + 9, y), (x + 11, y - 3)], fill=OUTLINE)
    if f in (1, 2):
        text(d, 12, 15, "BZZ", OUTLINE)
    return im


def icon_turtle(f):
    im, d = canvas("#bff0ff", "#9ae07a")
    d.rectangle([0, 20, 23, 23], fill=rgba("#5ac04a"))
    skin = rgba("#8ad05a")
    leg = f % 2
    for lx, ph in ((5, 0), (9, 1), (14, 0), (17, 1)):
        d.rectangle([lx, 17 - (1 if leg == ph else 0), lx + 2, 20 - (1 if leg == ph else 0)], fill=skin, outline=OUTLINE)
    hx = [17, 18, 18, 17][f]
    ellipse(d, [hx, 10, hx + 6, 16], skin)
    d.point((hx + 4, 12), fill=BLACK if f != 2 else skin)
    if f == 2:
        d.line([(hx + 3, 12), (hx + 5, 12)], fill=BLACK)
    d.line([(hx + 3, 14), (hx + 5, 14)], fill=MOUTH)
    d.chord([2, 7, 20, 26], 180, 360, fill=rgba("#2a8a3a"), outline=OUTLINE)
    d.line([(2, 16), (20, 16)], fill=OUTLINE)
    d.rectangle([2, 16, 20, 17], fill=rgba("#e0c060"), outline=OUTLINE)
    for (px, py) in ((7, 10), (11, 9), (15, 10), (9, 13), (13, 13)):
        d.rectangle([px - 1, py - 1, px + 1, py + 1], fill=rgba("#5ac04a"), outline=rgba("#1a5a2a"))
    d.polygon([(2, 15), (0, 17), (2, 17)], fill=skin, outline=OUTLINE)
    return im


def icon_ufo(f):
    im, d = canvas("#0c0c3a", "#2a1a5a")
    twinkles(d, [(2, 2), (21, 3), (4, 10), (19, 11)], f)
    d.rectangle([0, 21, 23, 23], fill=rgba("#2a6a2a"))
    if f >= 1:
        for y in range(8, 22):
            half = 2 + (y - 8) * 7 // 13
            c = rgba("#d8ff70") if (y + f) % 3 else rgba("#a8f050")
            d.line([(12 - half, y), (11 + half, y)], fill=c)
    cy = [17, 17, 14, 11, 8, 30][f]
    if cy < 24:
        d.rectangle([9, cy, 16, cy + 3], fill=WHITE, outline=OUTLINE)
        d.point((11, cy + 1), fill=BLACK)
        d.point((14, cy + 2), fill=BLACK)
        d.rectangle([5, cy - 1, 9, cy + 2], fill=WHITE, outline=OUTLINE)
        d.point((6, cy), fill=BLACK)
        d.line([(5, cy + 2), (7, cy + 2)], fill=PINK)
        d.point((5, cy - 2), fill=OUTLINE)
        dl = 1 if f >= 2 else 0
        for lx in (10, 15):
            d.line([(lx, cy + 4), (lx + dl, cy + 5)], fill=OUTLINE)
    d.ellipse([8, 1, 15, 7], fill=rgba("#6ae0ff"), outline=OUTLINE)
    d.point((10, 3), fill=WHITE)
    d.ellipse([2, 5, 21, 10], fill=rgba("#9aa6b8"), outline=OUTLINE)
    for i, lx in enumerate((5, 9, 13, 17)):
        d.point((lx, 8), fill=[RED, YELLOW, rgba("#40ff60"), rgba("#40a0ff")][(i + f) % 4])
    if f == 0:
        text(d, 4, 11, "MOO?", WHITE)
    return im


def icon_disco(f):
    im, d = canvas("#2a0a40", "#0a0418")
    cols = ["#ff3b8a", "#3bd0ff", "#ffe23a", "#7aff5a", "#c05aff"]
    for i in range(6):
        a = i * math.pi / 3 + f * math.pi / 12
        c = rgba(cols[(i + f) % 5])
        d.line([(12, 9), (12 + 16 * math.cos(a), 9 + 16 * math.sin(a))], fill=c)
    for i in range(6):
        c = rgba(cols[(i + f) % 5])
        d.rectangle([i * 4, 19, i * 4 + 3, 23], fill=c, outline=OUTLINE)
    d.line([(12, 0), (12, 3)], fill=rgba("#c0c0c0"))
    d.ellipse([6, 3, 17, 14], fill=rgba("#c0c8d8"), outline=OUTLINE)
    for y in range(4, 14, 2):
        for x in range(7, 17, 2):
            if im.getpixel((x, y)) != OUTLINE:
                v = (x + y + f * 2) % 6
                c = WHITE if v == 0 else (rgba("#8a96a8") if v in (2, 3) else rgba("#d8e0f0"))
                d.point((x, y), fill=c)
    sprite(d, [7, 13, 15, 9][f] - 1, [5, 6, 10, 11][f] - 1, SPARK_S, pal(W="#ffffff", w="#ffffff"))
    return im


def icon_snowman(f):
    im, d = canvas("#2a3a7a", "#8ab0e0")
    d.ellipse([-4, 19, 28, 30], fill=WHITE)
    for i, (sx, sy) in enumerate([(2, 1), (8, 6), (20, 3), (16, 10), (3, 14), (21, 15)]):
        d.point((sx + (f % 2), (sy + f * 2) % 20), fill=WHITE)
    snow = rgba("#f4f8ff")
    ellipse(d, [5, 12, 18, 22], snow)
    ellipse(d, [7, 5, 16, 13], snow)
    d.rectangle([8, 3, 15, 4], fill=BLACK)
    d.rectangle([9, 0, 14, 3], fill=BLACK)
    d.line([(9, 2), (14, 2)], fill=RED)
    d.point((10, 8), fill=BLACK)
    d.point((13, 8), fill=BLACK)
    d.line([(11, 9), (14, 10)], fill=rgba("#ff8a1a"), width=1)
    for p in ((10, 11), (11, 12), (12, 12), (13, 11)):
        d.point(p, fill=OUTLINE)
    d.rectangle([7, 12, 16, 13], fill=RED)
    tail = [(14, 13), (16, 18 + (f % 2)), (17, 17 + (f % 2))]
    d.line(tail[:2], fill=RED, width=2)
    for b in (15, 18):
        d.point((11, b), fill=OUTLINE)
    arm = [(19, 11), (21, 9), (19, 11), (22, 12)][f]
    d.line([(16, 15), arm], fill=rgba("#7a4a2a"))
    d.line([(7, 15), (2, 13)], fill=rgba("#7a4a2a"))
    return im


def icon_fireworks(f):
    im, d = canvas("#060828", "#1a1050")
    for bx, bw, bh in ((0, 5, 6), (5, 4, 9), (9, 6, 5), (15, 4, 8), (19, 5, 6)):
        d.rectangle([bx, 23 - bh, bx + bw - 1, 23], fill=rgba("#0e0e1e"))
        for wy in range(24 - bh + 1, 23, 2):
            if (bx + wy) % 3:
                d.point((bx + 1, wy), fill=rgba("#ffe080"))

    def burst(cx, cy, r, c, c2):
        for i in range(8):
            a = i * math.pi / 4
            d.point((cx + r * math.cos(a), cy + r * math.sin(a)), fill=c)
            if r > 2:
                d.point((cx + (r - 2) * math.cos(a), cy + (r - 2) * math.sin(a)), fill=c2)
        d.point((cx, cy), fill=WHITE)

    red, gold, green, cyan = rgba("#ff4a6a"), rgba("#ffe23a"), rgba("#6aff5a"), rgba("#6ae0ff")
    if f == 0:
        d.line([(7, 17), (7, 13)], fill=gold)
        d.point((7, 12), fill=WHITE)
    elif f == 1:
        d.line([(7, 11), (7, 7)], fill=gold)
        d.point((7, 6), fill=WHITE)
        d.line([(16, 17), (16, 14)], fill=cyan)
    elif f == 2:
        burst(7, 6, 3, red, gold)
        d.line([(16, 11), (16, 8)], fill=cyan)
    elif f == 3:
        burst(7, 6, 5, red, gold)
        burst(16, 5, 3, green, cyan)
    elif f == 4:
        burst(7, 7, 6, rgba("#a03040"), red)
        burst(16, 5, 5, green, cyan)
    else:
        burst(16, 6, 6, rgba("#2a8a3a"), green)
    return im


def icon_bff(f):
    im, d = canvas("#e0d0ff", "#ff9ad8")
    b1 = [0, 1, 0, 0][f]
    b2 = [0, 0, 0, 1][f]
    chibi(d, 2, 10 - b1, GIRL, hair="#f0c040", top="#a04ae0")
    chibi(d, 12, 10 - b2, GIRL, hair="#5a2a1a", top="#20b0a0", skin=SKIN_TAN)
    d.line([(11, 21), (13, 21)], fill=SKIN)
    word = ["BFFS", "BFFS", "4EVER", "4EVER"][f]
    cbubble(d, 0, word, tail_x=12, k=-1 if f % 2 else 1, ink=rgba("#c0208a"))
    return im


def icon_cupcake(f):
    im, d = canvas("#fff0f8", "#ffc0e0")
    d.polygon([(6, 14), (18, 14), (16, 22), (8, 22)], fill=rgba("#6ac8ff"), outline=OUTLINE)
    for x in (9, 12, 15):
        d.line([(x, 15), (x - (1 if x < 12 else -1 if x > 12 else 0), 21)], fill=rgba("#3a90d0"))
    pink = rgba("#ff8ac8")
    ellipse(d, [4, 10, 19, 16], pink)
    ellipse(d, [6, 7, 17, 13], pink)
    ellipse(d, [9, 5, 14, 10], pink)
    d.line([(7, 13), (16, 13)], fill=rgba("#ffb0d8"))
    cols = [YELLOW, rgba("#40c0ff"), rgba("#60e060"), WHITE, rgba("#c05aff")]
    for i, p in enumerate([(7, 11), (10, 9), (14, 10), (12, 13), (16, 12), (9, 14)]):
        d.point(p, fill=cols[(i + f) % 5])
    d.rectangle([11, 1, 12, 5], fill=rgba("#6ae0ff"), outline=OUTLINE)
    d.ellipse([10 + (f % 2), -2, 12 + (f % 2), 1], fill=rgba("#ffb020"))
    d.point((11 + (f % 2), 0), fill=YELLOW)
    if f % 2:
        sprite(d, 18, 3, SPARK_S, pal(W="#ffffff", w="#fff07a"))
    else:
        sprite(d, 3, 4, SPARK_S, pal(W="#ffffff", w="#fff07a"))
    return im


@dataclass(frozen=True)
class BuddyIcon:
    id: str
    caption: str
    category: str
    fn: Callable[[int], Image.Image]
    frames: list[int]
    popular: bool = False
    ms: int = 220


BUDDY_CATEGORIES = [
    ("popular", "Most Popular"),
    ("character", "Character Buddy Icons"),
    ("girly", "Girly Buddy Icons"),
    ("funny", "Funny Buddy Icons"),
    ("animals", "Animal Buddy Icons"),
    ("scenes", "Cool Stuff & Scenes"),
]


BUDDY_ICONS = [
    BuddyIcon("smiley", "Smiley", "funny", icon_smiley, [0, 0, 1, 2, 0, 3], popular=True),
    BuddyIcon("cool", "Too Cool", "funny", icon_cool, [0, 1, 2, 3, 4, 5], popular=True),
    BuddyIcon("cat", "Kitty Cat", "animals", icon_cat, [0, 0, 2, 0, 3, 0]),
    BuddyIcon("dog", "Puppy", "animals", icon_dog, [0, 1, 0, 1]),
    BuddyIcon("frog", "Froggy", "animals", icon_frog, [0, 0, 0, 2, 0]),
    BuddyIcon("ghost", "Boo!", "character", icon_ghost, [0, 1, 2, 3]),
    BuddyIcon("alien", "Little Alien", "character", icon_alien, [0, 1]),
    BuddyIcon("robot", "Robot", "character", icon_robot, [0, 1, 0, 1]),
    BuddyIcon("pizza", "Pizza Slice", "scenes", icon_pizza, [0, 1, 2, 3]),
    BuddyIcon("coffee", "Coffee Break", "scenes", icon_coffee, [0, 1, 2]),
    BuddyIcon("rocket", "Blast Off", "scenes", icon_rocket, [0, 1, 2, 3]),
    BuddyIcon("heart", "Beating Heart", "girly", icon_heart, [0, 1, 0, 3]),
    BuddyIcon("star", "Twinkle Star", "scenes", icon_star, [0, 1, 2, 3]),
    BuddyIcon("sun", "Sunshine", "scenes", icon_sun, [0, 1, 2, 3]),
    BuddyIcon("moon", "Goodnight Moon", "scenes", icon_moon, [0, 1]),
    BuddyIcon("fish", "Goldfish", "animals", icon_fish, [0, 1, 2, 3]),
    BuddyIcon("duck", "Rubber Ducky", "animals", icon_duck, [0, 1, 2, 3]),
    BuddyIcon("music", "Music Notes", "scenes", icon_music, [0, 1, 2, 3]),
    BuddyIcon("ball", "Soccer Ball", "scenes", icon_ball, [0, 1, 2, 3]),
    BuddyIcon("gamepad", "Game On", "scenes", icon_gamepad, [0, 1, 2, 3]),
    BuddyIcon("storm", "Thunderstorm", "scenes", icon_storm, [0, 0, 1, 2, 0]),
    BuddyIcon("cactus", "Cactus Bloom", "scenes", icon_cactus, [0, 1, 2, 3]),
    BuddyIcon("pumpkin", "Jack-o'-Lantern", "scenes", icon_pumpkin, [0, 1, 2, 3]),
    BuddyIcon("rainbow", "Rainbow", "girly", icon_rainbow, [0, 1, 2, 3, 4, 5]),
    BuddyIcon("icecream", "Ice Cream", "girly", icon_icecream, [0, 1, 2, 3]),
    BuddyIcon("bunny", "Bunny", "animals", icon_bunny, [0, 0, 2, 0, 3]),
    BuddyIcon("taken", "Taken", "girly", icon_taken, [0, 1, 2, 3], popular=True, ms=260),
    BuddyIcon("first-kiss", "First Kiss", "girly", icon_first_kiss, [0, 1, 2, 3], popular=True, ms=420),
    BuddyIcon("shooting-star", "Shooting Star", "scenes", icon_shooting_star, [0, 1, 2, 3, 4, 5], popular=True, ms=140),
    BuddyIcon("blob", "Blob Monster", "character", icon_blob, [0, 1, 2, 1], ms=200),
    BuddyIcon("ninja", "Ninja", "character", icon_ninja, [0, 1, 2, 3], popular=True, ms=160),
    BuddyIcon("pirate", "Pirate", "character", icon_pirate, [0, 1, 2, 3], ms=320),
    BuddyIcon("robot-dj", "Robot DJ", "character", icon_robot_dj, [0, 1, 2, 3], ms=180),
    BuddyIcon("skater", "Skater", "character", icon_skater, [0, 1, 2, 3], ms=200),
    BuddyIcon("wizard", "Wizard", "character", icon_wizard, [0, 1, 2, 3]),
    BuddyIcon("alien-tourist", "Alien Tourist", "character", icon_alien_tourist, [0, 1, 2, 3], ms=420),
    BuddyIcon("zombie", "Cute Zombie", "character", icon_zombie, [0, 1, 2, 3], ms=320),
    BuddyIcon("sparkle-heart", "Sparkle Heart", "girly", icon_sparkle_heart, [0, 1, 2, 3], ms=200),
    BuddyIcon("butterfly", "Butterfly", "girly", icon_butterfly, [0, 1, 2, 3], ms=150),
    BuddyIcon("glitter-star", "Glitter Star", "girly", icon_glitter_star, [0, 1, 2, 3]),
    BuddyIcon("kitty-bow", "Kitty with a Bow", "girly", icon_kitty_bow, [0, 1, 2, 0, 3, 0], popular=True, ms=240),
    BuddyIcon("pony", "Rainbow Pony", "girly", icon_pony, [0, 1, 2, 3, 4, 5], ms=200),
    BuddyIcon("lip-gloss", "Lip Gloss", "girly", icon_lip_gloss, [0, 1, 2, 3], ms=260),
    BuddyIcon("flower", "Daisy", "girly", icon_flower, [0, 1, 2, 3], ms=260),
    BuddyIcon("bff", "BFFs", "girly", icon_bff, [0, 1, 2, 3], ms=380),
    BuddyIcon("cupcake", "Cupcake", "girly", icon_cupcake, [0, 1, 2, 3]),
    BuddyIcon("where-am-i", "Where Am I?", "funny", icon_where_am_i, [0, 1, 2, 3], ms=420),
    BuddyIcon("lol", "LOL", "funny", icon_lol, [0, 1, 2, 3], ms=260),
    BuddyIcon("omg", "OMG", "funny", icon_omg, [0, 1, 2], ms=300),
    BuddyIcon("sup", "Sup?", "funny", icon_sup, [0, 1, 2, 3], ms=300),
    BuddyIcon("zzz", "Zzz", "funny", icon_zzz, [0, 1, 2, 3], ms=400),
    BuddyIcon("hi", "HI!!!", "funny", icon_hi, [0, 1, 2, 3], ms=280),
    BuddyIcon("pick-me", "Pick Me!", "funny", icon_pick_me, [0, 1, 2, 3], ms=260),
    BuddyIcon("ufo", "UFO Abduction", "funny", icon_ufo, [0, 1, 2, 3, 4, 5], ms=300),
    BuddyIcon("penguin", "Penguin", "animals", icon_penguin, [0, 1, 2, 3]),
    BuddyIcon("hamster", "Hamster Wheel", "animals", icon_hamster, [0, 1, 2, 3], ms=120),
    BuddyIcon("bee", "Busy Bee", "animals", icon_bee, [0, 1, 2, 3], ms=160),
    BuddyIcon("turtle", "Turtle", "animals", icon_turtle, [0, 1, 0, 1, 2, 3], ms=300),
    BuddyIcon("disco", "Disco Ball", "scenes", icon_disco, [0, 1, 2, 3], ms=180),
    BuddyIcon("snowman", "Snowman", "scenes", icon_snowman, [0, 1, 2, 3], ms=260),
    BuddyIcon("fireworks", "Fireworks", "scenes", icon_fireworks, [0, 1, 2, 3, 4, 5]),
]


# (id, category, popular) for the starter icons from tools/starter_icons.py.
STARTER_ICONS = [
    ("paintball-buddy", "funny", True),
    ("can-man", "funny", True),
    ("add", "funny", True),
    ("spaz", "funny", True),
    ("pothead", "funny", True),
    ("punk-band", "character", True),
    ("brb", "funny", False),
    ("dial-up", "scenes", False),
    ("rofl", "funny", False),
    ("sleepy", "funny", False),
    ("dance-party", "scenes", False),
    ("gamer", "character", False),
]


def write_gif(path: Path, frames: list[Image.Image], ms: int):
    big = [f.convert("RGB").resize((48, 48), Image.NEAREST) for f in frames]
    pal = [f.quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE) for f in big]
    pal[0].save(path, save_all=True, append_images=pal[1:], duration=ms, loop=0, disposal=1, optimize=False)


def make_buddy_icons():
    BUDDY.mkdir(parents=True, exist_ok=True)
    cats = {c for c, _ in BUDDY_CATEGORIES}
    icons = []
    for icon in BUDDY_ICONS:
        assert re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", icon.id), icon.id
        assert icon.category in cats and icon.category != "popular", icon.id
        assert 2 <= len(icon.frames) <= 6, icon.id
        write_gif(BUDDY / f"{icon.id}.gif", [icon.fn(i) for i in icon.frames], icon.ms)
        entry = {"id": icon.id, "caption": icon.caption, "category": icon.category}
        if icon.popular:
            entry["popular"] = True
        icons.append(entry)
    # The approved starter set (tools/starter_icons.py) draws its own GIFs; merge them in.
    starter = runpy.run_path(str(ROOT / "tools" / "starter_icons.py"))["STARTER_CAPTIONS"]
    for sid, cat, pop in STARTER_ICONS:
        assert (BUDDY / f"{sid}.gif").exists(), sid
        entry = {"id": sid, "caption": starter[sid], "category": cat}
        if pop:
            entry["popular"] = True
        icons.append(entry)
    assert len({i["id"] for i in icons}) == len(icons)
    index = {"categories": [{"id": c, "title": t} for c, t in BUDDY_CATEGORIES], "icons": icons}
    (BUDDY / "index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")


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


EXTRA_WALLPAPERS = {
    "dunes": """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9a5a"/><stop offset="0.5" stop-color="#ffcf7a"/><stop offset="1" stop-color="#ffe9b0"/></linearGradient>
    <linearGradient id="d1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8a24a"/><stop offset="1" stop-color="#b8692a"/></linearGradient>
    <linearGradient id="d2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f2bd6a"/><stop offset="1" stop-color="#d0843a"/></linearGradient>
  </defs>
  <rect width="1600" height="1000" fill="url(#s)"/>
  <circle cx="1150" cy="420" r="110" fill="#fff4c8" opacity="0.9"/>
  <path d="M0 700 C 300 560, 600 640, 900 600 S 1400 520, 1600 610 L1600 1000 L0 1000 Z" fill="url(#d2)"/>
  <path d="M0 820 C 250 720, 700 760, 1000 820 S 1450 760, 1600 800 L1600 1000 L0 1000 Z" fill="url(#d1)"/>
</svg>
""",
    "night": """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050a2a"/><stop offset="0.7" stop-color="#1b2a6b"/><stop offset="1" stop-color="#3b4a9b"/></linearGradient>
  </defs>
  <rect width="1600" height="1000" fill="url(#n)"/>
  <g fill="#fff">
    <circle cx="120" cy="90" r="2"/><circle cx="300" cy="200" r="1.5"/><circle cx="520" cy="80" r="2.2"/><circle cx="700" cy="260" r="1.4"/>
    <circle cx="880" cy="120" r="1.8"/><circle cx="1050" cy="60" r="2.4"/><circle cx="1250" cy="210" r="1.6"/><circle cx="1450" cy="110" r="2"/>
    <circle cx="200" cy="380" r="1.3"/><circle cx="640" cy="420" r="1.6"/><circle cx="1180" cy="400" r="1.2"/><circle cx="1500" cy="330" r="1.7"/>
  </g>
  <circle cx="1300" cy="230" r="70" fill="#f5f0c8"/><circle cx="1330" cy="210" r="70" fill="#0b1440"/>
  <path d="M0 820 L180 700 L330 790 L520 640 L700 780 L900 690 L1100 800 L1300 670 L1600 790 L1600 1000 L0 1000 Z" fill="#0a1030"/>
</svg>
""",
    "ocean": """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4fb0ff"/><stop offset="1" stop-color="#cdeaff"/></linearGradient>
    <linearGradient id="se" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a8fd0"/><stop offset="1" stop-color="#05406e"/></linearGradient>
  </defs>
  <rect width="1600" height="1000" fill="url(#sk)"/>
  <rect y="560" width="1600" height="440" fill="url(#se)"/>
  <g fill="none" stroke="#bfe6ff" stroke-width="4" opacity="0.6">
    <path d="M0 640 q 40 -14 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0 t 80 0"/>
    <path d="M0 760 q 50 -16 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0 t 100 0"/>
  </g>
  <path d="M1100 560 C 1180 500, 1260 500, 1340 560 Z" fill="#3d7a3a"/>
  <rect x="1215" y="430" width="10" height="110" fill="#7a4a1a"/>
  <path d="M1220 440 C 1180 420, 1150 440, 1130 470 M1220 440 C 1260 410, 1300 430, 1310 460 M1220 440 C 1210 400, 1230 380, 1260 380" stroke="#2f8a2a" stroke-width="16" fill="none" stroke-linecap="round"/>
</svg>
""",
    "autumn": """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb2e8"/><stop offset="1" stop-color="#e8f0f8"/></linearGradient>
  </defs>
  <rect width="1600" height="1000" fill="url(#a)"/>
  <path d="M0 720 C 300 620, 600 660, 900 700 S 1400 680, 1600 640 L1600 1000 L0 1000 Z" fill="#c9762a"/>
  <path d="M0 820 C 350 760, 800 800, 1100 840 S 1450 800, 1600 820 L1600 1000 L0 1000 Z" fill="#a14f1a"/>
  <g>
    <rect x="300" y="560" width="18" height="150" fill="#5a3214"/><circle cx="309" cy="540" r="80" fill="#e0581a"/><circle cx="260" cy="580" r="50" fill="#f0a020"/>
    <rect x="1200" y="520" width="20" height="170" fill="#5a3214"/><circle cx="1210" cy="500" r="95" fill="#d23a1a"/><circle cx="1270" cy="540" r="55" fill="#f0c030"/>
  </g>
</svg>
""",
}


def make_wallpaper_and_icons():
    (PUB / "wallpaper.svg").write_text(WALLPAPER)
    walls = PUB / "wallpapers"
    walls.mkdir(parents=True, exist_ok=True)
    (walls / "hills.svg").write_text(WALLPAPER)
    for name, svg in EXTRA_WALLPAPERS.items():
        (walls / f"{name}.svg").write_text(svg)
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
    # Sounds live in their own script.
    runpy.run_path(str(ROOT / "tools" / "generate_sounds.py"), run_name="__main__")
    make_wallpaper_and_icons()
    print("assets written to", PUB)
