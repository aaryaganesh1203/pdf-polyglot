# pdf-polyglot

**PDF text that just works, in every language you ship.**

An add-on for [pdf-lib](https://github.com/Hopding/pdf-lib) and
[@cantoo/pdf-lib](https://www.npmjs.com/package/@cantoo/pdf-lib) that joins
letters, orders right-to-left text and wraps lines correctly.

**[Try it with your own text](https://aaryaganesh1203.github.io/pdf-polyglot/)**, in your browser.

Tested with 30 languages:

![The same line in 30 languages, drawn with pdf-polyglot, pdf-lib and @cantoo/pdf-lib](languages.png)

### Scores

40 sentences from the Universal Declaration of Human Rights in each of 30 languages,
1,200 in all. [Every language, side by side](https://aaryaganesh1203.github.io/pdf-polyglot/scores.html).

| | Drawn correctly | Exact to every dot and accent | Copied correctly | Sentences with no mistakes |
|---|---|---|---|---|
| **pdf-polyglot** 0.1.0 | 100% | 100% | 99.8% | 1,200 of 1,200 |
| @cantoo/pdf-lib 2.11.1 | 95.2% | 89.6% | 94.3% | 960 of 1,200 |
| pdf-lib 1.17.1 | 66.6% | 65.1% | 73.3% | 530 of 1,200 |

- **Drawn correctly:** each line is cut into word-size pieces and compared with the
  same line drawn by MuPDF and by Windows' own text engine. Every tool gets the
  better of the two results. Small differences, such as a dot placed a little too
  high, are forgiven.
- **Copied correctly:** the text that comes back when it is copied in Chrome's PDF engine.
- A sentence that makes a tool crash counts as 0. That happens to pdf-lib only.
- @cantoo/pdf-lib uses the setup its README recommends.

We wrote this test ourselves and used an earlier run of it to fix a bug in
pdf-polyglot. MuPDF uses the same shaping engine as pdf-polyglot; judged by Windows
alone, pdf-polyglot scores 99.8%. The test covers one font per language, has almost
no numbers, and has not been checked by native readers. Run it yourself:
`cd benchmark && npm install && npm start`, then see `score.py`.
The texts come from [eric-muller/udhr](https://github.com/eric-muller/udhr).

> Early version. If text in your language looks wrong, please open an issue with
> the text and the font you used.

Not on npm yet. Install it from GitHub:

```
npm install github:aaryaganesh1203/pdf-polyglot pdf-lib
```

```js
import { PDFDocument } from 'pdf-lib';
import { embedPolyglotFont } from 'pdf-polyglot';

const doc = await PDFDocument.create();
const page = doc.addPage();
const font = embedPolyglotFont(doc, ttfBytes);

font.drawText(page, 'שלום עולם 2026', { x: 50, y: 700, size: 24 });
await doc.save();
```

`ttfBytes` is the content of a `.ttf` font that covers your language, such as one
of the [Noto fonts](https://fonts.google.com/noto). Works in Node.js 20.17 or
newer and in browsers (tested with Vite). TypeScript types are included.

In a CommonJS project, load it with `await import('pdf-polyglot')`, because
`require()` does not work. You can still `require()` pdf-lib itself.

### Wrapping and alignment

```js
const box = { x: 50, y: 700, size: 12, maxWidth: 300 };
const { height } = font.drawText(page, longText, box);
font.drawText(page, 'Next paragraph', { ...box, y: box.y - height });
```

![Wrapped paragraphs in five languages](wrapping.png)

| Option | Meaning |
|---|---|
| `x`, `y` | Left edge, and baseline of the first line |
| `size` | Font size in points, 12 by default |
| `maxWidth` | Wrap lines to this width. Thai wraps between words |
| `lineHeight` | Distance between lines. Uses the font's own by default |
| `align` | `'start'` (default), `'left'`, `'center'` or `'right'`. `'start'` is right for right-to-left text |
| `direction` | `'ltr'` or `'rtl'`. Detected by default |
| `color` | A pdf-lib color |

`font.measureText(text, options)` returns `{ width, height, lineCount }` without
drawing. Only the characters you use are stored in the PDF.

Shaping is done by [HarfBuzz](https://www.npmjs.com/package/harfbuzzjs) and text
direction by [bidi-js](https://www.npmjs.com/package/bidi-js).

## Known gaps

- No justified text, hyphenation or automatic page breaks.
- You choose the font. One font per call, with no automatic fallback to a second.
- `.ttf` only: no `.otf` (CFF), `.ttc` or web fonts.
- Copying works in Chrome's PDF engine, but lines that mix left-to-right and
  right-to-left text can come out in a different order. Firefox's reader flips
  brackets in right-to-left text and adds a few spaces in Hindi and Thai. The
  page itself looks right.
- No form fields and no rotation.
- Adds about 0.4 MB (compressed) to a website, including pdf-lib.

## Development

```
npm install
npm test
```

To run the try-it page on your computer: `cd playground && npm install && npm run dev`
(run `npm install` in the main folder first).
