"""Generate self-contained outlines: python build-cards.py Inter.ttf Inter-Italic.ttf."""
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

from fontTools.misc.transform import Transform
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).parent
SOURCE_WIDTH = 6.9512024
SOURCE_HEIGHT = 23.408001
PAD_X = (7 - SOURCE_WIDTH) / 2
PAD_Y = (24 - SOURCE_HEIGHT) / 2
FONTS = {style: Path(file) for style, file in zip(('normal', 'italic'), sys.argv[1:])}


@lru_cache(maxsize=None)
def font_instance(style, weight):
    font = TTFont(FONTS[style])
    return instantiateVariableFont(font, {'opsz': 14, 'wght': weight}, inplace=True)


def walk(node, inherited, transform):
    attrs = {**inherited, **node.attrib}
    attrs.update(item.strip().split(':', 1) for item in node.get('style', '').split(';') if ':' in item)
    if attrs.get('display') == 'none' or attrs.get('visibility') == 'hidden':
        return
    original = node.get('transform')
    if original:
        match = re.fullmatch(r'(scale|translate)\(([^)]+)\)', original)
        kind, values = match.groups()
        x, y = map(float, re.split(r'[, ]+', values))
        transform = getattr(transform, kind)(x, y)
    tag = node.tag.rsplit('}', 1)[-1]
    if tag in ('svg', 'g', 'text'):
        for child in node:
            yield from walk(child, attrs, transform)
    if tag in ('rect', 'tspan'):
        yield tag, node, attrs, transform


def make_card(symbol):
    root = ET.parse(ROOT / 'originals' / f'{symbol}.svg').getroot()
    backgrounds = []
    for tag, node, attrs, transform in walk(root, {}, Transform().translate(PAD_X, PAD_Y)):
        fill = attrs.get('fill', '#000000').lower()
        opacity = float(attrs.get('fill-opacity', '1'))
        if tag == 'rect':
            _, low = transform.transformPoint((float(attrs['x']), float(attrs['y'])))
            _, high = transform.transformPoint((float(attrs['x']), float(attrs['y']) + float(attrs['height'])))
            backgrounds.append({'y': low, 'height': high - low, 'fill': fill, 'opacity': opacity})
            continue
        label = node.text.strip()
        assert label == ('O' if symbol == '0' else symbol) and attrs['font-family'].lower() == 'inter'
        font = font_instance(attrs.get('font-style', 'normal'), int(attrs.get('font-weight', '400')))
        glyphs = font.getGlyphSet()
        glyph = glyphs[font.getBestCmap()[ord(label)]]
        scale = float(attrs['font-size'].removesuffix('px')) / font['head'].unitsPerEm
        assert attrs['text-anchor'] == 'middle'
        matrix = transform.translate(float(attrs['x']) - glyph.width * scale / 2, float(attrs['y'])).scale(scale, -scale)
        path, bounds = SVGPathPen(glyphs), BoundsPen(glyphs)
        for pen in (path, bounds):
            glyph.draw(TransformPen(pen, matrix))
        foreground = {'path': path.getCommands(), 'bounds': bounds.bounds, 'fill': fill, 'opacity': opacity}
    return {'backgrounds': backgrounds, **foreground}


cards = {symbol: make_card(symbol) for symbol in '0123456789XY'}
source = {style: hashlib.sha256(file.read_bytes()).hexdigest() for style, file in FONTS.items()}
(ROOT / 'outlines.json').write_text(json.dumps({'width': 7, 'height': 24, 'fonts': source, 'cards': cards},
                                               separators=(',', ':')) + '\n')
