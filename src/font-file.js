// Builds a small TrueType font that holds only the glyphs a document uses.
//
// A letter is often shaped as several glyphs, such as a base and its dots. Each
// such group is merged into one new glyph here, so one glyph always stands for
// one piece of text. PDF readers need that to copy and search text reliably.

const ARGS_ARE_WORDS = 0x0001;
const ARGS_ARE_OFFSETS = 0x0002;
const HAS_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAS_XY_SCALE = 0x0040;
const HAS_2X2 = 0x0080;

export const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The tables of a TrueType font, by name. */
export function readTables(data) {
  const v = view(data);
  const tables = new Map();
  for (let i = 0; i < v.getUint16(4); i++) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...data.subarray(at, at + 4));
    tables.set(tag, data.subarray(v.getUint32(at + 8), v.getUint32(at + 8) + v.getUint32(at + 12)));
  }
  for (const tag of ['head', 'hhea', 'hmtx', 'maxp', 'loca', 'glyf']) {
    if (!tables.has(tag)) throw new Error(`This .ttf font has no "${tag}" table.`);
  }
  return tables;
}

function checksum(bytes) {
  const v = view(bytes);
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) sum = (sum + v.getUint32(i)) >>> 0;
  return sum;
}

function writeFont(tables) {
  const entries = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const headerSize = 12 + entries.length * 16;
  const padded = entries.map(([tag, bytes]) => {
    const p = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    p.set(bytes);
    return { tag, length: bytes.length, bytes: p };
  });
  const out = new Uint8Array(padded.reduce((n, t) => n + t.bytes.length, headerSize));
  const v = view(out);
  const log2 = Math.floor(Math.log2(entries.length));
  v.setUint32(0, 0x00010000);
  v.setUint16(4, entries.length);
  v.setUint16(6, 16 << log2);
  v.setUint16(8, log2);
  v.setUint16(10, entries.length * 16 - (16 << log2));
  let offset = headerSize;
  let headAt = 0;
  padded.forEach(({ tag, length, bytes }, i) => {
    const at = 12 + i * 16;
    for (let c = 0; c < 4; c++) out[at + c] = tag.charCodeAt(c);
    v.setUint32(at + 4, checksum(bytes));
    v.setUint32(at + 8, offset);
    v.setUint32(at + 12, length);
    out.set(bytes, offset);
    if (tag === 'head') headAt = offset;
    offset += bytes.length;
  });
  v.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

export class FontSubset {
  #tables;
  #loca;
  #longLoca;
  #numHMetrics;
  #copies = new Map(); // source glyph id -> new id, for glyphs used inside others
  #glyphs = []; // { bytes, advance, lsb, bounds }

  constructor(data) {
    this.#tables = readTables(data);
    this.#loca = view(this.#tables.get('loca'));
    this.#longLoca = view(this.#tables.get('head')).getInt16(50) === 1;
    this.#numHMetrics = view(this.#tables.get('hhea')).getUint16(34);
    this.#part(0); // glyph 0 must be the "missing glyph" shape
  }

  /** Advance width of each glyph in the new font, in font units. */
  get advances() {
    return this.#glyphs.map((g) => g.advance);
  }

  /**
   * Add one glyph made of one or more source glyphs. Always makes a new glyph.
   * @param {{ id: number, x: number, y: number }[]} parts
   * @param {number} [advance] Defaults to the advance of a single source glyph.
   * @returns {number} Its id in the new font.
   */
  add(parts, advance) {
    if (parts.length === 1 && !parts[0].x && !parts[0].y) return this.#copy(parts[0].id, advance);

    const visible = parts.filter((p) => this.#source(p.id).length);
    if (!visible.length) return this.#push({ bytes: new Uint8Array(0), advance, lsb: 0, bounds: null });
    const placed = visible.map((p) => ({ ...p, newId: this.#part(p.id) }));
    const boxes = placed.map(({ newId, x, y }) => {
      const [x0, y0, x1, y1] = this.#glyphs[newId].bounds;
      return [x0 + x, y0 + y, x1 + x, y1 + y];
    });
    const bounds = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...boxes.map((b) => b[i])));
    const bytes = new Uint8Array(10 + placed.length * 8);
    const v = view(bytes);
    v.setInt16(0, -1);
    bounds.forEach((n, i) => v.setInt16(2 + i * 2, n));
    placed.forEach(({ newId, x, y }, i) => {
      const at = 10 + i * 8;
      v.setUint16(at, ARGS_ARE_WORDS | ARGS_ARE_OFFSETS | (i < placed.length - 1 ? MORE_COMPONENTS : 0));
      v.setUint16(at + 2, newId);
      v.setInt16(at + 4, x);
      v.setInt16(at + 6, y);
    });
    return this.#push({ bytes, advance, lsb: bounds[0], bounds });
  }

  #push(glyph) {
    if (this.#glyphs.length > 0xffff) throw new Error('Too many different characters for one font. Embed it again for more text.');
    return this.#glyphs.push(glyph) - 1;
  }

  #source(id) {
    const [start, end] = [id, id + 1].map((i) =>
      this.#longLoca ? this.#loca.getUint32(i * 4) : this.#loca.getUint16(i * 2) * 2);
    return this.#tables.get('glyf').subarray(start, end);
  }

  #part(id) {
    if (!this.#copies.has(id)) this.#copies.set(id, this.#copy(id));
    return this.#copies.get(id);
  }

  #copy(id, advance) {
    const bytes = this.#source(id).slice();
    const v = view(bytes);
    const hmtx = view(this.#tables.get('hmtx'));
    const n = this.#numHMetrics;
    const lsb = id < n ? hmtx.getInt16(id * 4 + 2) : hmtx.getInt16(n * 4 + (id - n) * 2);
    const bounds = bytes.length ? [2, 4, 6, 8].map((o) => v.getInt16(o)) : null;
    // Reserve the id first: glyph 0 has to stay first even if it has components.
    const newId = this.#push({
      bytes, lsb, bounds, advance: advance ?? hmtx.getUint16(Math.min(id, n - 1) * 4),
    });
    if (bytes.length && v.getInt16(0) < 0) {
      let at = 10;
      let flags;
      do {
        flags = v.getUint16(at);
        v.setUint16(at + 2, this.#part(v.getUint16(at + 2)));
        at += 4 + (flags & ARGS_ARE_WORDS ? 4 : 2);
        at += flags & HAS_2X2 ? 8 : flags & HAS_XY_SCALE ? 4 : flags & HAS_SCALE ? 2 : 0;
      } while (flags & MORE_COMPONENTS);
    }
    return newId;
  }

  /** The finished font file. More glyphs can still be added afterwards. */
  build() {
    const glyphs = this.#glyphs;
    const loca = new Uint8Array((glyphs.length + 1) * 4);
    const hmtx = new Uint8Array(glyphs.length * 4);
    const padded = (n) => Math.ceil(n / 4) * 4;
    const glyf = new Uint8Array(glyphs.reduce((n, g) => n + padded(g.bytes.length), 0));
    let offset = 0;
    glyphs.forEach((g, i) => {
      glyf.set(g.bytes, offset);
      offset += padded(g.bytes.length);
      view(loca).setUint32((i + 1) * 4, offset);
      view(hmtx).setUint16(i * 4, g.advance);
      view(hmtx).setInt16(i * 4 + 2, g.lsb);
    });

    const head = this.#tables.get('head').slice();
    view(head).setUint32(8, 0);
    view(head).setInt16(50, 1);
    const hhea = this.#tables.get('hhea').slice();
    view(hhea).setUint16(10, Math.max(...this.advances));
    view(hhea).setUint16(34, glyphs.length);
    const maxp = this.#tables.get('maxp').slice();
    const m = view(maxp);
    m.setUint16(4, glyphs.length);
    // Merged glyphs can be larger than anything in the source font.
    const raise = (at, n) => m.setUint16(at, Math.min(0xffff, Math.max(m.getUint16(at), n)));
    raise(10, Math.max(m.getUint16(6), m.getUint16(10)) * 8);
    raise(12, Math.max(m.getUint16(8), m.getUint16(12)) * 8);
    raise(28, 16);
    raise(30, m.getUint16(30) + 1);

    const tables = new Map([['head', head], ['hhea', hhea], ['maxp', maxp], ['hmtx', hmtx], ['loca', loca], ['glyf', glyf]]);
    for (const tag of ['cvt ', 'fpgm', 'prep']) {
      if (this.#tables.has(tag)) tables.set(tag, this.#tables.get(tag));
    }
    return writeFont(tables);
  }
}
