"""Synthesize MOL's AIM-style notification sounds.

Every sound here is an original synthesis built from oscillators, pulse trains,
noise and filters -- no samples, recordings or third-party audio are used.
The timing, pitch contours and spectral balance were steered by *measurements*
(duration, pitch track, band energy, envelope) of the classic 2003-era
messenger sounds, so these are sound-alikes, not copies.

Writes tiny mono MP3s (falls back to 16-bit WAV if libsndfile has no MP3
support) plus ``index.json`` listing the produced slots.

Usage: python tools/generate_sounds.py   (writes packages/web/public/sounds/)
"""

from __future__ import annotations

import json
import wave
from pathlib import Path

import numpy as np
from scipy import signal

ROOT = Path(__file__).resolve().parent.parent
SOUNDS = ROOT / "packages" / "web" / "public" / "sounds"

RATE = 22050


# ---------------------------------------------------------------- helpers


def times(dur: float, rate: int = RATE) -> np.ndarray:
    return np.arange(int(round(dur * rate))) / rate


def osc(freq: np.ndarray | float, n: int, rate: int = RATE, phase0: float = 0.0) -> np.ndarray:
    """Phase for a sine of (possibly time-varying) frequency."""
    f = np.broadcast_to(np.asarray(freq, dtype=np.float64), (n,))
    return 2 * np.pi * np.cumsum(f) / rate + phase0


def adsr(n: int, rate: int, attack: float, decay_tau: float) -> np.ndarray:
    t = np.arange(n) / rate
    return np.sin(0.5 * np.pi * np.clip(t / attack, 0, 1)) ** 2 * np.exp(-np.maximum(t - attack, 0) / decay_tau)


