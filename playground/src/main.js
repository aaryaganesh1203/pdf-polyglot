import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { detect, languages } from './languages.js';
import { without, withPolyglot } from './make-pdf.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const worker = new pdfjs.PDFWorker(); // shared, because starting one is slow

const $ = (selector) => document.querySelector(selector);
const [language, text, tool, fontInput, note] = ['#language', '#text', '#tool', '#font', '#note'].map($);
let current = languages.find((l) => l.name === 'Arabic');
let ownFont = null;
let run = 0;

language.append(...languages.map((l) => new Option(l.name)));
language.value = current.name;
text.value = current.text;

const fonts = new Map();
function loadFont({ font }) {
  if (!fonts.has(font)) {
    const loading = fetch(font).then((r) => {
      if (!r.ok) throw new Error('The font could not be downloaded.');
      return r.arrayBuffer();
    });
    loading.catch(() => fonts.delete(font)); // so that the next try downloads it again
    fonts.set(font, loading);
  }
  return fonts.get(font);
}

function clear(figure, message, failed = false) {
  figure.classList.toggle('failed', failed);
  const canvas = figure.querySelector('canvas');
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  canvas.setAttribute('aria-label', message);
  figure.querySelector('.message').textContent = message;
  figure.querySelector('.download').hidden = true;
}

async function show(figure, bytes, isCurrent) {
  // pdf.js takes over the bytes it is given, so it gets a copy.
  const task = pdfjs.getDocument({ data: bytes.slice(), worker });
  const page = await (await task.promise).getPage(1);
  const viewport = page.getViewport({ scale: 2.5 });
  const drawing = document.createElement('canvas');
  drawing.width = viewport.width;
  drawing.height = viewport.height;
  await page.render({ canvas: drawing, viewport, intent: 'print' }).promise;
  await task.destroy();
  if (!isCurrent()) return;

  const canvas = figure.querySelector('canvas');
  canvas.width = drawing.width;
  canvas.height = drawing.height;
  canvas.style.aspectRatio = `${drawing.width} / ${drawing.height}`;
  canvas.getContext('2d').drawImage(drawing, 0, 0);
  canvas.setAttribute('aria-label', `The PDF, showing: ${text.value}`);
  figure.querySelector('.message').textContent = '';
  figure.classList.remove('failed');
  const link = figure.querySelector('.download');
  URL.revokeObjectURL(link.href);
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  link.download = `${figure.id}.pdf`;
  link.textContent = `Download this PDF (${Math.max(1, Math.round(bytes.length / 1024)).toLocaleString('en')} KB)`;
  link.hidden = false;
}

async function update() {
  const id = ++run;
  const isCurrent = () => id === run;
  const [before, after] = [$('#before'), $('#after')];
  const content = text.value;
  if (!content.trim()) {
    for (const figure of [before, after]) clear(figure, 'Type some text to see it here.');
    note.textContent = '';
    return;
  }

  $('#sheets').classList.add('busy');
  if (!ownFont && current.isLarge && !fonts.has(current.font)) note.textContent = `Downloading the ${current.name} font, up to 10 MB.`;
  try {
    const font = ownFont ?? (await loadFont(current));
    const fixed = await withPolyglot(content, font);
    if (!isCurrent()) return;
    let failed = false;
    const original = await without(tool.value, content, font, fixed.height).catch((error) => {
      console.warn(error);
      failed = true;
    });
    if (!isCurrent()) return;
    if (failed) clear(before, `${tool.value === 'fork' ? '@cantoo/pdf-lib' : 'pdf-lib'} stopped with an error on this text. No PDF was made.`, true);
    await Promise.all([
      show(after, fixed.bytes, isCurrent),
      failed || show(before, original, isCurrent),
    ]);
    if (!isCurrent()) return;
    const isSample = content === current.text && !ownFont;
    note.textContent = isSample
      ? (current.problem(tool.value) ?? 'Both PDFs look right. This language already works without the fix.')
      : '';
  } catch (error) {
    if (!isCurrent()) return;
    for (const figure of [before, after]) clear(figure, 'No PDF was made.', true);
    note.textContent = /no glyphs for/.test(error.message)
      ? `${error.message}. Pick another language, or add a font that has them.`
      : error.message;
  } finally {
    if (isCurrent()) $('#sheets').classList.remove('busy');
  }
}

language.addEventListener('change', () => {
  current = languages.find((l) => l.name === language.value);
  text.value = current.text;
  ownFont = null;
  fontInput.value = '';
  update();
});
let typing;
text.addEventListener('input', () => {
  const other = ownFont ? null : detect(text.value, current);
  if (other) {
    current = other;
    language.value = other.name;
  }
  clearTimeout(typing);
  typing = setTimeout(update, 250);
});
tool.addEventListener('change', update);
fontInput.addEventListener('change', async () => {
  ownFont = (await fontInput.files[0]?.arrayBuffer()) ?? null;
  update();
});
$('#controls').addEventListener('submit', (event) => event.preventDefault());

if (__REPO__) {
  $('#repo').href = `https://github.com/${__REPO__}`;
  $('#repo').hidden = false;
}
update();
