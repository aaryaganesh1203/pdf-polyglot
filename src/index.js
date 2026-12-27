// Draws shaped text with pdf-lib, or any fork that keeps its API.
//
// Nothing is imported from pdf-lib. A project can end up with two copies of it
// (one from `import`, one from `require`), and each copy rejects objects made by
// the other. So everything here is made from the document that was passed in.
import { FontSubset, view } from './font-file.js';
import { layoutText } from './layout.js';
import { loadFont, shownText } from './shape.js';

const hex = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const utf16 = (text) => Array.from({ length: text.length }, (_, i) => hex(text.charCodeAt(i))).join('');
const num = (n) => String(Math.round(n * 1000) / 1000);

/** A piece of PDF source that pdf-lib can write out as it is. ASCII only. */
class Raw {
  #source;
  constructor(source) { this.#source = source; }
  clone() { return this; }
  toString() { return this.#source; }
  sizeInBytes() { return this.#source.length; }
  copyBytesInto(buffer, offset) {
    for (let i = 0; i < this.#source.length; i++) buffer[offset + i] = this.#source.charCodeAt(i);
    return this.#source.length;
  }
}
const op = (name, ...args) => new Raw([...args, name].join(' '));

function fillColor(color) {
  switch (color?.type) {
    case 'Grayscale': return op('g', num(color.gray));
    case 'RGB': return op('rg', num(color.red), num(color.green), num(color.blue));
    case 'CMYK': return op('k', num(color.cyan), num(color.magenta), num(color.yellow), num(color.key));
    default: throw new Error('color must be a pdf-lib color, such as rgb(0, 0, 0).');
  }
}

class PolyglotFont {
  #doc;
  #loaded;
  #subset;
  #refs;
  #name;
  #codes = new Map(); // what a glyph looks like and stands for -> its id in the subset
  #texts = []; // id in the subset -> the text it stands for
  #pageKeys = new WeakMap();

  constructor(doc, bytes) {
    this.#doc = doc;
    this.#loaded = loadFont(bytes);
    this.#subset = new FontSubset(this.#loaded.data);
    const { context } = doc;
    this.#refs = Object.fromEntries(
      ['font', 'cidFont', 'descriptor', 'file', 'toUnicode'].map((k) => [k, context.nextRef()]),
    );
    this.#name = `POLYGL+${context.addRandomSuffix('Polyglot')}`;
    // The font can only be written once we know which glyphs were used.
    const flush = doc.flush;
    doc.flush = async (...args) => {
      this.#write();
      return flush.apply(doc, args);
    };
  }

  #layout(text, { size = 12, maxWidth, lineHeight, direction }) {
    if (!(size > 0)) throw new Error('size must be greater than 0.');
    const scale = size / this.#loaded.upem;
    const lines = layoutText(this.#loaded, text, {
      direction,
      maxWidth: maxWidth === undefined ? undefined : maxWidth / scale,
    });
    const { ascender, descender, lineGap } = this.#loaded.metrics;
    const step = lineHeight ?? (ascender - descender + lineGap) * scale;
    return {
      lines,
      scale,
      step,
      width: Math.max(...lines.map((l) => l.width)) * scale,
      height: lines.length * step,
    };
  }

  /**
   * Measure text without drawing it. Takes the same options as `drawText`.
   * @returns {{ width: number, height: number, lineCount: number }} Sizes in points.
   */
  measureText(text, options = {}) {
    const { width, height, lines } = this.#layout(text, options);
    return { width, height, lineCount: lines.length };
  }

  /**
   * Draw text. `x` is the left edge and `y` the baseline of the first line;
   * more lines go below it. With `maxWidth`, long lines wrap to fit.
   * `align` is 'start' (left, or right for right-to-left text), 'left',
   * 'center' or 'right'.
   * @returns {{ width: number, height: number, lineCount: number }} Sizes in points.
   */
  drawText(page, text, options = {}) {
    const { x = 0, y = 0, size = 12, color = { type: 'Grayscale', gray: 0 }, align = 'start', maxWidth } = options;
    const place = { left: 0, center: 0.5, right: 1 };
    if (align !== 'start' && !(align in place)) throw new Error(`Unknown align: ${align}`);
    const { lines, scale, step, width, height } = this.#layout(text, options);
    const missing = lines.flatMap((l) => l.clusters).filter((c) => c.glyphs.some((g) => g.id === 0)).map((c) => c.text);
    if (missing.length) {
      throw new Error(`This font has no glyphs for: ${[...new Set(missing)].join(' ')}`);
    }

    const ops = [op('q'), op('BT'), fillColor(color), op('Tf', `/${this.#keyOn(page)}`, num(size))];
    lines.forEach((line, i) => {
      if (!line.clusters.length) return;
      const side = align === 'start' ? (line.direction === 'rtl' ? 1 : 0) : place[align];
      const left = x + ((maxWidth ?? width) - line.width * scale) * side;
      ops.push(op('Tm', '1', '0', '0', '1', num(left), num(y - i * step)), op('TJ', this.#encode(line)));
    });
    ops.push(op('ET'), op('Q'));
    // pushOperators only accepts pdf-lib's own class, the stream below it does not mind.
    page.getContentStream().push(...ops);
    return { width, height, lineCount: lines.length };
  }

  #encode(line) {
    // Positions are in thousandths of the font size, as PDF expects.
    const unit = 1000 / this.#loaded.upem;
    let pen = 0; // where the next letter belongs
    let drawn = 0; // where the PDF viewer would put it
    const parts = [];
    for (const cluster of line.clusters) {
      const id = this.#glyphFor(cluster);
      const shift = Number(num(drawn - pen));
      if (shift) parts.push(num(shift));
      parts.push(`<${hex(id)}>`);
      drawn += this.#widthOf(this.#subset.advances[id]) - shift;
      pen += cluster.glyphs.reduce((sum, g) => sum + g.xAdvance, 0) * unit;
    }
    return `[${parts.join(' ')}]`;
  }

  /** One glyph for the whole cluster. The same shape gets a new glyph for each text it stands for. */
  #glyphFor(cluster) {
    const { glyphs } = cluster;
    const text = shownText(cluster);
    const single = glyphs.length === 1 && !glyphs[0].xOffset && !glyphs[0].yOffset;
    let pen = 0;
    const parts = glyphs.map((g) => {
      const part = { id: g.id, x: pen + g.xOffset, y: g.yOffset };
      pen += g.xAdvance;
      return part;
    });
    const key = JSON.stringify([text, parts, single ? null : pen]);
    let id = this.#codes.get(key);
    if (id === undefined) {
      id = this.#subset.add(parts, single ? undefined : Math.max(0, pen));
      this.#codes.set(key, id);
      this.#texts[id] = text;
    }
    return id;
  }

  #widthOf(advance) {
    return Number(num((advance * 1000) / this.#loaded.upem));
  }

  #keyOn(page) {
    let key = this.#pageKeys.get(page);
    if (!key) {
      key = page.node.newFontDictionary('Polyglot', this.#refs.font).asString().slice(1);
      this.#pageKeys.set(page, key);
    }
    return key;
  }

  #write() {
    const { context } = this.#doc;
    const { tables, upem, metrics } = this.#loaded;
    const data = this.#subset.build();
    const table = (tag) => tables.has(tag) && view(tables.get(tag));
    const head = table('head');
    const os2 = table('OS/2');
    const post = table('post');
    const scale = (n) => Math.round((n * 1000) / upem);
    const ascent = scale(metrics.ascender);
    const { font, cidFont, descriptor, file, toUnicode } = this.#refs;

    context.assign(file, context.flateStream(data, { Length1: data.length }));
    context.assign(descriptor, context.obj({
      Type: 'FontDescriptor',
      FontName: this.#name,
      Flags: 4,
      FontBBox: [36, 38, 40, 42].map((o) => scale(head.getInt16(o))),
      ItalicAngle: post ? post.getInt32(4) / 65536 : 0,
      Ascent: ascent,
      Descent: scale(metrics.descender),
      CapHeight: os2 && os2.getUint16(0) >= 2 ? scale(os2.getInt16(88)) : ascent,
      StemV: 80,
      FontFile2: file,
    }));
    const cid = context.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: this.#name,
      CIDToGIDMap: 'Identity',
      CIDSystemInfo: { Supplement: 0 },
      DW: 1000,
      W: [0, this.#subset.advances.map((a) => this.#widthOf(a))],
      FontDescriptor: descriptor,
    });
    // context.obj turns plain strings into names, but these must be strings.
    const info = cid.lookup(context.obj('CIDSystemInfo'));
    info.set(context.obj('Registry'), new Raw('(Adobe)'));
    info.set(context.obj('Ordering'), new Raw('(Identity)'));
    context.assign(cidFont, cid);
    context.assign(toUnicode, context.flateStream(this.#cmap()));
    context.assign(font, context.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: this.#name,
      Encoding: 'Identity-H',
      DescendantFonts: [cidFont],
      ToUnicode: toUnicode,
    }));
  }

  #cmap() {
    const lines = this.#texts.map((text, id) => `<${hex(id)}> <${utf16(text)}>`).filter(Boolean);
    const blocks = [];
    for (let i = 0; i < lines.length; i += 100) {
      const block = lines.slice(i, i + 100);
      blocks.push(`${block.length} beginbfchar\n${block.join('\n')}\nendbfchar`);
    }
    return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${blocks.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
  }
}

/** Add a .ttf font to a document, ready to draw text in any language it covers. */
export const embedPolyglotFont = (pdfDoc, bytes) => new PolyglotFont(pdfDoc, bytes);
