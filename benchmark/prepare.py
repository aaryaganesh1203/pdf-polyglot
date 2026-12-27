"""Writes sentences.json: 40 sentences for each of the 30 languages.

    python prepare.py <folder with the full Noto fonts>

The text is the Universal Declaration of Human Rights, from
https://github.com/eric-muller/udhr. Rule: preamble and articles in order, split into
sentences; a sentence over 120 characters is split at commas and then at spaces. The
first 40 pieces of at least 10 characters that the font fully covers are used.
"""
import json, os, re, sys, urllib.request, xml.etree.ElementTree as X
from fontTools import subset
from fontTools.ttLib import TTFont

COMMIT = 'e6a1b6f8cb048fba115d6b81bab47875a4eca0d8'
CODES = dict(x.split(':') for x in (
    'Spanish:spa French:fra German:deu_1996 Polish:pol Turkish:tur Vietnamese:vie Russian:rus Ukrainian:ukr '
    'Greek:ell_monotonic Armenian:hye Chinese:cmn_hans Japanese:jpn Korean:kor Georgian:kat Amharic:amh Bengali:ben '
    'Gujarati:guj Punjabi:pan Telugu:tel Kannada:kan Malayalam:mal Sinhala:sin Khmer:khm Burmese:mya Persian:pes_1 '
    'Arabic:arb Hebrew:heb Hindi:hin Tamil:tam Thai:tha').split())
CJK = ('NotoSansSC.ttf', 'NotoSansJP.ttf', 'NotoSansKR.ttf')
LIMIT, COUNT = 120, 40


def paragraphs(code):
    url = f'https://raw.githubusercontent.com/eric-muller/udhr/{COMMIT}/data/udhr/udhr_{code}.xml'
    root = X.fromstring(urllib.request.urlopen(url, timeout=30).read())
    for part in root.iter():
        if part.tag.split('}')[-1] in ('preamble', 'article'):
            for p in part.iter():
                if p.tag.split('}')[-1] == 'para' and p.text:
                    yield ' '.join(p.text.split())


def pack(text, pattern):
    """Split after each match, then join neighbours while they stay within LIMIT."""
    out = []
    for bit in re.split(f'(?<={pattern})', text):
        if out and len(out[-1] + bit) <= LIMIT:
            out[-1] += bit
        else:
            out.append(bit)
    return out


def pieces(text):
    for sentence in re.split(r'(?<=[.!?\u3002\uff01\uff1f\u0964\u104b\u1362\u0589\u061f\u17d4])', text):
        if len(sentence) <= LIMIT:
            yield sentence.strip()
            continue
        for clause in pack(sentence, r'[,;:\uff0c\u3001\uff1b\u060c\u061b\u104a\u1363]'):
            for bit in [clause] if len(clause) <= LIMIT else pack(clause, ' '):
                yield bit.strip()


if __name__ == '__main__':
    samples = {s['name']: s['file'] for s in json.load(open('../test/samples.json', encoding='utf-8'))}
    rows, used = [], {}
    for name, code in CODES.items():
        file = samples[name]
        source = os.path.join(sys.argv[1], file) if file in CJK else f'../test/fonts/{file}'
        covered = TTFont(source).getBestCmap()
        all_pieces = [p for para in paragraphs(code) for p in pieces(para) if len(p) >= 10 and '[' not in p and ']' not in p]
        good = [p for p in all_pieces if all(ord(c) in covered or c in ' \u200b\u200c\u200d' for c in p)]
        picked = list(dict.fromkeys(good))[:COUNT]
        print(f'{name}: {len(picked)} picked, {len(all_pieces) - len(good)} of {len(all_pieces)} left out for missing letters')
        path = ('fonts/' if file in CJK else '../test/fonts/') + file
        if file in CJK:
            used[file] = (source, ''.join(picked))
        rows += [dict(name=name, font=path, text=p) for p in picked]
    for file, (source, text) in used.items():
        options = subset.Options()
        options.layout_features = ['*']
        font = subset.load_font(source, options)
        cutter = subset.Subsetter(options)
        cutter.populate(text=text + ''.join(map(chr, range(32, 127))))
        cutter.subset(font)
        subset.save_font(font, f'fonts/{file}', options)
    with open('sentences.json', 'w', encoding='utf-8', newline='\n') as f:
        f.write('[\n' + ',\n'.join('  ' + json.dumps(r, ensure_ascii=False) for r in rows) + '\n]\n')
    print(len(rows), 'sentences')
