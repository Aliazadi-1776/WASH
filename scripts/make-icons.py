#!/usr/bin/env python3
"""Build the exact _W pixel mark as SVG, PNG and ICO using only the stdlib."""
from pathlib import Path
import struct
import zlib

root = Path(__file__).resolve().parent.parent / 'assets'
root.mkdir(exist_ok=True)
rects = []


def rect(x, y, w, h, color):
    rects.append((x, y, w, h, color))


# All coordinates lie on a 32px grid, including the stepped terminal corners.
rect(4, 4, 24, 24, '#435462')
rect(2, 6, 28, 20, '#435462')
rect(4, 6, 24, 20, '#101820')
rect(4, 6, 24, 5, '#1c2a34')
rect(6, 7, 2, 2, '#ffb454')
rect(10, 7, 2, 2, '#5a6e7e')
rect(14, 7, 2, 2, '#5a6e7e')
rect(6, 13, 20, 11, '#0b1117')
rect(7, 21, 6, 2, '#ffb454')  # _
for y, row in enumerate(['1000001', '1000001', '1000001', '1001001',
                         '1001001', '1010101', '0100010']):
    for x, value in enumerate(row):
        if value == '1':
            rect(16 + x, 15 + y, 1, 1, '#ffb454')

svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 32 32" shape-rendering="crispEdges" role="img" aria-labelledby="title">',
       '<title id="title">WASH pixel terminal with _W prompt</title>']
svg += [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{c}"/>'
        for x, y, w, h, c in rects]
(root / 'wash.svg').write_text('\n'.join(svg) + '\n</svg>\n')


def chunk(name, data):
    return struct.pack('>I', len(data)) + name + data + struct.pack('>I', zlib.crc32(name + data))


def rgba_pixels(size):
    pixels = bytearray(size * size * 4)
    for x, y, w, h, color in rects:
        rgba = bytes.fromhex(color[1:]) + b'\xff'
        for py in range(y * size // 32, (y + h) * size // 32):
            for px in range(x * size // 32, (x + w) * size // 32):
                offset = (py * size + px) * 4
                pixels[offset:offset + 4] = rgba
    return pixels


def png(size):
    pixels = rgba_pixels(size)
    rows = b''.join(b'\0' + pixels[y * size * 4:(y + 1) * size * 4] for y in range(size))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))


def dib(size):
    # Small Windows icons use a bottom-up BGRA DIB and DWORD-aligned AND mask.
    # This also supports .NET Framework's Icon.ToBitmap; retain PNG at 256px.
    pixels = rgba_pixels(size)
    xor = bytearray()
    stride = ((size + 31) // 32) * 4
    mask = bytearray(stride * size)
    for row, y in enumerate(range(size - 1, -1, -1)):
        for x in range(size):
            r, g, b, a = pixels[(y * size + x) * 4:(y * size + x + 1) * 4]
            xor += bytes((b, g, r, a))
            if not a:
                mask[row * stride + x // 8] |= 1 << (7 - x % 8)
    header = struct.pack('<IiiHHIIiiII', 40, size, size * 2, 1, 32, 0,
                         len(xor) + len(mask), 0, 0, 0, 0)
    return header + xor + mask


images = []
for size in (32, 48, 64, 128, 256, 512):
    data = png(size)
    (root / f'wash-{size}.png').write_bytes(data)
for size in (16, 32, 48, 64, 128, 256):
    images.append((size, png(size) if size == 256 else dib(size)))
offset = 6 + 16 * len(images)
entries = []
for size, data in images:
    entries.append(struct.pack('<BBBBHHII', size % 256, size % 256, 0, 0, 1, 32, len(data), offset))
    offset += len(data)
(root / 'wash.ico').write_bytes(struct.pack('<HHH', 0, 1, len(images))
                               + b''.join(entries) + b''.join(data for _, data in images))
print(f'Built SVG, six PNG sizes and Windows ICO in {root}')
