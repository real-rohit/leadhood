"""Transparent cut-out of the real VentaIQ mark (frontend/public/brand/ventaiq-logo.png).

Only the near-black background that touches the image border is removed (flood fill), with
a soft edge; the mark itself is left as-is.
"""
import sys
from collections import deque

import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB")
a = np.asarray(im).astype(np.int16)
h, w, _ = a.shape
mx = a.max(axis=2)
dark = mx < 34

bg = np.zeros((h, w), bool)
q = deque()
for x in range(w):
    for y in (0, h - 1):
        if dark[y, x] and not bg[y, x]:
            bg[y, x] = True
            q.append((y, x))
for y in range(h):
    for x in (0, w - 1):
        if dark[y, x] and not bg[y, x]:
            bg[y, x] = True
            q.append((y, x))
while q:
    y, x = q.popleft()
    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        ny, nx = y + dy, x + dx
        if 0 <= ny < h and 0 <= nx < w and dark[ny, nx] and not bg[ny, nx]:
            bg[ny, nx] = True
            q.append((ny, nx))

alpha = np.where(bg, np.clip((mx - 6) / 28.0, 0, 1), 1.0)
out = np.dstack([a.astype(np.uint8), (alpha * 255).astype(np.uint8)])
img = Image.fromarray(out, "RGBA")
img = img.crop(img.getbbox())
img.save(dst)
print(dst, img.size)
