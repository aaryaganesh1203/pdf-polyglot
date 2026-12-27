"""Scores the PDFs made by run.js.

    pip install numpy pymupdf pypdfium2
    npm start && python score.py    (takes 10 to 30 minutes)

Results go to out/scores/<language>.json. A language that has one is skipped, so an
interrupted run carries on where it stopped. Delete out/scores to start over.

Look: each line is cut into word-size pieces, taken from a correct drawing of the
same text in the same font. A piece counts as right if the PDF has it in the right
order, at the right height, and at least 95% of its ink matches, give or take one
pixel (font size 40 px).
Extra or missing space between pieces is not punished.

"drawn" forgives small differences, such as a dot placed a little too high. "exact"
also requires that no 3x3 px speck of ink is missing or added.

There are two correct drawings, because good engines differ a little in spacing: one
by MuPDF and one by Windows' own text engine (Uniscribe, only on Windows). Every tool
gets the better of its two results on each line.

Copy: how much of the text comes back when it is copied in Chrome's PDF engine.
100 minus the share of characters that would have to be changed.
"""
import os
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')  # several processes do the work
import ctypes, json, sys, unicodedata
from collections import Counter
from ctypes import wintypes as w
from multiprocessing import Pool
import numpy as np
import pymupdf
import pypdfium2 as pdfium

PASS = 0.95
BLOCK = 3  # pixels
SCALE, SIZE, ROW = 2, 20, 40
BASE = 26 * SCALE  # from the top of a row to its baseline
RTL = {'Arabic', 'Hebrew', 'Persian'}
TOOLS = ['pdf-polyglot', 'pdf-lib', 'cantoo-pdf-lib']
rows = json.load(open('sentences.json', encoding='utf-8'))
for r in rows:  # its place among the sentences of its language
    r['at'] = sum(x['name'] == r['name'] for x in rows[:rows.index(r)])


def trim(ink):
    cols = np.flatnonzero(ink.any(0))
    return ink[:, cols[0]:cols[-1] + 1] if len(cols) else ink[:, :0]


def on_baseline(ink, y):
    """One row of the page, with the baseline where run.js puts it."""
    ink = np.pad(ink, ((ROW * SCALE, ROW * SCALE), (0, 0)))
    top = y + ROW * SCALE - BASE
    return ink[top:top + ROW * SCALE]


def by_mupdf(row):
    page = pymupdf.open().new_page(width=3400, height=ROW * 2)
    fonts = pymupdf.Archive()
    fonts.add(open(row['font'], 'rb').read(), 'f.ttf')
    text = row['text'].replace('&', '&amp;').replace('<', '&lt;')
    page.insert_htmlbox(pymupdf.Rect(0, 0, 3400, ROW * 2),
        f'<p dir="{"rtl" if row["name"] in RTL else "ltr"}" style="font-family:F;font-size:{SIZE}px;margin:0;line-height:2.5;white-space:nowrap">{text}</p>',
        css='@font-face{font-family:F;src:url(f.ttf)}', archive=fonts)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(SCALE, SCALE), colorspace='gray')
    ink = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.stride)[:, :pix.width] < 128
    # Marks can sit off the baseline, so take the height that most of the text shares.
    heights = Counter()
    for block in page.get_text('rawdict')['blocks']:
        for line in block['lines']:
            for span in line['spans']:
                heights.update(round(c['origin'][1], 1) for c in span['chars'])
    return trim(on_baseline(ink, round(heights.most_common(1)[0][0] * SCALE)))


