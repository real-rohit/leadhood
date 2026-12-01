"""Contact sheet: one rendered frame per beat, labelled.

  node render/render.mjs stills <times from BEATS> <dir> --scale 0.5 --jpg
  python3 render/contact_sheet.py --times        # prints the times
  python3 render/contact_sheet.py <dir> output/VentaIQ_AI_Agent_contact_sheet.png
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BEATS = [
    (3.5, "1 · Hook", "Your team's AI co-pilot."),
    (11.5, "2 · Morning Edition", "Boss's instruction with voice note"),
    (15.5, "2 · Morning Edition", "Today's plan timeline"),
    (21.8, "2 · Same on the phone", "Flutter app, real widgets"),
    (26.0, "3 · Live thinking", "Steps stream in live"),
    (33.0, "4 · One lead at a time", "Why now + Hot pill"),
    (37.5, "4 · Pre-call brief", "Call popup, outcome tapped"),
    (40.8, "4 · Saved", "Call saved · follow-up tomorrow 11:00"),
    (44.5, "5 · Autopilot", "7 prepared actions"),
    (48.5, "5 · Hinglish drafts", "Editable before approval"),
    (52.6, "5 · Approve all", "Progress + celebration"),
    (57.5, "6 · Smart reply draft", "Customer's language"),
    (60.8, "6 · Product picker", "3 designs preselected"),
    (62.5, "7 · Slip photo", "Camera sheet"),
    (65.5, "7 · Filled form", "Rows read from the slip"),
    (73.3, "8 · Owner command", "Confirm card with names"),
    (78.0, "8 · Instructions", "Voice note, seen / done"),
    (85.8, "8 · Agent Watch", "Focus cards + escalation ladder"),
    (87.8, "8 · Team board", "Who is behind"),
    (89.8, "8 · Impact", "Before vs after"),
    (96.5, "9 · Close", "Off by default · ₹0.25 per turn"),
]

if __name__ == "__main__" and sys.argv[1] == "--times":
    print(",".join(str(t) for t, _, _ in BEATS))
elif __name__ == "__main__":
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    fonts = Path(__file__).resolve().parents[2] / "launch-video" / "assets" / "fonts"
    F = lambda s: ImageFont.truetype(str(fonts / "Manrope-700.ttf"), s)
    G = lambda s: ImageFont.truetype(str(fonts / "Manrope-500.ttf"), s)
    TW, TH, COLS, PAD, CAP = 640, 360, 3, 28, 74
    rows = (len(BEATS) + COLS - 1) // COLS
    sheet = Image.new("RGB", (PAD + COLS * (TW + PAD), 120 + rows * (TH + CAP + PAD)), (241, 238, 231))
    d = ImageDraw.Draw(sheet)
    d.text((PAD, 36), "VentaIQ AI Agent — product film · one frame per beat", font=F(40), fill=(22, 32, 63))
    for i, (t, beat, note) in enumerate(BEATS):
        r, c = divmod(i, COLS)
        x, y = PAD + c * (TW + PAD), 120 + r * (TH + CAP + PAD)
        f = src / f"t{t:06.2f}.jpg"
        im = Image.open(f).convert("RGB").resize((TW, TH), Image.LANCZOS)
        sheet.paste(im, (x, y))
        d.text((x, y + TH + 10), f"{t:5.1f}s  {beat}", font=F(24), fill=(169, 123, 38))
        d.text((x, y + TH + 42), note, font=G(21), fill=(94, 101, 123))
    sheet.save(out, optimize=True)
    print(out, sheet.size)
    print(",".join(str(t) for t, _, _ in BEATS))
