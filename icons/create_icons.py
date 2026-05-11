"""Generate PNG icons for the extension. Run: python create_icons.py"""
import struct, zlib, math

def make_png(size):
    # Create RGBA pixel data
    pixels = []
    cx, cy, r = size/2, size/2, size/2
    corner_r = size * 0.22

    for y in range(size):
        row = []
        for x in range(size):
            # Rounded rectangle check
            dx = max(abs(x - cx) - (r - corner_r), 0)
            dy = max(abs(y - cy) - (r - corner_r), 0)
            dist = math.sqrt(dx*dx + dy*dy)
            in_rect = dist <= corner_r

            if in_rect:
                # Facebook blue background
                row += [24, 119, 242, 255]
            else:
                row += [0, 0, 0, 0]
        pixels.append(row)

    # Draw "f" letter in white
    f_x = int(size * 0.55)
    f_y_top = int(size * 0.18)
    f_y_bot = int(size * 0.85)
    stroke = max(1, size // 12)
    serif_w = int(size * 0.25)
    cross_y = int(size * 0.48)
    cross_w = int(size * 0.22)

    for y in range(size):
        for x in range(size):
            # Vertical stem
            if f_x - stroke <= x <= f_x + stroke and f_y_top <= y <= f_y_bot:
                if len(pixels[y]) > (x*4+3) and pixels[y][x*4+3] == 255:
                    pixels[y][x*4:x*4+4] = [255, 255, 255, 255]
            # Top serif (arc)
            if f_y_top <= y <= f_y_top + int(size*0.22):
                if f_x - stroke <= x <= f_x + serif_w and abs(y - (f_y_top + int(size*0.22))) <= stroke:
                    if len(pixels[y]) > (x*4+3) and pixels[y][x*4+3] == 255:
                        pixels[y][x*4:x*4+4] = [255, 255, 255, 255]
            # Middle crossbar
            if cross_y - stroke <= y <= cross_y + stroke:
                if f_x - stroke <= x <= f_x + cross_w:
                    if len(pixels[y]) > (x*4+3) and pixels[y][x*4+3] == 255:
                        pixels[y][x*4:x*4+4] = [255, 255, 255, 255]

    # Encode as PNG
    def chunk(name, data):
        c = name + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xffffffff)

    raw_data = b''
    for row in pixels:
        raw_data += b'\x00' + bytes(row)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    idat = zlib.compress(raw_data)

    png = (
        b'\x89PNG\r\n\x1a\n' +
        chunk(b'IHDR', ihdr) +
        chunk(b'IDAT', idat) +
        chunk(b'IEND', b'')
    )
    return png

import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))

for size in [16, 32, 48, 128]:
    data = make_png(size)
    fname = f'icon{size}.png'
    with open(fname, 'wb') as f:
        f.write(data)
    print(f'Created {fname} ({size}x{size})')

print('Done!')
