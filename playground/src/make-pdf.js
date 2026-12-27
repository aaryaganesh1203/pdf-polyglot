import 'regenerator-runtime/runtime.js'; // pdf-lib's font tool needs this for some languages
import { PDFDocument } from 'pdf-lib';
import { embedPolyglotFont } from 'pdf-polyglot';

const WIDTH = 420;
const text = { x: 24, size: 26, maxWidth: WIDTH - 48, lineHeight: 46 };

/** Both PDFs get the same page size, so they can be compared. */
export async function withPolyglot(content, fontBytes) {
  const doc = await PDFDocument.create();
  const font = embedPolyglotFont(doc, fontBytes);
  const height = Math.max(200, font.measureText(content, text).height + 60);
  font.drawText(doc.addPage([WIDTH, height]), content, { ...text, y: height - 60 });
  return { bytes: await doc.save(), height };
}

const tools = {
  'pdf-lib': async () => ({ PDFDocument, fontkit: (await import('@pdf-lib/fontkit')).default, options: {} }),
  fork: async () => ({
    PDFDocument: (await import('@cantoo/pdf-lib')).PDFDocument,
    fontkit: (await import('@cantoo/fontkit')).default,
    options: { subset: true }, // works well there, and keeps the file small
  }),
};

export async function without(tool, content, fontBytes, height) {
  const { PDFDocument: Document, fontkit, options } = await tools[tool]();
  const doc = await Document.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, options);
  doc.addPage([WIDTH, height]).drawText(content, { ...text, y: height - 60, font });
  return doc.save();
}
