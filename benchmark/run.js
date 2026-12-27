// Draws text with three tools: npm install && npm start
// samples.pdf: one short line in each of 30 languages (the picture in the README).
// sentences/: the 40 sentences in each language that score.py scores.
// Without this, pdf-lib's font tool crashes on ten of the languages.
import 'regenerator-runtime/runtime.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as pdfLib from 'pdf-lib';
import { embedPolyglotFont } from 'pdf-polyglot';
import { read as readSample, samples } from '../test/samples.js';

const sentences = JSON.parse(readFileSync('sentences.json', 'utf8'));
const read = (s) => (s.font ? readFileSync(s.font) : readSample(s));

const require = createRequire(import.meta.url);
const load = (name) => { const m = require(name); return m.default ?? m; };
const fork = load('@cantoo/pdf-lib');

// Each tool embeds a font once, then returns a function that draws one line with it.
const withFontkit = (fontkit, options) => async (doc, bytes) => {
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(bytes, options);
  return (page, text, place) => page.drawText(text, { ...place, font });
};
const tools = {
  'pdf-polyglot': [pdfLib, async (doc, bytes) => {
    const font = embedPolyglotFont(doc, bytes);
    return (page, text, place) => font.drawText(page, text, place);
  }],
  'pdf-lib': [pdfLib, withFontkit(load('@pdf-lib/fontkit'))],
  // The setup its README recommends, with subset on.
  'cantoo-pdf-lib': [fork, withFontkit(load('@cantoo/fontkit'), { subset: true })],
};

// samples.pdf holds one line per language; sentences/<language>.pdf holds its 40 sentences.
const sets = [['samples', samples, 420]];
for (const name of new Set(sentences.map((s) => s.name))) {
  sets.push([`sentences/${name}`, sentences.filter((s) => s.name === name), 3400]);
}

const only = process.argv[2]; // node run.js pdf-lib: just that tool
for (const [tool, [lib, embed]] of Object.entries(tools)) {
  if (only && only !== tool) continue;
  mkdirSync(`out/${tool}/sentences`, { recursive: true });
  let drawn = 0;
  let total = 0;
  for (const [set, rows, width] of sets) {
    // A line that crashes is left blank, so every other line keeps its place.
    const attempt = async (list) => {
      const doc = await lib.PDFDocument.create();
      const page = doc.addPage([width, rows.length * 40 + 10]);
      const fonts = new Map();
      for (const s of list) {
        const key = s.font ?? s.file;
        if (!fonts.has(key)) fonts.set(key, await embed(doc, read(s)));
        fonts.get(key)(page, s.text, { x: 10, y: (rows.length - rows.indexOf(s)) * 40 - 20, size: 20 });
      }
      return doc.save();
    };
    const works = [];
    for (const s of rows) {
      try {
        await attempt([s]);
        works.push(s);
      } catch {
        // counted below
      }
    }
    writeFileSync(`out/${tool}/${set}.pdf`, await attempt(works));
    total += rows.length;
    drawn += works.length;
  }
  console.log(`${tool}: ${drawn} of ${total} lines drawn without crashing`);
}