def tail_fade(x: np.ndarray, rate: int = RATE, dur: float = 0.015) -> np.ndarray:
    m = min(len(x), int(rate * dur))
    x = x.copy()
    x[len(x) - m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    return x


def place(dst: np.ndarray, src: np.ndarray, at: float, rate: int = RATE) -> None:
    i = int(round(at * rate))
    m = min(len(src), len(dst) - i)
    dst[i:i + m] += src[:m]


def norm(x: np.ndarray) -> np.ndarray:
    return x / max(np.abs(x).max(), 1e-12)


def peak_filter(x: np.ndarray, f: float, q: float, rate: int = RATE) -> np.ndarray:
    b, a = signal.iirpeak(f, q, fs=rate)
    return signal.lfilter(b, a, x)


def lowpass(x: np.ndarray, f: float, rate: int = RATE, order: int = 2) -> np.ndarray:
    return signal.sosfilt(signal.butter(order, f, fs=rate, output="sos"), x)


def smooth_noise(rng: np.random.Generator, n: int, cutoff: float, rate: int = RATE) -> np.ndarray:
    """Slowly wandering noise in [-1, 1] (pitch jitter / random walks)."""
    y = signal.sosfiltfilt(signal.butter(2, cutoff, fs=rate, output="sos"), rng.standard_normal(n))
    return norm(y)


def resonator(x: np.ndarray, freq: np.ndarray | float, bw: float, rate: int = RATE) -> np.ndarray:
    """Two-pole resonator whose centre frequency may glide sample by sample."""
    n = len(x)
    f = np.broadcast_to(np.asarray(freq, dtype=np.float64), (n,))
    r = np.exp(-np.pi * bw / rate)
    c1 = 2 * r * np.cos(2 * np.pi * f / rate)
    c2 = -r * r
    g = 1 - r
    y = np.zeros(n)
    y1 = y2 = 0.0
    for i in range(n):
        v = g * x[i] + c1[i] * y1 + c2 * y2
        y[i] = v
        y2, y1 = y1, v
    return y


def seg_env(n: int, attack: float, release_at: float, drop_db: float, tail_tau: float,
            fast_tau: float = 0.02, rate: int = RATE) -> np.ndarray:
    """Full level until release_at, then a quick drop by drop_db into a ringing tail."""
    t = np.arange(n) / rate
    g = 10 ** (drop_db / 20)
    dt = np.maximum(t - release_at, 0)
    e = (g + (1 - g) * np.exp(-dt / fast_tau)) * np.exp(-dt / tail_tau)
    return e * np.sin(0.5 * np.pi * np.clip(t / attack, 0, 1)) ** 2


def ptone(freq: float | np.ndarray, n: int, partials: dict[float, float], rate: int = RATE) -> np.ndarray:
    """Sum of harmonic partials {multiple: gain} (soft electronic/organ timbre)."""
    ph = osc(freq, n, rate)
    return sum(g * np.sin(k * ph + 0.3 * k) for k, g in partials.items())


def note(freq, start: float, release: float, drop_db: float, tail_tau: float, total: float,
         partials: dict[float, float], gain: float = 1.0, attack: float = 0.004) -> tuple[np.ndarray, float]:
    n = int(round((total - start) * RATE))
    return gain * ptone(freq, n, partials) * seg_env(n, attack, release, drop_db, tail_tau), start


def drive(x: np.ndarray, amount: float = 1.8) -> np.ndarray:
    """Gentle tanh saturation: lowers the crest factor and adds a little brightness."""
    return np.tanh(amount * norm(x)) / np.tanh(amount)


def mix(total: float, *parts: tuple[np.ndarray, float]) -> np.ndarray:
    out = np.zeros(int(round(total * RATE)))
    for x, at in parts:
        place(out, x, at)
    return out


def stick_slip(f0: np.ndarray, amp: np.ndarray, rng: np.random.Generator, resonances,
               jitter: float = 0.05, grit: float = 0.2, miss: float = 0.05, rate: int = RATE) -> np.ndarray:
    """Friction creak: a jittery train of slip impulses following f0, ringing resonators.

    resonances: iterable of (freq, Q, gain).
    """
    n = len(f0)
    exc = np.zeros(n)
    pos = 0.0
    while int(pos) < n:
        i = int(pos)
        a = amp[i] * rng.uniform(0.55, 1.0)
        if rng.random() < miss:
            a *= 0.15
        exc[i] += a
        pos += rate / f0[i] * (1 + jitter * rng.standard_normal())
    gate = np.convolve(exc, np.exp(-np.arange(int(rate * 0.004)) / (rate * 0.0012)))[:n]
    k = np.arange(int(rate * 0.0012))
    exc = np.convolve(exc, np.exp(-k / (rate * 0.00012)) - 0.35 * np.exp(-k / (rate * 0.0004)))[:n]
    y = sum(g * peak_filter(exc, f, q, rate) for f, q, g in resonances)
    sos = signal.butter(2, (1800, min(7000, rate * 0.45)), btype="band", fs=rate, output="sos")
    noise = signal.sosfilt(sos, rng.standard_normal(n)) * gate
    return y + grit * norm(noise) * np.abs(y).max()


def click(rng: np.random.Generator, modes, dur: float = 0.03, tau: float = 0.004) -> np.ndarray:
    """Short knock/tick: a noisy impulse through a few (freq, Q, gain) modes."""
    n = int(RATE * dur)
    exc = np.zeros(n)
    exc[0] = 1.0
    exc += rng.standard_normal(n) * np.exp(-np.arange(n) / (RATE * 0.0008)) * 0.5
    y = sum(g * peak_filter(exc, f, q) for f, q, g in modes)
    return norm(y * np.exp(-np.arange(n) / (RATE * tau)))


def knock(rng: np.random.Generator, modes, dur: float, burst_tau: float = 0.003) -> np.ndarray:
    """Woody/metal thunk: a short noise burst ringing (freq, bandwidth Hz, gain) modes."""
    t = times(dur)
    exc = rng.standard_normal(len(t)) * np.exp(-t / burst_tau)
    return tail_fade(norm(sum(g * norm(resonator(exc, f, bw)) for f, bw, g in modes)), dur=0.02)


def bubble(f_start: float, f_end: float, dur: float, glide_tau: float, decay_tau: float,
           attack: float = 0.004, h2: float = 0.12) -> np.ndarray:
    """Droplet/bubble tone: exponential pitch glide, soft attack, quick decay."""
    t = times(dur)
    f = f_end + (f_start - f_end) * np.exp(-t / glide_tau)
    ph = osc(f, len(t))
    return tail_fade((np.sin(ph) + h2 * np.sin(2 * ph + 0.4)) * adsr(len(t), RATE, attack, decay_tau))


# ---------------------------------------------------------------- sounds


def door_open() -> np.ndarray:
    """Heavy door swinging (low wood groan) then a high hinge squeal that wavers and fades."""
    rng = np.random.default_rng(1001)
    total = 1.08
    out = np.zeros(int(RATE * total))

    # Low groan: ~45 Hz stick-slip pulses ringing ~90 Hz (main), 140 and 190 Hz body modes
    gd = 0.56
    t = times(gd)
    n = len(t)
    f0 = 46 + 6 * np.sin(2 * np.pi * 1.7 * t) + 4 * smooth_noise(rng, n, 8)
    swell = (np.exp(-((t - 0.09) / 0.06) ** 2) + 0.95 * np.exp(-((t - 0.36) / 0.07) ** 2)
             + 0.3 * np.exp(-((t - 0.23) / 0.08) ** 2))
    amp = swell * np.clip((gd - t) / 0.1, 0, 1)
    pulses = np.zeros(n)
    pos = 0.0
    while int(pos) < n:
        pulses[int(pos)] = amp[int(pos)] * rng.uniform(0.6, 1.0)
        pos += RATE / f0[int(pos)] * (1 + 0.06 * rng.standard_normal())
    groan = (resonator(pulses, 90 + 4 * smooth_noise(rng, n, 3), 18) * 1.0
             + resonator(pulses, 142, 25) * 0.45 + resonator(pulses, 192, 30) * 0.3
             + lowpass(pulses, 60) * 0.25)
    groan = norm(groan)
    place(out, groan, 0.0)
    # handle/latch ticks riding the groan
    place(out, 0.12 * click(rng, ((1230, 8, 1.0), (4500, 6, 0.6))), 0.075)
    place(out, 0.08 * click(rng, ((1900, 8, 1.0), (5800, 6, 0.5))), 0.27)

    # Squeal: fast stick-slip (~450-950 Hz) through a dominant ~2.85 kHz hinge resonance
    sd = 0.58
    t = times(sd)
    n = len(t)
    f0 = (560 + 330 * np.sin(np.pi * np.clip(t / 0.4, 0, 1)) ** 1.5 - 120 * np.clip((t - 0.38) / 0.2, 0, 1)
          + 90 * smooth_noise(rng, n, 7) + 40 * np.sin(2 * np.pi * 6.5 * t))
    f0 = np.maximum(f0, 120)
    amp = (np.clip(t / 0.05, 0, 1) * np.exp(-t / 0.28) * (0.75 + 0.25 * np.sin(2 * np.pi * 4.2 * t + 0.4))
           * np.clip((sd - t) / 0.06, 0, 1))
    res = ((2850, 16, 1.0), (2440, 10, 0.35), (3420, 12, 0.35), (1300, 6, 0.2))
    squeal = norm(stick_slip(f0, amp, rng, res, jitter=0.06, grit=0.15, miss=0.08))
    place(out, 0.33 * squeal, 0.49)
    return out


def door_close() -> np.ndarray:
    """Door slam: tiny latch tick, a hard 90-280 Hz wooden thud and a quick rattle-y decay."""
    rng = np.random.default_rng(2002)
    total = 0.44
    t = times(total)
    n = len(t)
    # Excite the panel modes with a short noisy hit so they ring with some grain
    exc = rng.standard_normal(n) * np.exp(-t / 0.006)
    exc[:int(RATE * 0.004)] += 6 * np.hanning(int(RATE * 0.004))
    thump = np.sin(osc(60 + 50 * np.exp(-t / 0.03), n)) * adsr(n, RATE, 0.002, 0.06)
    body = sum(g * norm(resonator(exc, f, bw)) for f, bw, g in
               ((92, 4, 0.45), (148, 3.5, 1.0), (205, 3.5, 0.9), (262, 4, 0.75), (345, 6, 0.5), (520, 12, 0.25)))
    rattle = norm(signal.sosfilt(signal.butter(2, (110, 380), btype="band", fs=RATE, output="sos"),
                                 rng.standard_normal(n))) * np.exp(-t / 0.13) * 0.2
    body = norm(body) + rattle
    crack = norm(lowpass(rng.standard_normal(n) * np.exp(-t / 0.004), 3000)) * 0.2
    slam = 0.25 * thump + 1.0 * body + crack
    out = np.zeros(n)
    place(out, slam, 0.012)
    place(out, 0.45 * body, 0.085)  # the door bounces once in its frame
    place(out, 0.25 * click(rng, ((3050, 10, 1.0), (1800, 8, 0.4))), 0.0)
    place(out, 0.05 * click(rng, ((2750, 10, 1.0), (300, 4, 0.8)), tau=0.006), 0.22)
    # A couple of very short early reflections make it sound like a room, not a box
    for d, g in ((0.011, 0.25), (0.019, 0.15), (0.031, 0.08)):
        out[int(RATE * d):] += g * lowpass(out, 1800)[:n - int(RATE * d)]
    return drive(out * np.interp(t, [0, 0.12, 0.44], [1.0, 0.85, 0.6]), 2.2)


IM_TIMBRE = {1: 1.0, 3: 0.75, 4: 0.9}


def im_receive() -> np.ndarray:
    """Falling three-note arpeggio (~494 -> 371 -> 277 Hz) that rings on as a soft chord."""
    T = 0.83
    return drive(mix(T,
               note(494, 0.0, 0.08, -9, 0.22, T, IM_TIMBRE),
               note(371, 0.08, 0.09, -6, 0.2, T, {1: 1.0, 3: 0.6, 4: 0.8}),
               note(277, 0.17, 0.1, -5, 0.2, T, {1: 1.0, 4: 0.75}, gain=1.25)))


def im_send() -> np.ndarray:
    """Rising arpeggio (~277 -> 371 -> 494 Hz) settling on a ~370 Hz tail."""
    T = 0.80
    x = mix(T,
            note(277, 0.0, 0.15, -10, 0.25, T, {1: 0.8, 3: 0.15, 4: 1.0}),
            note(371, 0.09, 0.07, -6, 0.3, T, {1: 1.0, 3: 0.6, 4: 0.6}, gain=0.35),
            note(494, 0.16, 0.12, -9, 0.22, T, {1: 1.0, 3: 0.8, 4: 0.5}, gain=1.2),
            note(371, 0.27, 0.0, 0, 0.22, T, {1: 1.0, 3: 0.6, 4: 0.6}, gain=0.45, attack=0.03))
    t = times(T)
    return drive(x * np.exp(-np.maximum(t - 0.62, 0) / 0.06))


def invite() -> np.ndarray:
    """Ring: ~464 -> 698 -> 785 Hz rising notes, a soft re-strike, then a decaying chord."""
    T = 0.71
    return drive(mix(T,
               note(464, 0.0, 0.075, -10, 0.3, T, {1: 1.0, 4: 1.0}, gain=0.75),
               note(698, 0.07, 0.13, -10, 0.19, T, {1: 1.0, 4: 0.3}),
               note(785, 0.2, 0.07, -16, 0.19, T, {1: 1.0, 4: 0.1}, gain=0.9),
               note(699, 0.32, 0.0, 0, 0.1, T, {1: 1.0}, gain=0.22, attack=0.02),
               note(787, 0.32, 0.0, 0, 0.1, T, {1: 1.0, 4: 0.1}, gain=0.22, attack=0.02)))


def moo() -> np.ndarray:
    """Cartoon cow: glottal pulse train through gliding formants, swelling F2 at ~1.6 kHz."""
    rng = np.random.default_rng(3003)
    T = 0.8
    t = times(T)
    n = len(t)
    f0 = np.interp(t, [0, 0.28, 0.5, 0.72, 0.8], [170, 186, 184, 169, 150]) * (1 + 0.012 * smooth_noise(rng, n, 12))
    ph = (np.cumsum(f0) / RATE) % 1.0
    # Rosenberg-style glottal pulse: open phase rise/fall, then closed
    op = 0.6
    g = np.where(ph < op * 0.66, 0.5 * (1 - np.cos(np.pi * ph / (op * 0.66))),
                 np.where(ph < op, np.cos(0.5 * np.pi * (ph - op * 0.66) / (op * 0.34)), 0.0))
    # differentiated twice: glottal flow derivative + lip radiation (lifts the formant region)
    src = np.diff(np.diff(g, prepend=0.0), prepend=0.0) * (1 + 0.05 * rng.standard_normal(n))
    src += 0.02 * rng.standard_normal(n) * np.exp(-t / 0.15)  # breathy onset
    f1 = np.interp(t, [0, 0.12, 0.6, 0.8], [420, 550, 545, 480])
    f2 = np.interp(t, [0, 0.12, 0.3, 0.6, 0.7, 0.8], [1000, 1600, 1660, 1630, 1450, 1200])
    f3 = np.interp(t, [0, 0.2, 0.45, 0.8], [2300, 2200, 2030, 2000])
    f2_gain = np.interp(t, [0, 0.12, 0.45, 0.8], [0.4, 0.8, 1.0, 0.8])
    f4_gain = np.interp(t, [0, 0.12, 0.2, 0.3, 0.4, 0.8], [0.2, 0.5, 0.8, 0.6, 0.1, 0.05])
    y = (0.3 * resonator(src, f1, 120) + 2.6 * f2_gain * resonator(src, f2, 110)
         + 0.7 * resonator(src, f3, 160) + 0.6 * f4_gain * resonator(src, 2930, 180))
    env = np.interp(t, [0, 0.05, 0.12, 0.2, 0.36, 0.56, 0.64, 0.7, 0.76, 0.8],
                    [0.03, 0.1, 0.18, 0.25, 0.32, 0.32, 0.2, 0.13, 0.03, 0.0])
    return norm(y) * env


def newmail() -> np.ndarray:
    """Quick warbly ~560-750 Hz blip that tips into a short low ~265 Hz 'dunk'."""
    T = 0.2
    t = times(0.135)
    f = 650 + 110 * np.sin(2 * np.pi * 38 * t) + 40 * np.sin(2 * np.pi * 61 * t + 1.0)
    ph = osc(f, len(t))
    a = (np.sin(ph) + 0.2 * np.sin(2 * ph)) * np.interp(t, [0, 0.03, 0.06, 0.12, 0.135], [0.5, 1, 0.85, 0.2, 0.1])
    t2 = times(0.07)
    f2 = 265 + 200 * np.exp(-t2 / 0.006)
    ph2 = osc(f2, len(t2))
    b = (np.sin(ph2) + 0.35 * np.sin(2 * ph2) + 0.15 * np.sin(3 * ph2)) * adsr(len(t2), RATE, 0.003, 0.05)
    return mix(T, (tail_fade(a, dur=0.008), 0.0), (0.9 * tail_fade(b), 0.128))


def file_received() -> np.ndarray:
    """Two chime hits around 650-700 Hz over buzzy low bodies (the second slightly lower)."""
    T = 0.7

    def hit(f0, chime_f, dur, body_env, chime_tau):
        t = times(dur)
        n = len(t)
        f = np.interp(t, *zip(*f0)) if isinstance(f0, tuple) else f0
        body = ptone(f, n, {k: 1 / k ** 0.3 for k in range(1, 12)})
        body = norm(peak_filter(body, chime_f, 2.0) + 0.5 * body) * np.interp(t, *zip(*body_env))
        ph = osc(chime_f, n)
        chime = (np.sin(ph) + 0.25 * np.sin(2 * ph)) * adsr(n, RATE, 0.002, chime_tau)
        return tail_fade(0.8 * chime + 0.7 * body)

    first = hit(((0, 183), (0.12, 183), (0.2, 160), (0.3, 100)), 700, 0.33,
                ((0, 0.6), (0.1, 0.35), (0.17, 0.5), (0.21, 0.45), (0.26, 0.15), (0.33, 0.0)), 0.05)
    second = hit(134, 652, 0.36, ((0, 0.6), (0.15, 0.45), (0.2, 0.3), (0.28, 0.15), (0.33, 0.04), (0.36, 0.0)),
                 0.15)
    return mix(T, (first, 0.0), (0.75 * second, 0.335))


def cash() -> np.ndarray:
    """Cash register: crank ratchet, bright ~4.9 kHz bell, drawer roll, clunk and coin jingle."""
    rng = np.random.default_rng(4004)
    T = 2.12
    out = np.zeros(int(RATE * T))
    # crank ratchet clicks, getting denser and louder
    for i, at in enumerate(np.cumsum([0.05, 0.05, 0.04, 0.035, 0.03, 0.025, 0.02, 0.018])):
        g = 0.05 + 0.06 * i
        place(out, g * click(rng, ((5050, 12, 1.0), (2600, 8, 0.7), (240, 3, 0.4)), tau=0.006), at)
    # bell: 4.89 kHz strike tone with a ~1.95 kHz hum partial that rings much longer
    t = times(1.82)
    n = len(t)
    bell = (np.sin(osc(4890, n)) * adsr(n, RATE, 0.001, 0.22)
            + 0.18 * np.sin(osc(1953, n)) * adsr(n, RATE, 0.002, 0.45)
            + 0.25 * np.sin(osc(5730, n)) * adsr(n, RATE, 0.001, 0.05)
            + 0.15 * np.sin(osc(2560, n)) * adsr(n, RATE, 0.001, 0.03))
    place(out, 0.4 * tail_fade(bell, dur=0.05), 0.3)
    place(out, 0.2 * click(rng, ((300, 4, 1.0), (800, 5, 0.5), (4900, 15, 0.3))), 0.3)
    # drawer release clunk then a rolling rattle
    place(out, 0.45 * knock(rng, ((264, 25, 1.0), (320, 30, 0.8), (380, 30, 0.5), (1340, 60, 0.4)), 0.1), 0.7)
    rd = 0.5
    rt = times(rd)
    rn = len(rt)
    ticks = np.zeros(rn)
    pos = 0.0
    while int(pos) < rn:
        ticks[int(pos)] = rng.uniform(0.3, 1.0)
        pos += RATE * rng.uniform(0.008, 0.02)
    rattle = (peak_filter(ticks, 230, 4) + 0.8 * peak_filter(ticks, 330, 5) + 0.6 * peak_filter(ticks, 425, 6)
              + 0.3 * peak_filter(ticks, 1950, 10))
    rattle = norm(rattle) * np.interp(rt, [0, 0.05, 0.4, 0.5], [0.0, 1.0, 1.0, 0.6])
    place(out, 0.3 * rattle, 0.74)
    # drawer slam (loudest event)
    slam = knock(rng, ((236, 12, 0.7), (460, 14, 1.0), (590, 16, 0.9), (1190, 22, 0.7), (1380, 22, 0.6),
                       (1510, 25, 0.8), (2330, 35, 0.5), (2560, 35, 0.4)), 0.2, burst_tau=0.012)
    place(out, 1.0 * slam, 1.25)
    # coins jingle
    for at in np.sort(rng.uniform(1.31, 1.58, 9)):
        fs = rng.choice([3650, 3720, 4440, 5250, 5740, 3540])
        t = times(0.12)
        jing = (np.sin(osc(fs, len(t))) + 0.5 * np.sin(osc(fs * 1.41, len(t)))) * adsr(len(t), RATE, 0.001, 0.025)
        place(out, rng.uniform(0.08, 0.22) * tail_fade(jing), at)
    # lingering register hum (1.95 kHz) so the tail fades out instead of stopping
    t = times(0.6)
    place(out, 0.012 * tail_fade(np.sin(osc(1954, len(t))) * np.clip(t / 0.05, 0, 1), dur=0.1), 1.52)
    return drive(out, 2.0)


def _talk(seq, T, echo_at=None, echo_gain=0.0):
    """Electronic intercom blips: a sequence of (freq, start, length, partials) notes (+ echo)."""
    parts = []
    for f, at, ln, partials in seq:
        n = int(RATE * ln)
        x = ptone(f, n, partials) * adsr(n, RATE, 0.003, 10.0)
        parts.append((tail_fade(x, dur=0.006), at))
    x = mix(T, *parts)
    if echo_at:
        e = np.zeros_like(x)
        place(e, x, echo_at)
        x = x + echo_gain * e
    return x


def voice_start() -> np.ndarray:
    """Up blip: ~795 Hz then ~2.1 kHz that rings/repeats as it fades."""
    T = 0.38
    t = times(T)
    a = 0.6 * _talk([(795, 0.0, 0.085, {1: 1.0, 4: 0.55})], T)
    n = int(RATE * (T - 0.085))
    tt = np.arange(n) / RATE
    ph = osc(2118, n)
    b = (np.sin(ph) + 0.2 * np.sin(0.25 * ph) + np.clip((tt - 0.09) / 0.03, 0, 1)
         * (0.6 * np.sin(0.5 * ph) + 0.35 * np.sin(2 * ph)))
    b *= np.exp(-np.maximum(tt - 0.08, 0) / 0.12) * (1 - 0.3 * (np.sin(np.pi * tt / 0.1) ** 8))
    place(a, 1.25 * tail_fade(b * np.clip(tt / 0.003, 0, 1)), 0.085)
    return a * np.exp(-t / 2.0)


def voice_end() -> np.ndarray:
    """Down blip: ~560 -> 420 -> 280 Hz steps with a quiet echo."""
    T = 0.5
    seq = [(558, 0.0, 0.09, {1: 1.0, 4: 0.7}), (418, 0.09, 0.09, {1: 1.0, 4: 0.55}),
           (280, 0.18, 0.1, {1: 0.7, 4: 1.0})]
    x = _talk(seq, T, echo_at=0.25, echo_gain=0.12)
    t = times(T)
    return x * np.interp(t, [0, 0.1, 0.25, 0.5], [1.0, 0.75, 0.3, 0.1])


def voice_stop() -> np.ndarray:
    """~430 Hz tone whose 4th harmonic (~1.75 kHz) swells until it dominates, then stops."""
    T = 0.4
    t = times(T)
    n = len(t)
    ph = osc(436 * (1 + 0.004 * np.sin(2 * np.pi * 9 * t)), n)
    h4 = np.interp(t, [0, 0.12, 0.22, 0.4], [0.4, 0.6, 1.4, 1.6])
    x = np.sin(ph) + 0.35 * np.sin(1.5 * ph) + h4 * np.sin(4 * ph) + 0.15 * np.sin(4.75 * ph)
    env = np.interp(t, [0, 0.005, 0.15, 0.25, 0.32, 0.37, 0.4], [0, 1.0, 0.8, 0.35, 0.4, 0.25, 0.0])
    return x * env


def drop() -> np.ndarray:
    """'Bloop': sine gliding up ~430 -> 890 Hz with an accelerating curve, then a soft low plop."""
    T = 0.34
    t = times(0.15)
    f = 428 * np.exp(23.9 * t ** 1.76)
    a = np.sin(osc(f, len(t))) * np.interp(t, [0, 0.004, 0.09, 0.13, 0.15], [0, 1.0, 0.9, 0.4, 0.15])
    t2 = times(0.11)
    f2 = 190 + 90 * np.exp(-t2 / 0.03)
    ph2 = osc(f2, len(t2))
    b = (np.sin(ph2) + 0.4 * np.sin(2 * ph2)) * adsr(len(t2), RATE, 0.004, 0.05)
    return mix(T, (tail_fade(a, dur=0.006), 0.0), (0.06 * tail_fade(b), 0.15))


def chat_in() -> np.ndarray:
    """Light single 'plip' (~1250 -> 1850 Hz)."""
    out = np.zeros(int(RATE * 0.15))
    place(out, bubble(1250, 1850, 0.14, 0.012, 0.028, attack=0.002, h2=0.05), 0.0)
    return out


def warn() -> np.ndarray:
    """Short low buzzy 'bonk'."""
    t = times(0.3)
    n = len(t)
    ph = osc(92 + 70 * np.exp(-t / 0.04), n)
    buzz = sum(np.sin(k * ph) / k ** 0.9 for k in range(1, 14))
    buzz = lowpass(buzz, 1400)
    buzz += 0.9 * peak_filter(buzz, 420, 5)
    return (norm(buzz) + 1.2 * np.sin(ph)) * adsr(n, RATE, 0.004, 0.085)


# slot -> (generator, peak dBFS)
SLOTS = {
    "door-open": (door_open, -3.0),
    "door-close": (door_close, -3.0),
    "im-receive": (im_receive, -3.0),
    "im-send": (im_send, -3.0),
    "invite": (invite, -3.0),
    "moo": (moo, -3.0),
    "newmail": (newmail, -3.0),
    "file": (file_received, -3.0),
    "cash": (cash, -3.0),
    "voice-start": (voice_start, -3.0),
    "voice-end": (voice_end, -3.0),
    "voice-stop": (voice_stop, -3.0),
    "drop": (drop, -3.0),
    "chat-in": (chat_in, -5.0),
    "warn": (warn, -4.0),
}


# ---------------------------------------------------------------- output


def finish(x: np.ndarray, peak_db: float) -> np.ndarray:
    """Remove DC, add click-free edge fades and normalize the peak."""
    x = np.asarray(x, dtype=np.float64)
    x = x - x.mean()
    fi, fo = min(len(x) // 4, int(RATE * 0.002)), min(len(x) // 4, int(RATE * 0.012))
    x[:fi] *= np.linspace(0, 1, fi)
    x[len(x) - fo:] *= np.linspace(1, 0, fo) ** 2
    return x * (10 ** (peak_db / 20) / max(np.abs(x).max(), 1e-9))


def _mp3_supported() -> bool:
    try:
        import soundfile as sf
        return "MP3" in sf.available_formats()
    except Exception:  # noqa: BLE001 - soundfile missing or libsndfile without MP3
        return False


def write_sound(path_noext: Path, x: np.ndarray, ext: str) -> Path:
    path = path_noext.with_suffix(f".{ext}")
    if ext == "mp3":
        import soundfile as sf
        sf.write(str(path), x.astype(np.float32), RATE, format="MP3", subtype="MPEG_LAYER_III",
                 bitrate_mode="CONSTANT", compression_level=0.6)
    else:
        with wave.open(str(path), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(np.round(np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    return path


def make_sounds(out_dir: Path | str = SOUNDS) -> str:
    """Render every slot into out_dir and write index.json. Returns the extension used."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    ext = "mp3" if _mp3_supported() else "wav"
    stale = "wav" if ext == "mp3" else "mp3"
    for slot, (gen, peak_db) in SLOTS.items():
        write_sound(out / slot, finish(gen(), peak_db), ext)
        (out / f"{slot}.{stale}").unlink(missing_ok=True)
    (out / "index.json").write_text(json.dumps({"ext": ext, "slots": list(SLOTS)}, indent=2) + "\n")
    return ext


if __name__ == "__main__":
    used = make_sounds(SOUNDS)
    print(f"wrote {len(SLOTS)} {used} sounds + index.json to {SOUNDS}")
