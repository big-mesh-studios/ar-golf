#!/usr/bin/env python3
"""Generate the small, original golf sound effects shipped with the game.

The output is intentionally procedural: no third-party samples are copied, so
the files can be distributed under CC0 alongside the game. The engine loop is
the one exception and is converted from Melty Karts (see
public/sounds/ATTRIBUTION.txt).

Usage:
    python3 scripts/generate-sfx.py

Requires numpy and ffmpeg (for Vorbis encoding).
"""

from __future__ import annotations

import math
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

FS = 44_100
OUT = Path(__file__).resolve().parent.parent / "public" / "sounds"
RNG = np.random.default_rng(20261211)


def envelope(t: np.ndarray, points: list[tuple[float, float]]) -> np.ndarray:
    return np.interp(t, [p[0] for p in points], [p[1] for p in points])


def bandpass(
    x: np.ndarray,
    centre: np.ndarray | float,
    q: float,
) -> np.ndarray:
    """A time-varying RBJ band-pass biquad, one sample at a time."""
    centre = np.broadcast_to(np.asarray(centre, dtype=float), x.shape)
    y = np.empty_like(x)
    b0 = b1 = b2 = a1 = a2 = 0.0
    x1 = x2 = y1 = y2 = 0.0
    block = 32
    for i, sample in enumerate(x):
        if i % block == 0:
            f = max(30.0, min(centre[i], FS * 0.45))
            w0 = 2.0 * math.pi * f / FS
            alpha = math.sin(w0) / (2.0 * q)
            a0 = 1.0 + alpha
            b0 = alpha / a0
            b1 = 0.0
            b2 = -alpha / a0
            a1 = (-2.0 * math.cos(w0)) / a0
            a2 = (1.0 - alpha) / a0
        value = b0 * sample + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1 = x1, sample
        y2, y1 = y1, value
        y[i] = value
    return y


def lowpass(x: np.ndarray, cutoff: float, q: float = 0.707) -> np.ndarray:
    w0 = 2.0 * math.pi * cutoff / FS
    alpha = math.sin(w0) / (2.0 * q)
    cosw = math.cos(w0)
    b0 = (1.0 - cosw) / 2.0
    b1 = 1.0 - cosw
    b2 = b0
    a0 = 1.0 + alpha
    a1 = -2.0 * cosw
    a2 = 1.0 - alpha
    y = np.empty_like(x)
    x1 = x2 = y1 = y2 = 0.0
    for i, sample in enumerate(x):
        value = (
            b0 / a0 * sample
            + b1 / a0 * x1
            + b2 / a0 * x2
            - a1 / a0 * y1
            - a2 / a0 * y2
        )
        x2, x1 = x1, sample
        y2, y1 = y1, value
        y[i] = value
    return y


def sweep(freq: np.ndarray) -> np.ndarray:
    return np.cumsum(2.0 * math.pi * freq / FS)


def normalise(signal: np.ndarray, peak: float = 0.89) -> np.ndarray:
    signal = signal - float(np.mean(signal))
    top = float(np.max(np.abs(signal)))
    return signal if top == 0 else signal * (peak / top)


def make_swing() -> np.ndarray:
    duration = 0.58
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    centre = envelope(
        t,
        [(0.0, 420.0), (0.18, 720.0), (0.33, 1_500.0), (0.44, 900.0), (0.58, 540.0)],
    )
    whoosh = bandpass(noise, centre, 1.45)
    air = bandpass(noise[::-1], centre * 0.42, 1.0)
    shimmer = bandpass(noise, centre * 2.1, 0.9)
    shape = envelope(
        t,
        [(0.0, 0.0), (0.07, 0.12), (0.19, 0.55), (0.32, 1.0), (0.43, 0.34), (0.58, 0.0)],
    )
    signal = shape * (whoosh + 0.38 * air + 0.12 * shimmer)
    return normalise(signal, 0.72)


def make_impact() -> np.ndarray:
    duration = 0.3
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    click = bandpass(noise, 2_800.0, 0.7) * np.exp(-t / 0.0025)
    body = (
        np.sin(2.0 * math.pi * 690.0 * t) * np.exp(-t / 0.034)
        + 0.42 * np.sin(2.0 * math.pi * 1_340.0 * t) * np.exp(-t / 0.019)
        + 0.22 * np.sin(2.0 * math.pi * 2_240.0 * t) * np.exp(-t / 0.012)
    )
    thump = np.sin(sweep(np.linspace(132.0, 82.0, t.size))) * np.exp(-t / 0.055)
    signal = 0.68 * click + 0.75 * body + 0.5 * thump
    signal = np.tanh(signal * 1.45)
    return normalise(signal, 0.92)


def make_ground() -> np.ndarray:
    duration = 0.36
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    thud = np.sin(sweep(np.linspace(150.0, 58.0, t.size))) * np.exp(-t / 0.095)
    dirt = lowpass(noise, 950.0) * np.exp(-t / 0.035)
    grass = bandpass(noise, 2_900.0, 0.85) * np.exp(-t / 0.045)
    signal = 0.9 * thud + 0.6 * dirt + 0.2 * grass
    signal = np.tanh(signal * 1.3)
    return normalise(signal, 0.86)


