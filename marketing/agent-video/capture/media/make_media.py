"""Demo media for the AI Agent captures: marble product photos, a handwritten packing slip and
the owner's voice note. Everything here is generated (no real customer or product photos).

  <python with numpy + pillow> capture/media/make_media.py capture/media/out
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def fbm(w, h, seed, octaves=6):
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w))
    amp = 1.0
    for o in range(octaves):
        s = 2 ** (o + 2)
        g = rng.random((s + 1, s + 1))
        img = Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
        acc += np.asarray(img, dtype=np.float64) / 255 * amp
        amp *= 0.5
    return acc / acc.max()


def marble(name, base, vein, seed, vein_scale=7.0, vein_sharp=10.0, speckle=0.0, w=900, h=900):
    """Procedural marble: sin(x + turbulence) veins over a soft base."""
    n = fbm(w, h, seed)
    y, x = np.mgrid[0:h, 0:w] / w
    ang = (seed % 7) * 0.4
    t = (x * np.cos(ang) + y * np.sin(ang)) * vein_scale * 0.35 + n * 2.4
    v = np.abs(np.sin(t * np.pi))
    v = np.power(1 - v, vein_sharp * 3)
    # a second, finer family of hairline veins
    n3 = fbm(w, h, seed + 7)
    t2 = (x * np.sin(ang) - y * np.cos(ang)) * vein_scale * 0.6 + n3 * 3.0
    v2 = np.power(1 - np.abs(np.sin(t2 * np.pi)), vein_sharp * 6) * 0.55
    v = np.clip(v + v2, 0, 1) * (0.55 + 0.45 * fbm(w, h, seed + 3, 4))
    n2 = fbm(w, h, seed + 99, 5)
    base = np.array(base, dtype=np.float64)
    vein = np.array(vein, dtype=np.float64)
    img = base[None, None, :] * (0.9 + 0.1 * n2[..., None])
    img = img * (1 - v[..., None]) + vein[None, None, :] * v[..., None]
    if speckle:
        rng = np.random.default_rng(seed + 5)
        sp = rng.random((h, w)) < speckle
        img[sp] = (205, 172, 110) if base.mean() < 80 else img[sp] * 0.35
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1))
    im.save(out / f"{name}.jpg", quality=88)


PRODUCTS = [
    ("makrana-white", (238, 236, 230), (150, 150, 155), 11, 6, 14, 0),
    ("kishangarh-white", (243, 241, 236), (175, 172, 168), 23, 4, 18, 0),
    ("statuario", (246, 245, 242), (95, 98, 105), 37, 3, 7, 0),
    ("lilac-white", (240, 236, 238), (150, 130, 150), 41, 5, 10, 0),
    ("carrara-white", (232, 233, 235), (140, 145, 152), 53, 9, 12, 0),
    ("rajasthan-green", (74, 104, 82), (205, 215, 200), 67, 8, 9, 0),
    ("black-galaxy", (28, 28, 30), (60, 58, 52), 79, 2, 30, 0.012),
    ("indian-onyx", (214, 196, 160), (160, 128, 82), 83, 5, 6, 0),
]
for p in PRODUCTS:
    marble(*p)
print("products:", len(PRODUCTS))

# ── Packing slip (handwritten on ruled paper, photographed slightly skewed) ──────────
W, H = 1200, 1600
paper = Image.new("RGB", (W, H), (247, 243, 230))
d = ImageDraw.Draw(paper)
for yy in range(260, H - 80, 74):
    d.line([(60, yy), (W - 60, yy)], fill=(176, 198, 222), width=2)
d.line([(150, 0), (150, H)], fill=(222, 150, 150), width=2)
hand = ImageFont.truetype("/System/Library/Fonts/Noteworthy.ttc", 54, index=1)
hand_s = ImageFont.truetype("/System/Library/Fonts/Noteworthy.ttc", 46, index=0)
head = ImageFont.truetype("/System/Library/Fonts/Supplemental/Bradley Hand Bold.ttf", 64)
ink = (28, 44, 120)
d.text((180, 90), "PACKING SLIP", font=head, fill=ink)
d.text((820, 110), "2/11/26", font=hand_s, fill=ink)
lines = [
    ("Party:", "Sharma Builders, Jaipur"),
    ("PI No:", "SME/PI/26-27/0142"),
    ("Lot No:", "B-2417"),
]
y0 = 232
for i, (k, v) in enumerate(lines):
    d.text((180, y0 + i * 74 - 6), k, font=hand_s, fill=ink)
    d.text((400, y0 + i * 74 - 10), v, font=hand, fill=ink)
y1 = y0 + 3 * 74 + 40
d.text((180, y1), "Item", font=hand_s, fill=ink)
d.text((640, y1), "Slabs", font=hand_s, fill=ink)
d.text((830, y1), "Size", font=hand_s, fill=ink)
d.text((1010, y1), "Sqft", font=hand_s, fill=ink)
rows = [
    ("Makrana White", "14", "9x5", "630"),
    ("Statuario", "8", "8x5", "320"),
    ("Kishangarh White", "20", "8x4", "640"),
]
for i, r in enumerate(rows):
    yy = y1 + 74 * (i + 1) - 6
    d.text((180, yy), r[0], font=hand, fill=ink)
    d.text((660, yy), r[1], font=hand, fill=ink)
    d.text((830, yy), r[2], font=hand, fill=ink)
    d.text((1010, yy), r[3], font=hand, fill=ink)
yt = y1 + 74 * 4 + 20
d.line([(960, yt), (1150, yt)], fill=ink, width=3)
d.text((640, yt + 4), "Total", font=hand_s, fill=ink)
d.text((1000, yt), "1590", font=hand, fill=ink)
d.text((180, yt + 160), "Thickness 18 mm  -  Truck RJ 01 GB 4521", font=hand_s, fill=ink)
d.text((700, yt + 300), "Sign: Ramesh", font=hand, fill=ink)
# lighting falloff + skew, on a dark wooden table
arr = np.asarray(paper, dtype=np.float64)
yy, xx = np.mgrid[0:H, 0:W]
light = 1.0 - 0.10 * ((xx - W * 0.35) ** 2 + (yy - H * 0.3) ** 2) / (W * W)
arr = np.clip(arr * light[..., None], 0, 255).astype(np.uint8)
paper = Image.fromarray(arr).rotate(-4, expand=True, resample=Image.BICUBIC, fillcolor=(0, 0, 0, 0))
table = Image.new("RGB", (1400, 1800), (84, 60, 42))
tn = fbm(1400, 1800, 5, 5)
ta = np.asarray(table, dtype=np.float64) * (0.85 + 0.25 * tn[..., None])
table = Image.fromarray(np.clip(ta, 0, 255).astype(np.uint8))
mask = Image.new("L", paper.size, 0)
ImageDraw.Draw(mask).polygon(
    [(0, 0), (paper.size[0], 0), (paper.size[0], paper.size[1]), (0, paper.size[1])], fill=255
)
mask = paper.convert("L").point(lambda v: 255 if v > 8 else 0)
shadow = Image.new("RGB", paper.size, (30, 22, 16))
table.paste(shadow, (110, 130), mask.filter(ImageFilter.GaussianBlur(18)))
table.paste(paper, (80, 90), mask)
table = table.resize((1050, 1350), Image.LANCZOS)
table.save(out / "packing-slip.jpg", quality=90)
print("slip ok")

# ── Owner voice note (macOS say, Indian English voice) ───────────────────────────────
aiff = out / "voice-note.aiff"
subprocess.run(["say", "-v", "Aman", "-o", str(aiff),
                "Saurabh, Sharma Builders and Mehta Constructions are ready. Call them before twelve and fix a showroom visit."], check=True)
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(aiff), "-c:a", "aac", "-b:a", "64k", str(out / "voice-note.m4a")], check=True)
aiff.unlink()
print("voice note ok")
