# splice.py <file> <begin-marker-substring> <end-marker-substring> <content-file>: replace the lines between the markers.
import sys
f, b, e, c = sys.argv[1:5]
lines = open(f).read().split('\n')
i = next(k for k, l in enumerate(lines) if b in l); j = next(k for k, l in enumerate(lines) if e in l and k > i)
new = [l for l in open(c).read().split('\n') if l.strip()]
open(f, 'w').write('\n'.join(lines[:i + 1] + new + lines[j:]))
print(f, len(new), 'lines')
