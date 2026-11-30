"""Builds the storyboard contact sheet: one rendered frame per beat with v1→v2 scores.

  python3 render/contact_sheet.py <stills_dir> docs/contact-sheet/scores.json docs/contact-sheet/contact-sheet.png
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

stills, scores_path, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
fonts = Path(__file__).resolve().parent.parent / "assets" / "fonts"
F = lambda w, s: ImageFont.truetype(str(fonts / f"Manrope-{w}.ttf"), s)
D = lambda w, s: ImageFont.truetype(str(fonts / f"Sora-{w}.ttf"), s)

data = json.loads(scores_path.read_text())
frames = data["frames"]
crit = data["criteria"]
TW, TH = 760, 428
COLS = 2
PAD = 36
CAP = 250
rows = (len(frames) + COLS - 1) // COLS
W = PAD + COLS * (TW + PAD)
H = 200 + rows * (TH + CAP + PAD) + PAD
sheet = Image.new("RGB", (W, H), (2, 6, 23))
d = ImageDraw.Draw(sheet)
GOLD, TEXT, MUTED, RED, GREEN = (212, 175, 55), (241, 245, 249), (148, 163, 184), (248, 113, 113), (74, 222, 128)
d.text((PAD, 44), "VentaIQ launch film — storyboard contact sheet", font=D(700, 40), fill=TEXT)
d.text((PAD, 104), "One rendered frame per beat · scored 1–10 · v1 → v2 after fixing the three lowest frames (and every defect found on the way)",
       font=F(500, 22), fill=MUTED)
d.text((PAD, 138), "Criteria: " + " · ".join(f"{i+1} {c}" for i, c in enumerate(crit)), font=F(600, 20), fill=GOLD)

v1_avgs = sorted((sum(f["v1"]) / 6, i) for i, f in enumerate(frames))
lowest = {i for _, i in v1_avgs[:3]}
for i, f in enumerate(frames):
    r, c = divmod(i, COLS)
    x = PAD + c * (TW + PAD)
    y = 200 + r * (TH + CAP + PAD)
    name = f"t{f['t']:05.2f}.png"
    im = Image.open(stills / name).convert("RGB").resize((TW, TH), Image.LANCZOS)
    sheet.paste(im, (x, y))
    if i in lowest:
        d.rectangle([x - 3, y - 3, x + TW + 2, y + TH + 2], outline=RED, width=3)
    yy = y + TH + 14
    d.text((x, yy), f"{f['t']:.2f}s", font=F(800, 22), fill=GOLD)
    d.text((x + 86, yy - 2), f["beat"], font=D(700, 24), fill=TEXT)
    d.text((x, yy + 36), f["note"], font=F(500, 18), fill=MUTED)
    a1, a2 = sum(f["v1"]) / 6, sum(f["v2"]) / 6
    d.text((x, yy + 70), "v1  " + "  ".join(str(v) for v in f["v1"]) + f"   avg {a1:.1f}", font=F(700, 20), fill=RED if i in lowest else MUTED)
    d.text((x, yy + 100), "v2  " + "  ".join(str(v) for v in f["v2"]) + f"   avg {a2:.1f}", font=F(700, 20), fill=GREEN)
    if f.get("v1_issue"):
        d.text((x, yy + 134), "Issue: " + f["v1_issue"], font=F(500, 17), fill=(203, 213, 225))
    if f.get("fix") and f["fix"] != "—":
        d.text((x, yy + 162), "Fix: " + f["fix"], font=F(500, 17), fill=(203, 213, 225))
    if i in lowest:
        d.text((x + TW - 220, yy), "THREE LOWEST (v1)", font=F(800, 18), fill=RED)
sheet.save(out, optimize=True)
print(out, sheet.size, "lowest v1:", [frames[i]["beat"] for i in sorted(lowest)])
