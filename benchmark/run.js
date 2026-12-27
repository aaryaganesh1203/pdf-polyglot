// Draws text with three tools: npm install && npm start
// samples.pdf: one short line in each of 30 languages (the picture in the README).
// sentences.pdf: the 40 sentences that score.py scores.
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

const withFontkit = (fontkit, options) => async (doc, page, sample, place) => {
  doc.registerFontkit(fontkit);
  page.drawText(sample.text, { ...place, font: await doc.embedFont(read(sample), options) });
};
const tools = {
  'pdf-polyglot': [pdfLib, (doc, page, sample, place) => embedPolyglotFont(doc, read(sample)).drawText(page, sample.text, place)],
  'pdf-lib': [pdfLib, withFontkit(load('@pdf-lib/fontkit'))],
  // The setup its README recommends, with subset on.
  'cantoo-pdf-lib': [fork, withFontkit(load('@cantoo/fontkit'), { subset: true })],
};

mkdirSync('out', { recursive: true });
const only = process.argv[2]; // node run.js pdf-lib: just that tool
for (const [name, [lib, draw]] of Object.entries(tools)) {
  if (only && only !== name) continue;
  for (const [set, rows, width] of [['samples', samples, 420], ['sentences', sentences, 3400]]) {
    const attempt = async (list) => {
      const doc = await lib.PDFDocument.create();
      const page = doc.addPage([width, rows.length * 40 + 10]);
      for (const s of list) await draw(doc, page, s, { x: 10, y: (rows.length - rows.indexOf(s)) * 40 - 20, size: 20 });
      return doc.save();
    };
    // A crash in one language must not hide the others.
    const works = [];
    for (const s of rows) {
      try {
        await attempt([s]);
        works.push(s);
      } catch (error) {
        console.log(`${name} crashed on ${s.name} (${set}): ${error.message}`);
      }
    }
    writeFileSync(`out/${name}-${set}.pdf`, await attempt(works));
    console.log(`${name}: ${works.length} of ${rows.length} ${set} drawn`);
  }
}
