"""Renders the ShiftGuard icon (a shield with a check) to PNG without third-party libraries.

Usage: python3 scripts/render-icon.py images/icon.png 128
"""
import math
import struct
import sys
import zlib


def shield(size):
    """Shield outline as a polygon, in pixel coordinates."""
    s = size / 128.0
    pts = [(64, 10), (108, 26), (108, 60)]
    # Curved lower sides down to the tip.
    for i in range(1, 21):
        t = i / 20.0
        pts.append((108 - 44 * t, 60 + 58 * math.sin(t * math.pi / 2)))
    for i in range(1, 20):
        t = i / 20.0
        pts.append((64 - 44 * t, 118 - 58 * (1 - math.cos(t * math.pi / 2))))
    pts += [(20, 60), (20, 26)]
    return [(x * s, y * s) for x, y in pts]


def inside(poly, x, y):
    result = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            result = not result
        j = i
    return result


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def render(size):
    poly = shield(size)
    s = size / 128.0
    check = [(42 * s, 64 * s), (58 * s, 80 * s), (88 * s, 46 * s)]
    width = 7.5 * s
    top, bottom = (0x12, 0x5E, 0xC9), (0x0B, 0x9E, 0x8A)
    n = 4  # supersampling
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            cover = mark = 0
            for sy in range(n):
                for sx in range(n):
                    px, py = x + (sx + 0.5) / n, y + (sy + 0.5) / n
                    if inside(poly, px, py):
                        cover += 1
                        d = min(
                            seg_dist(px, py, *check[0], *check[1]),
                            seg_dist(px, py, *check[1], *check[2]),
                        )
                        if d <= width:
                            mark += 1
            a = cover / (n * n)
            m = mark / max(cover, 1)
            t = y / size
            base = [top[i] + (bottom[i] - top[i]) * t for i in range(3)]
            rgb = [round(base[i] * (1 - m) + 255 * m) for i in range(3)]
            row += bytes(rgb + [round(255 * a)])
        rows.append(bytes(row))
    return b"".join(rows)


def png(path, size):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    raw = render(size)
    data = b"\x89PNG\r\n\x1a\n"
    data += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    data += chunk(b"IDAT", zlib.compress(raw, 9))
    data += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(data)


if __name__ == "__main__":
    png(sys.argv[1], int(sys.argv[2]))
