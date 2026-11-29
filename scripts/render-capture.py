"""Render a native OpenTUI captured framebuffer using local monospace fonts."""
import json
from pathlib import Path
import sys
from PIL import Image, ImageDraw, ImageFont

source = Path(sys.argv[1])
frame = json.loads(source.read_text())
font_dir = Path('/usr/share/fonts/truetype/dejavu')
regular = ImageFont.truetype(str(font_dir / 'DejaVuSansMono.ttf'), 18)
bold = ImageFont.truetype(str(font_dir / 'DejaVuSansMono-Bold.ttf'), 18)
cell_width, cell_height, margin = 11, 25, 18
image = Image.new('RGB', (frame['cols'] * cell_width + 2 * margin, frame['rows'] * cell_height + 2 * margin), '#0b0d10')
draw = ImageDraw.Draw(image)


def rgb(color):
    return tuple(color['buffer'][str(i)] for i in range(3))


for row, line in enumerate(frame['lines']):
    column = 0
    for span in line['spans']:
        x, y = margin + column * cell_width, margin + row * cell_height
        draw.rectangle((x, y, x + span['width'] * cell_width - 1, y + cell_height - 1), fill=rgb(span['bg']))
        draw.text((x, y + 1), span['text'], font=bold if span['attributes'] & 1 else regular, fill=rgb(span['fg']))
        column += span['width']
destination = source.with_suffix('.png')
image.save(destination)
print(destination)