def by_windows(row, expected):
    """Drawn four times too large and scaled down, so that hinting has no effect."""
    big, height = 4, ROW * 2 * SCALE * 4
    width = (expected * 13 // 10 + 400) * big
    gdi = ctypes.WinDLL('gdi32')
    for name, result in dict(CreateCompatibleDC=w.HDC, CreateDIBSection=w.HBITMAP, CreateFontW=w.HFONT, SelectObject=w.HGDIOBJ).items():
        getattr(gdi, name).restype = result
    gdi.SelectObject.argtypes = [w.HDC, w.HGDIOBJ]
    gdi.DeleteObject.argtypes = [w.HGDIOBJ]
    gdi.DeleteDC.argtypes = [w.HDC]
    gdi.CreateDIBSection.argtypes = [w.HDC, ctypes.c_void_p, w.UINT, ctypes.c_void_p, w.HANDLE, w.DWORD]
    gdi.ExtTextOutW.argtypes = [w.HDC, ctypes.c_int, ctypes.c_int, w.UINT, ctypes.c_void_p, w.LPCWSTR, w.UINT, ctypes.c_void_p]
    gdi.SetTextAlign.argtypes = [w.HDC, w.UINT]
    gdi.GetTextFaceW.argtypes = [w.HDC, ctypes.c_int, w.LPWSTR]
    path = os.path.abspath(row['font'])
    face = pymupdf.Font(fontfile=path).name.removesuffix(' Regular')
    if not gdi.AddFontResourceExW(path, 0x10, 0):
        return None
    dc = gdi.CreateCompatibleDC(None)
    header = (ctypes.c_int32 * 10)(40, width, -height, 1 | 32 << 16, 0, 0, 0, 0, 0, 0)
    bits = ctypes.c_void_p()
    bitmap = gdi.CreateDIBSection(dc, header, 0, ctypes.byref(bits), None, 0)
    font = gdi.CreateFontW(-SIZE * SCALE * big, 0, 0, 0, 400, 0, 0, 0, 1, 7, 0, 4, 0, face)
    old = gdi.SelectObject(dc, bitmap), gdi.SelectObject(dc, font)
    used = ctypes.create_unicode_buffer(64)
    gdi.GetTextFaceW(dc, 64, used)
    ctypes.memset(bits, 255, width * height * 4)
    rtl = row['name'] in RTL
    gdi.SetTextAlign(dc, 24 | (256 if rtl else 0))  # on the baseline
    units = len(row['text'].encode('utf-16-le')) // 2
    gdi.ExtTextOutW(dc, 200, height * 5 // 8, 0, None, row['text'], units, None)
    gdi.GdiFlush()
    image = np.frombuffer((ctypes.c_uint8 * (width * height * 4)).from_address(bits.value), np.uint8).reshape(height, width, 4)[:, :, 1]
    small = image.reshape(height // big, big, width // big, big).mean((1, 3))
    for thing in old:
        gdi.SelectObject(dc, thing)
    gdi.DeleteObject(bitmap), gdi.DeleteObject(font), gdi.DeleteDC(dc)
    gdi.RemoveFontResourceExW(path, 0x10, 0)
    if used.value != face:
        raise RuntimeError(f'Windows used {used.value} instead of {face}')
    return trim(on_baseline(small < 128, height * 5 // 8 // big))


def grow(ink):
    p = np.pad(ink, 1)
    return np.any([np.roll(p, (y, x), (0, 1)) for y in (-1, 0, 1) for x in (-1, 0, 1)], 0)[1:-1, 1:-1]


def pieces(ink):
    """Cut at gaps, into pieces at least 1 em wide."""
    em, blank, cuts, start = SIZE * SCALE, ~ink.any(0), [], 0
    x = 0
    while x < len(blank):
        if blank[x]:
            end = x
            while end < len(blank) and blank[end]:
                end += 1
            wide = end - x >= em * 0.15
            if x - start >= (em if wide else em * 4):
                cuts.append((start, x))
                start = end
            x = end
        else:
            x += 1
    if len(blank) - start < em and cuts:
        start = cuts.pop()[0]
    return cuts + [(start, len(blank))]


def speck(ink):
    """Is there a solid BLOCK x BLOCK square of ink?"""
    for axis in (0, 1):
        for _ in range(BLOCK - 1):
            ink = ink & np.roll(ink, -1, axis)
    return bool(ink[:1 - BLOCK, :1 - BLOCK].any())


def matches(drawing, page):
    """The share of the pieces of `drawing` that are on `page`, in order. Both have the same baseline."""
    parts = pieces(drawing)
    if not page.any():
        return 0, 0, len(parts)
    def overlap(ink, part):
        """How many pixels of `part` are in `ink`, for every place to put it."""
        width = part.shape[1]
        ink = np.pad(ink, ((0, 0), (0, width))).astype(np.float32)
        table = ink.T @ part.astype(np.float32)
        return sum(table[j:j + page.shape[1], j] for j in range(width))

    grown = grow(page)
    columns = np.concatenate([[0], np.cumsum(page.sum(0))])
    x = np.arange(page.shape[1])
    def place(ends, places, width):
        """ends[k] is the leftmost place where k pieces in order can end. Add one more piece."""
        for k in range(len(ends) - 1, -1, -1):
            ok = places[places >= ends[k] - 3]
            if len(ok):
                end = ok[0] + width
                if k + 1 == len(ends):
                    ends.append(end)
                else:
                    ends[k + 1] = min(ends[k + 1], end)

    loose, exact = [-10], [-10]
    for a, b in parts:
        part = drawing[:, a:b]
        # Where in the page does this piece fit? Both ways: ink that should be there is, and no other ink is.
        seen = overlap(grown, part) / part.sum()
        wide = np.pad(part, ((0, 0), (1, 1)))
        inside = columns[np.minimum(x + b - a, len(x))] - columns[x]
        true = overlap(np.pad(page, ((0, 0), (1, 0)))[:, :-1], grow(wide)) / np.maximum(inside, 1)
        true = np.minimum(true, 1)
        places = np.flatnonzero(2 * seen * true / np.maximum(seen + true, 1e-9) >= PASS)
        place(loose, places, b - a)
        # Exact: a single missing or moved dot is too little ink to change the share above,
        # so there must also be no solid speck of ink that is in only one of the two.
        near = grow(wide)[:, 1:-1]
        room = np.pad(page, ((0, 0), (0, b - a)))
        around = np.pad(grown, ((0, 0), (0, b - a)))
        clean = [p for p in places
                 if not speck(part & ~around[:, p:p + b - a]) and not speck(room[:, p:p + b - a] & ~near)]
        place(exact, np.array(clean, int), b - a)
    return len(loose) - 1, len(exact) - 1, len(parts)


def copied(text, wanted):
    clean = lambda t: ' '.join(''.join(c for c in unicodedata.normalize('NFC', t) if unicodedata.category(c) not in ('Cf', 'Cc') or c in '\r\n').split())
    a, b = clean(text), clean(wanted)
    last = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        now = [i]
        for j, y in enumerate(b, 1):
            now.append(min(last[j] + 1, now[-1] + 1, last[j - 1] + (x != y)))
        last = now
    return max(0, 1 - last[-1] / len(b))


def score(row):
    drawings = {'mupdf': by_mupdf(row)}
    if sys.platform == 'win32' and (d := by_windows(row, drawings['mupdf'].shape[1])) is not None:
        drawings['windows'] = d
    entry = {'at': row['at'], 'tools': {}}
    if len(drawings) == 2:  # how much two correct engines differ
        entry['agree'] = matches(drawings['windows'], drawings['mupdf'])
    for tool in TOOLS:
        page = pdfium.PdfDocument(f'out/{tool}/sentences/{row["name"]}.pdf')[0]
        high = page.get_height() - row['at'] * ROW - 4
        line = page.render(scale=SCALE, grayscale=True, crop=(0, high - ROW, 0, page.get_height() - high)).to_numpy()
        line = line.reshape(line.shape[0], line.shape[1], -1)[:, :, 0] < 128
        assert line.shape[0] == ROW * SCALE
        line = np.pad(trim(line), ((0, 0), (4, 4)))
        text = page.get_textpage().get_text_bounded(0, high - ROW, 3400, high)
        entry['tools'][tool] = {
            'look': {n: matches(d, line) for n, d in drawings.items()},
            'copy': copied(text, row['text']),
        }
    return entry


def look(result, exact=False):
    """The better of the two comparisons."""
    return max(counts[exact] / counts[2] for counts in result['look'].values())


def down(shares):
    """A percentage with one decimal, rounded down so that 99.96 never shows as 100."""
    return int(float(np.mean(shares)) * 1000 + 1e-6) / 10


def summary(entries):
    out = {}
    for tool in TOOLS:
        mine = [e['tools'][tool] for e in entries]
        out[tool] = {
            'drawn': down([look(r) for r in mine]),
            'exact': down([look(r, exact=True) for r in mine]),
            'copied': down([r['copy'] for r in mine]),
            'perfect': sum(look(r) == 1 for r in mine),
            'lines': len(mine),
        }
    return out


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    os.makedirs('out/scores', exist_ok=True)
    names = list(dict.fromkeys(r['name'] for r in rows))
    with Pool(int(os.environ.get('WORKERS', 3))) as pool:
        for name in names:
            path = f'out/scores/{name}.json'
            if not os.path.exists(path):
                entries = pool.map(score, [r for r in rows if r['name'] == name], chunksize=1)
                json.dump(entries, open(path, 'w'))
            found = summary(json.load(open(path)))
            print(name, '  '.join(f'{t} {v["drawn"]}% copy {v["copied"]}%' for t, v in found.items()), flush=True)

    everything = {name: json.load(open(f'out/scores/{name}.json')) for name in names}
    report = {
        'sentences': len(rows),
        'overall': summary([e for entries in everything.values() for e in entries]),
        'languages': {name: summary(entries) for name, entries in everything.items()},
    }
    json.dump(report, open('results.json', 'w'), indent=1)
    print(json.dumps(report['overall']))
