"""Web-ready product imagery for the homepage, cut from the real captures in
marketing/launch-video/assets/screens (2x web, 3x mobile). The *-ai / *-nav captures scroll a panel so these fixed rects stay valid.
Writes WebP to frontend/public/marketing/.

  python3 marketing/site-redesign/tools/make_assets.py                      # every asset
  python3 marketing/site-redesign/tools/make_assets.py crop-modules crop-ai-controls   # only these

Pass one or more output names (without .webp) to re-encode only those files, so the existing
assets are not touched. Unknown names are an error.
"""
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "marketing/launch-video/assets/screens"
OUT = ROOT / "frontend/public/marketing"
OUT.mkdir(parents=True, exist_ok=True)

# name: (capture, (x, y, w, h) in 1920x1080 CSS px, output width)
WEB = {
    "app-inbox": ("inbox-overview", (0, 0, 1920, 1080), 2400),
    "app-handoff": ("chat-handoff", (0, 0, 1920, 1080), 2400),
    "app-panes": ("inbox-overview", (452, 101, 1286, 958), 2200),
    "crop-chat": ("inbox-overview", (772, 101, 636, 530), 1272),
    "crop-list": ("inbox-overview", (452, 101, 320, 780), 640),
    "crop-ai-panel": ("inbox-overview-ai", (1408, 507, 330, 430), 660),
    "crop-ai-panel-before": ("chat-autoreply-ai", (1408, 461, 330, 430), 660),
    "crop-followup": ("followup-filled", (740, 225, 440, 630), 880),
    "crop-toasts": ("followup-saved", (1460, 919, 448, 149), 896),
    "crop-handoff-chat": ("chat-handoff", (772, 101, 636, 600), 1272),
    # sidebar: Broadcasts -> Catalogues (536x860); the -nav shot scrolls the sidebar so Broadcasts sits at y 650
    "crop-modules": ("inbox-overview-nav", (0, 650, 268, 430), 536),
    # AI panel top: Call/Copy, status, Stage/Priority, Assigned, "Replying · Pause", chat labels (660x620)
    "crop-ai-controls": ("inbox-overview", (1408, 101, 330, 310), 660),
}
MOBILE = ("mobile-chat", "mobile-inbox")

wanted = set(sys.argv[1:])
unknown = wanted - set(WEB) - set(MOBILE)
if unknown:
    sys.exit(f"unknown asset name(s): {', '.join(sorted(unknown))}")


def selected(name: str) -> bool:
    return not wanted or name in wanted


for name, (shot, (x, y, w, h), ow) in WEB.items():
    if not selected(name):
        continue
    im = Image.open(SRC / "web" / f"{shot}.png").convert("RGB")
    d = im.width / 1920
    c = im.crop((int(x * d), int(y * d), int((x + w) * d), int((y + h) * d)))
    if c.width > ow:
        c = c.resize((ow, round(c.height * ow / c.width)), Image.LANCZOS)
    c.save(OUT / f"{name}.webp", "WEBP", quality=86, method=6)
    print(f"{name}.webp {c.size}")

for name in MOBILE:
    if not selected(name):
        continue
    im = Image.open(SRC / "mobile" / f"{name}.png").convert("RGB")
    im = im.resize((900, round(im.height * 900 / im.width)), Image.LANCZOS)
    im.save(OUT / f"{name}.webp", "WEBP", quality=86, method=6)
    print(f"{name}.webp {im.size}")
