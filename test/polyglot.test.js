import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { Face } from 'harfbuzzjs';
import * as pdfLib from 'pdf-lib';
import * as cantoo from '@cantoo/pdf-lib';
import { embedPolyglotFont } from '../src/index.js';
import { FontSubset } from '../src/font-file.js';
import { layoutText } from '../src/layout.js';
import { loadFont, shapeLine, shownText } from '../src/shape.js';
import { read, samples } from './samples.js';

const sample = (name) => samples.find((s) => s.name === name);
const font = (name) => loadFont(read(sample(name)));
const drawn = (line) => line.clusters.map((c) => c.text).join('');

test('numbers keep their order inside right-to-left text', () => {
  const line = shapeLine(font('Hebrew'), 'שלום 2026');
  assert.equal(line.direction, 'rtl');
  assert.equal(drawn(line), '2026 םולש');
});

test('left-to-right lines keep Hebrew words in place', () => {
  const line = (text) => drawn(shapeLine(font('Hebrew'), text, { direction: 'ltr' }));
  assert.equal(line('ab שלום cd'), 'ab םולש cd');
  // Unicode rule: a number that follows Hebrew is part of the Hebrew phrase.
  assert.equal(line('ab שלום 12'), 'ab 12 םולש');
});

test('Arabic letters join', () => {
  const arabic = font('Arabic');
  const ids = (t) => shapeLine(arabic, t).clusters.flatMap((c) => c.glyphs.map((g) => g.id));
  assert.notDeepEqual(ids('سلم').toSorted(), ['س', 'ل', 'م'].flatMap(ids).toSorted());
});

test('all 30 languages have a sample, and its font covers every letter', () => {
  assert.equal(new Set(samples.map((s) => s.name)).size, 30);
  for (const s of samples) {
    const glyphs = shapeLine(font(s.name), s.text).clusters.flatMap((c) => c.glyphs);
    assert.ok(glyphs.every((g) => g.id !== 0), s.name);
  }
});

test('no text is lost while shaping', () => {
  for (const s of samples) {
    const { clusters } = shapeLine(font(s.name), s.text);
    const logical = clusters.toSorted((a, b) => a.start - b.start).map((c) => c.text).join('');
    assert.equal(logical, s.text, s.name);
  }
});

test('rejects fonts and text it cannot handle', () => {
  assert.throws(() => loadFont(new TextEncoder().encode('OTTO0000')), /\.otf/);
  assert.throws(() => loadFont(new Uint8Array(8)), /\.ttf/);
  assert.throws(() => shapeLine(font('Thai'), 'a\nb'), /single line/);
});

const logical = (line) => line.clusters.toSorted((a, b) => a.start - b.start).map((c) => c.text).join('');
const wrap = (name, text, ems, options) => {
  const loaded = font(name);
  const maxWidth = ems * loaded.upem;
  const lines = layoutText(loaded, text, { ...options, maxWidth });
  return { lines, text: lines.map(logical), fits: lines.every((l) => l.width <= maxWidth) };
};

test('wraps all 30 languages to the width without losing a letter', () => {
  for (const s of samples) {
    const text = Array(12).fill(s.text).join(' ');
    const wrapped = wrap(s.name, text, 9);
    assert.ok(wrapped.lines.length > 5 && wrapped.fits, s.name);
    // Some languages also break between words that have no space, so ignore spaces.
    const letters = (t) => t.replace(/\s/g, '');
    assert.equal(letters(wrapped.text.join('')), letters(text), s.name);
  }
});

test('Thai wraps between words, which have no spaces', () => {
  const text = 'ภาษาไทยไม่มีช่องว่างระหว่างคำ';
  const wrapped = wrap('Thai', text, 5);
  assert.ok(wrapped.lines.length > 1 && wrapped.fits);
  assert.equal(wrapped.text.join(''), text);
  const words = ['ภาษา', 'ไทย', 'ไม่', 'มี', 'ช่อง', 'ว่าง', 'ระหว่าง', 'คำ'];
  for (const line of wrapped.text) assert.ok(words.some((w) => line.startsWith(w)), line);
});

test('keeps line breaks and blank lines', () => {
  assert.deepEqual(layoutText(font('Hebrew'), 'a\r\n\nb').map(logical), ['a', '', 'b']);
});

test('splits a word that is too long, but never inside a letter', () => {
  const text = 'स्थिति'.repeat(8);
  const wrapped = wrap('Hindi', text, 3);
  assert.ok(wrapped.lines.length > 2 && wrapped.fits);
  assert.equal(wrapped.text.join(''), text);
  assert.ok(wrapped.text.every((line) => !/^\p{M}/u.test(line)));
  // Even when nothing fits, every line makes progress.
  assert.equal(wrap('Hindi', text, 0.01).text.join(''), text);
});

test('every wrapped line keeps the direction of its paragraph', () => {
  const { lines } = wrap('Hebrew', 'שלום Invoice number twelve and more words שלום', 6);
  assert.ok(lines.length > 2 && lines.every((l) => l.direction === 'rtl'));
});

test('brackets in right-to-left text copy as they are shown', () => {
  assert.equal(shapeLine(font('Hebrew'), '(א)').clusters.map(shownText).join(''), '(א)');
});

