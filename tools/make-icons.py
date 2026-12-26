#!/usr/bin/env python3
"""Generates simple WebCAD 3D launcher icons (PNG) without external libraries."""
import os, struct, zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}

# isometric cube polygons (normalized 0..1), back-to-front
TOP = [(0.50, 0.13), (0.87, 0.33), (0.50, 0.53), (0.13, 0.33)]
LEFT = [(0.13, 0.33), (0.50, 0.53), (0.50, 0.88), (0.13, 0.68)]
RIGHT = [(0.87, 0.33), (0.50, 0.53), (0.50, 0.88), (0.87, 0.68)]

def inside_poly(x, y, poly):
    c = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]; xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi):
            c = not c
        j = i
    return c

def rounded_rect(x, y, r):
    if x < r and y < r:
        return (x - r) ** 2 + (y - r) ** 2 <= r * r
    if x > 1 - r and y < r:
        return (x - (1 - r)) ** 2 + (y - r) ** 2 <= r * r
    if x < r and y > 1 - r:
        return (x - r) ** 2 + (y - (1 - r)) ** 2 <= r * r
    if x > 1 - r and y > 1 - r:
        return (x - (1 - r)) ** 2 + (y - (1 - r)) ** 2 <= r * r
    return True

def shade(x, y):
    # returns (r,g,b,a) float 0..255 / alpha 0..1
    if not rounded_rect(x, y, 0.20):
        return (0, 0, 0, 0.0)
    bg = (20, 26, 36)
    if inside_poly(x, y, RIGHT):
        return (226, 126, 32, 1.0)
    if inside_poly(x, y, LEFT):
        return (196, 100, 22, 1.0)
    if inside_poly(x, y, TOP):
        return (255, 176, 85, 1.0)
    # subtle border/glow
    return (bg[0], bg[1], bg[2], 1.0)

def make_png(size):
    ss = 3
    rows = []
    for py in range(size):
        row = bytearray()
        for px in range(size):
            r = g = b = a = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    x = (px + (sx + 0.5) / ss) / size
                    y = (py + (sy + 0.5) / ss) / size
                    c = shade(x, y)
                    r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3]
            n = ss * ss
            if a > 0:
                row += bytes((int(r / a + 0.5), int(g / a + 0.5), int(b / a + 0.5), int(a / n * 255 + 0.5)))
            else:
                row += bytes((0, 0, 0, 0))
        rows.append(b'\x00' + bytes(row))
    raw = b''.join(rows)
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')

for density, size in SIZES.items():
    d = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'mipmap-' + density)
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, 'ic_launcher.png'), 'wb') as f:
        f.write(make_png(size))
    print('icon', density, size)