def make_tree() -> np.ndarray:
    duration = 0.52
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    modes = [
        (176.0, 0.13, 0.95),
        (342.0, 0.1, 0.7),
        (615.0, 0.075, 0.5),
        (1_040.0, 0.052, 0.32),
        (1_760.0, 0.034, 0.16),
        (2_940.0, 0.021, 0.07),
    ]
    body = np.zeros_like(t)
    for frequency, decay, gain in modes:
        body += gain * np.sin(2.0 * math.pi * frequency * t) * np.exp(-t / decay)
    knock = bandpass(noise, 1_250.0, 0.65) * np.exp(-t / 0.014)
    bark = bandpass(noise, 4_100.0, 0.8) * np.exp(-t / 0.006)
    signal = 0.82 * body + 0.55 * knock + 0.18 * bark
    signal = np.tanh(signal * 1.2)
    return normalise(signal, 0.9)


def make_applause() -> np.ndarray:
    """Many short broadband claps, with a little crowd murmur underneath."""
    duration = 2.3
    t = np.arange(int(duration * FS)) / FS
    signal = np.zeros_like(t)
    clap_count = 44
    for _ in range(clap_count):
        start = RNG.uniform(0.02, duration - 0.25)
        length = RNG.uniform(0.025, 0.075)
        count = int(length * FS)
        local = np.arange(count) / FS
        burst = RNG.standard_normal(count)
        centre = RNG.uniform(1_400.0, 4_600.0)
        burst = bandpass(burst, centre, RNG.uniform(0.7, 1.4))
        shape = np.exp(-local / RNG.uniform(0.007, 0.022))
        gain = RNG.uniform(0.25, 1.0)
        at = int(start * FS)
        signal[at : at + count] += gain * shape * burst
    murmur = bandpass(RNG.standard_normal(t.size), 900.0, 0.55)
    murmur_shape = envelope(
        t,
        [(0.0, 0.0), (0.12, 0.4), (0.35, 0.7), (1.4, 0.55), (2.3, 0.0)],
    )
    signal += 0.12 * murmur * murmur_shape
    signal *= envelope(
        t,
        [(0.0, 0.0), (0.1, 0.5), (0.22, 1.0), (1.6, 0.8), (2.3, 0.0)],
    )
    return normalise(signal, 0.82)


def make_boo() -> np.ndarray:
    """A low, disappointed crowd: detuned voices with vowel-like formants."""
    duration = 1.75
    t = np.arange(int(duration * FS)) / FS
    signal = np.zeros_like(t)
    voices = 18
    for _ in range(voices):
        start = RNG.uniform(0.0, 0.22)
        length = RNG.uniform(0.7, 1.3)
        count = int(min(length, duration - start) * FS)
        if count <= 0:
            continue
        local = np.arange(count) / FS
        base = RNG.uniform(92.0, 138.0)
        glide = np.linspace(1.0, RNG.uniform(0.86, 0.98), count)
        vibrato = 1.0 + 0.012 * np.sin(2.0 * math.pi * RNG.uniform(4.0, 6.5) * local)
        phase = np.cumsum(2.0 * math.pi * base * glide * vibrato / FS)
        voice = np.zeros(count)
        for harmonic in range(1, 22):
            frequency = base * harmonic
            # Two broad formant-ish peaks around 350 Hz and 850 Hz.
            formant = 0.7 * math.exp(-((frequency - 350.0) / 220.0) ** 2)
            formant += 0.35 * math.exp(-((frequency - 880.0) / 320.0) ** 2)
            formant += 0.12 * math.exp(-((frequency - 2_300.0) / 800.0) ** 2)
            voice += formant * np.sin(phase * harmonic) / harmonic**0.7
        breath = bandpass(RNG.standard_normal(count), 1_100.0, 0.7)
        voice = 0.66 * voice + 0.18 * breath
        voice *= envelope(
            local,
            [(0.0, 0.0), (0.12, 1.0), (max(0.2, length - 0.35), 0.9), (length, 0.0)],
        )
        at = int(start * FS)
        signal[at : at + count] += RNG.uniform(0.25, 0.65) * voice
    return normalise(signal, 0.78)


def write_wav(path: Path, samples: np.ndarray) -> None:
    pcm = np.clip(samples, -1.0, 1.0)
    pcm = (pcm * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(FS)
        handle.writeframes(pcm.tobytes())


def encode_ogg(wav: Path, ogg: Path) -> None:
    subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(wav),
            "-c:a",
            "libvorbis",
            "-q:a",
            "5",
            str(ogg),
        ],
        check=True,
    )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    effects = {
        "swing": make_swing(),
        "impact": make_impact(),
        "ground": make_ground(),
        "tree": make_tree(),
        "applause": make_applause(),
        "boo": make_boo(),
    }
    with tempfile.TemporaryDirectory() as temp:
        temp_dir = Path(temp)
        for name, samples in effects.items():
            wav = temp_dir / f"{name}.wav"
            write_wav(wav, samples)
            encode_ogg(wav, OUT / f"{name}.ogg")
            print(f"wrote {OUT / f'{name}.ogg'}")

    engine_source = Path.home() / "GitHub/clinuxrulz.github.io/melty-karts/engine.mp3"
    if engine_source.exists() and shutil.which("ffmpeg"):
        subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                str(engine_source),
                "-ac",
                "2",
                "-c:a",
                "libvorbis",
                "-q:a",
                "4",
                str(OUT / "engine.ogg"),
            ],
            check=True,
        )
        print(f"wrote {OUT / 'engine.ogg'}")


if __name__ == "__main__":
    main()
