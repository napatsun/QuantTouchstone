"""Make the three derived font files of the design. Needs fonttools and brotli.

usage: python make_fonts.py <@fontsource-variable/source-serif-4/files> <@fontsource/line-seed-sans-th/files> <out>

qt-display.woff2        Source Serif 4 fixed at opsz 60, wght 480. Renamed: "Source" is a reserved font name.
qt-figures-400/700.woff2  The ten digits of LINE Seed Sans TH, all as wide as the widest one, for tables.
"""

import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer


def rename(font: TTFont, family: str, style: str) -> None:
    full = f"{family} {style}"
    names = {1: family, 2: style, 3: full, 4: full, 6: full.replace(" ", "")}
    table = font["name"]
    table.names = [n for n in table.names if n.nameID in (0, 5, 13, 14, *names)]
    for record in table.names:
        record.string = names.get(record.nameID, record.string)


def save(font: TTFont, path: Path) -> None:
    font.flavor = "woff2"
    font.save(path)


serif, seed, out = map(Path, sys.argv[1:4])
out.mkdir(parents=True, exist_ok=True)

display = TTFont(serif / "source-serif-4-latin-standard-normal.woff2")
display = instancer.instantiateVariableFont(display, {"opsz": 60, "wght": 480})
options = subset.Options()
options.layout_features = ["kern", "liga"]
options.name_IDs = ["*"]
cut = subset.Subsetter(options)
cut.populate(unicodes=[*range(0x20, 0x7F), 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026])
cut.subset(display)
rename(display, "QT Display", "Regular")
save(display, out / "qt-display.woff2")

for weight, style in ((400, "Regular"), (700, "Bold")):
    font = TTFont(seed / f"line-seed-sans-th-latin-{weight}-normal.woff2")
    options = subset.Options()
    options.layout_features = []
    options.name_IDs = ["*"]
    cut = subset.Subsetter(options)
    cut.populate(text="0123456789")
    cut.subset(font)
    names = [font.getBestCmap()[ord(digit)] for digit in "0123456789"]
    widest = max(font["hmtx"][name][0] for name in names)
    for name in names:
        width, left = font["hmtx"][name]
        shift = (widest - width) // 2
        glyph = font["glyf"][name]
        assert not glyph.isComposite()
        glyph.coordinates.translate((shift, 0))
        glyph.recalcBounds(font["glyf"])
        font["hmtx"][name] = (widest, left + shift)
    rename(font, "QT Figures", style)
    save(font, out / f"qt-figures-{weight}.woff2")