test('the embedded font is small, valid and merges letter parts', () => {
  const loaded = font('Thai');
  const subset = new FontSubset(loaded.data);
  const [cluster] = shapeLine(loaded, 'ที่').clusters;
  assert.ok(cluster.glyphs.length > 1);
  const id = subset.add(cluster.glyphs.map((g) => ({ id: g.id, x: g.xOffset, y: g.yOffset })), 609);
  const bytes = subset.build();
  assert.ok(bytes.length < loaded.data.length / 5);
  const rebuilt = loadFont(bytes);
  assert.equal(rebuilt.font.glyphHAdvance(id), 609);
  const extents = rebuilt.font.glyphExtents(id);
  assert.ok(extents.height !== 0 && extents.width > 0);
});

test('never holds on to HarfBuzz memory', async (t) => {
  // referenceTable returns a view that breaks when that memory grows, which made
  // saving fail now and then in apps with several fonts.
  t.mock.method(Face.prototype, 'referenceTable', () => assert.fail('referenceTable was used'));
  const doc = await pdfLib.PDFDocument.create();
  embedPolyglotFont(doc, read(sample('Thai'))).drawText(doc.addPage(), 'ที่นี่');
  await doc.save();
});

test('leaves the font bytes alone, so they can be used again', async () => {
  // Buffer.slice() does not copy. Letters made of parts came out as other letters.
  for (const [file, text] of [['NotoSansBengali.ttf', 'র করে র'], ['NotoSansTelugu.ttf', 'స స్వ ప ప్ర స']]) {
    const bytes = readFileSync(new URL(`./fonts/${file}`, import.meta.url));
    const before = Buffer.from(bytes);
    const fontFiles = [];
    for (const input of [new Uint8Array(before), bytes, bytes]) {
      const loaded = loadFont(input);
      const subset = new FontSubset(loaded.data);
      for (const { glyphs } of shapeLine(loaded, text).clusters) {
        subset.add(glyphs.map((g) => ({ id: g.id, x: g.xOffset, y: g.yOffset })), 1000);
      }
      fontFiles.push(Buffer.from(subset.build()));
    }
    assert.ok(bytes.equals(before), `${file} was changed`);
    assert.ok(fontFiles[1].equals(fontFiles[0]) && fontFiles[2].equals(fontFiles[0]));
  }
});

const require = createRequire(import.meta.url);
for (const [name, lib] of [
  ['pdf-lib', pdfLib],
  ['@cantoo/pdf-lib', cantoo],
  // Loading with require() gives a different copy of the fork than import does.
  ['@cantoo/pdf-lib through require()', require('@cantoo/pdf-lib')],
]) {
  test(`${name}: draws all ${samples.length} languages`, async () => {
    const doc = await lib.PDFDocument.create();
    const page = doc.addPage([600, 1800]);
    samples.forEach((s, i) => {
      const color = [lib.rgb(1, 0, 0), lib.cmyk(0, 1, 0, 0), lib.grayscale(0.5)][i % 3];
      const { width } = embedPolyglotFont(doc, read(s)).drawText(page, s.text, { x: 10, y: 1770 - i * 58, size: 20, color });
      assert.ok(width > 50, s.name);
    });
    const bytes = await doc.save();
    assert.ok(bytes.length < 150_000, `${bytes.length} bytes`);
    assert.equal((await lib.PDFDocument.load(bytes)).getPageCount(), 1);
  });

  test(`${name}: draws on several pages and survives saving twice`, async () => {
    const doc = await lib.PDFDocument.create();
    const thai = embedPolyglotFont(doc, read(sample('Thai')));
    const { width } = thai.drawText(doc.addPage(), 'ที่นี่', { x: 10, y: 10, size: 20 });
    assert.ok(Math.abs(width - thai.measureText('ที่นี่', { size: 20 }).width) < 1e-9);
    await doc.save();
    thai.drawText(doc.addPage(), 'น้ำ', { x: 10, y: 10 });
    const reopened = await lib.PDFDocument.load(await doc.save());
    assert.equal(reopened.getPageCount(), 2);
  });

  test(`${name}: measuring matches drawing, and bad options are rejected`, async () => {
    const doc = await lib.PDFDocument.create();
    const page = doc.addPage();
    const hebrew = embedPolyglotFont(doc, read(sample('Hebrew')));
    const options = { size: 20, maxWidth: 80, lineHeight: 30 };
    const measured = hebrew.measureText('שלום עולם שלום', options);
    assert.deepEqual(hebrew.drawText(page, 'שלום עולם שלום', options), measured);
    assert.ok(measured.lineCount > 1 && measured.width <= 80);
    assert.equal(measured.height, measured.lineCount * 30);
    assert.throws(() => hebrew.drawText(page, 'a', { align: 'middle' }), /align/);
    assert.throws(() => hebrew.drawText(page, 'a', { maxWidth: 0 }), /maxWidth/);
    assert.throws(() => hebrew.drawText(page, 'a', { size: 0 }), /size/);
    assert.throws(() => hebrew.drawText(page, 'a', { color: 'red' }), /color/);
    hebrew.drawText(page, '');
    await doc.save();
  });

  test(`${name}: missing characters give a clear error`, async () => {
    const doc = await lib.PDFDocument.create();
    const thai = embedPolyglotFont(doc, read(sample('Thai')));
    assert.throws(() => thai.drawText(doc.addPage(), '漢'), /no glyphs for: 漢/);
  });
}
