// Splits text into lines.
import { LineBreaker } from 'linebreak';
import { shapeParagraph } from './shape.js';

// These scripts have no spaces between words, so finding a place to break needs
// a dictionary. JavaScript engines have one built in.
const DICTIONARY = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const NEVER_FIRST = /^[ๆฯ]/;
const words = new Intl.Segmenter('th', { granularity: 'word' });
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Positions where a new line may start, in order, ending with the text length. */
function breakPositions(text) {
  const positions = new Set([text.length]);
  const breaker = new LineBreaker(text);
  for (let b = breaker.nextBreak(); b; b = breaker.nextBreak()) {
    // Breaking at a soft hyphen would need a visible hyphen, so it is skipped.
    if (text[b.position - 1] !== '\u00ad') positions.add(b.position);
  }
  if (DICTIONARY.test(text)) {
    for (const { index, segment } of words.segment(text)) {
      if (index && DICTIONARY.test(segment[0]) && DICTIONARY.test(text[index - 1]) && !NEVER_FIRST.test(segment)) {
        positions.add(index);
      }
    }
  }
  return [...positions].sort((a, b) => a - b);
}

/**
 * Lay out text on one or more lines. Line breaks in the text are kept.
 * @param {ReturnType<typeof import('./shape.js').loadFont>} loaded
 * @param {string} text
 * @param {{ maxWidth?: number, direction?: 'ltr' | 'rtl' }} [options] `maxWidth` is in font units.
 * @returns {ReturnType<typeof import('./shape.js').shapeLine>[]}
 */
export function layoutText(loaded, text, { maxWidth = Infinity, direction } = {}) {
  if (!(maxWidth > 0)) throw new Error('maxWidth must be greater than 0.');
  return text.replaceAll('\t', '    ').split(/\r\n|[\n\r\u2028\u2029]/).flatMap((paragraph) => {
    const shape = shapeParagraph(loaded, paragraph, { direction });
    // Spaces at the end of a line are not drawn and do not count.
    const line = (start, end) => shape(start, start + paragraph.slice(start, end).trimEnd().length);
    if (maxWidth === Infinity || !paragraph) return [line(0, paragraph.length)];

    const lines = [];
    const breaks = breakPositions(paragraph);
    let start = 0;
    while (start < paragraph.length) {
      let end = 0;
      let best = null;
      const extend = (positions) => {
        for (const position of positions) {
          if (position <= start) continue;
          const candidate = line(start, position);
          if (best && candidate.width > maxWidth) break;
          if (!best && candidate.width > maxWidth) return false;
          best = candidate;
          end = position;
        }
        return true;
      };
      if (!extend(breaks)) {
        // One word is wider than the line: split it, but never inside a letter.
        const next = breaks.find((p) => p > start);
        const cuts = [...graphemes.segment(paragraph.slice(start, next))].map((g) => start + g.index + g.segment.length);
        if (!extend(cuts)) {
          end = cuts[0];
          best = line(start, end);
        }
      }
      lines.push(best);
      start = end;
    }
    return lines;
  });
}
