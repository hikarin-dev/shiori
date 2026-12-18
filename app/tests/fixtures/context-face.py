# (run: python context-face.py context-face.ttf; needs fontTools)
# A tiny face of its own for the tests: capitals as blocks, each its own shape; an I after a D takes serifs
# (contextual alternates, calt), "AV" kerned (GPOS kern). Built with fontTools.
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
import sys
letters = [chr(c) for c in range(ord('A'), ord('Z') + 1)]
names = ['.notdef', 'space'] + letters + ['I.alt']
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder(names)
fb.setupCharacterMap({32: 'space', **{ord(c): c for c in letters}})
def rect(p, x0, y0, x1, y1):
    p.moveTo((x0, y0)); p.lineTo((x0, y1)); p.lineTo((x1, y1)); p.lineTo((x1, y0)); p.closePath()
glyphs, adv = {}, {}
def make(name, draw, w):
    p = TTGlyphPen(None); draw(p); glyphs[name] = p.glyph(); adv[name] = (w, 0)
make('.notdef', lambda p: rect(p, 50, 0, 450, 700), 500)
make('space', lambda p: None, 300)
for k, c in enumerate(letters):
    w = 420 + (k % 7) * 40
    def d(p, k=k, w=w):
        rect(p, 40, 0, w - 40, 700)                          # the block
        rect(p, 40 + (k % 5) * 50, 700, 140 + (k % 5) * 50, 720 + (k % 3) * 40)   # its own tab on top
    make(c, d, w)
def ialt(p):
    rect(p, 140, 0, 300, 700); rect(p, 40, 640, 400, 720); rect(p, 40, 0, 400, 80)   # an I with serifs
make('I.alt', ialt, 440)
fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics(adv)
fb.setupHorizontalHeader(ascent=900, descent=-200)
fb.setupNameTable({'familyName': 'Shiori Test Context', 'styleName': 'Regular'})
fb.setupOS2(sTypoAscender=900, sTypoDescender=-200, usWinAscent=900, usWinDescent=200, usWeightClass=400, fsSelection=0x40)
fb.setupPost()
addOpenTypeFeaturesFromString(fb.font, """
languagesystem DFLT dflt; languagesystem latn dflt;
feature calt { sub D I' by I.alt; } calt;
feature kern { pos A V -120; } kern;
""")
fb.save(sys.argv[1])
