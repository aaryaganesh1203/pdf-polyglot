// Turns a line of text into positioned glyphs, in the order they are drawn
// from left to right. Knows nothing about PDF.
import * as hb from 'harfbuzzjs';
import bidiFactory from 'bidi-js';
import { readTables, view } from './font-file.js';

const bidi = bidiFactory();

// Only used to decide where one script ends and the next begins. HarfBuzz
// works out the script of each run by itself. Characters from a script that is
// not listed are grouped together.
const SCRIPTS = [
  'Latin', 'Greek', 'Cyrillic', 'Armenian', 'Georgian', 'Hebrew', 'Arabic',
  'Syriac', 'Thaana', 'Nko', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati',
  'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao',
  'Tibetan', 'Myanmar', 'Khmer', 'Ethiopic', 'Cherokee', 'Mongolian',
  'Javanese', 'Balinese', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Bopomofo',
].map((name) => ({ name, test: new RegExp(`\\p{Script=${name}}`, 'u') }));
const SHARED = /[\p{Script=Common}\p{Script=Inherited}]/u;

const scriptOf = (char) =>
  SHARED.test(char) ? null : (SCRIPTS.find((s) => s.test.test(char))?.name ?? 'Other');

/** Load a TrueType font for shaping. */
export function loadFont(bytes) {
  // A plain Uint8Array, never a Node.js Buffer: slice() on a Buffer does not copy,
  // so changes to a copied glyph would end up in the caller's font.
  const data = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
  const tag = String.fromCharCode(...data.subarray(0, 4));
  if (tag === 'ttcf') throw new Error('Font collections (.ttc) are not supported yet. Use a single .ttf font.');
  if (tag === 'OTTO') throw new Error('CFF-based .otf fonts are not supported yet. Use the .ttf version of this font.');
  if (tag === 'wOFF' || tag === 'wOF2') throw new Error('Web fonts (.woff, .woff2) are not supported yet. Use the .ttf version of this font.');
  if (tag !== '\0\x01\0\0' && tag !== 'true') throw new Error('This does not look like a .ttf font.');
  // Read tables from the file, not through HarfBuzz: its views of them stop
  // working whenever its memory grows.
  const tables = readTables(data);
  const hhea = view(tables.get('hhea'));
  const at = (offset) => hhea.getInt16(offset);
  const face = new hb.Face(new hb.Blob(data));
  const metrics = { ascender: at(4), descender: at(6), lineGap: at(8) };
  return { data, tables, font: new hb.Font(face), upem: face.upem, metrics };
}

/** Split part of a text into runs that share one script and one direction. */
function splitRuns(text, start, end, levels, baseLevel) {
  // Spaces at the end of a line follow the direction of the paragraph.
  const contentEnd = start + text.slice(start, end).trimEnd().length;
  const runs = [];
  let run = null;
  let i = start;
  for (const char of text.slice(start, end)) {
    const level = i >= contentEnd ? baseLevel : levels[i];
    const script = scriptOf(char);
    const newScript = script && run?.script && script !== run.script;
    if (!run || run.level !== level || newScript) {
      run = { start: i, end: i, level, script };
      runs.push(run);
    }
    run.script ??= script;
    i += char.length;
    run.end = i;
  }
  return runs;
}

/** Unicode bidi rule L2: put runs into the order they appear on screen. */
function toVisualOrder(runs) {
  const out = [...runs];
  const max = Math.max(0, ...out.map((r) => r.level));
  for (let level = max; level > 0; level--) {
    for (let i = 0; i < out.length; i++) {
      if (out[i].level < level) continue;
      let j = i;
      while (j + 1 < out.length && out[j + 1].level >= level) j++;
      out.splice(i, j - i + 1, ...out.slice(i, j + 1).reverse());
      i = j;
    }
  }
  return out;
}

function shapeRun(loaded, text, run) {
  const buffer = new hb.Buffer();
  // The whole line is passed as context, so letters join across run edges.
  buffer.addText(text, run.start, run.end - run.start);
  buffer.guessSegmentProperties();
  buffer.setDirection(run.level % 2 ? hb.Direction.RTL : hb.Direction.LTR);
  hb.shape(loaded.font, buffer);

  const infos = buffer.getGlyphInfos();
  const positions = buffer.getGlyphPositions();
  const starts = [...new Set(infos.map((g) => g.cluster))].sort((a, b) => a - b);
  const textOf = new Map(starts.map((s, i) => [s, text.slice(s, starts[i + 1] ?? run.end)]));

  const rtl = run.level % 2 === 1;
  // A cluster is the smallest piece of text that maps to a group of glyphs.
  const clusters = [];
  infos.forEach((info, i) => {
    const { xAdvance, xOffset, yOffset } = positions[i];
    const glyph = { id: info.codepoint, xAdvance, xOffset, yOffset };
    const last = clusters.at(-1);
    if (last?.start === info.cluster) last.glyphs.push(glyph);
    else clusters.push({ start: info.cluster, text: textOf.get(info.cluster), rtl, glyphs: [glyph] });
  });
  return clusters;
}

/**
 * Prepare a paragraph, then shape any part of it as a line. Direction is worked
 * out for the whole paragraph, so it stays the same on every line.
 * @returns {(start: number, end: number) => ReturnType<typeof shapeLine>}
 */
export function shapeParagraph(loaded, text, { direction } = {}) {
  if (/[\n\r\u2028\u2029]/.test(text)) throw new Error('This takes a single line of text.');
  if (!text) return () => ({ clusters: [], width: 0, direction: direction ?? 'ltr' });
  const { levels, paragraphs } = bidi.getEmbeddingLevels(text, direction);
  const baseLevel = paragraphs[0].level;
  return (start, end) => {
    const runs = toVisualOrder(splitRuns(text, start, end, levels, baseLevel));
    const clusters = runs.flatMap((run) => shapeRun(loaded, text, run));
    const width = clusters.reduce((sum, c) => c.glyphs.reduce((s, g) => s + g.xAdvance, sum), 0);
    return { clusters, width, direction: baseLevel % 2 ? 'rtl' : 'ltr' };
  };
}

/**
 * Shape one line of text.
 * @param {ReturnType<typeof loadFont>} loaded
 * @param {string} text
 * @param {{ direction?: 'ltr' | 'rtl' }} [options] Direction is detected from the text by default.
 * @returns {{ clusters: { start: number, text: string, rtl: boolean, glyphs: { id: number, xAdvance: number, xOffset: number, yOffset: number }[] }[], width: number, direction: 'ltr' | 'rtl' }}
 *   Clusters are in the order they are drawn, left to right. Measurements are in font units.
 */
export function shapeLine(loaded, text, options) {
  return shapeParagraph(loaded, text, options)(0, text.length);
}

/**
 * The text a cluster shows on the page. Brackets are mirrored in right-to-left
 * text, and most PDF readers expect the mirrored one when copying.
 */
export const shownText = ({ text, rtl }) => (rtl && bidi.getMirroredCharacter(text)) || text;
