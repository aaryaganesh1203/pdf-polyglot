export type FontBytes = Uint8Array | ArrayBuffer;

export interface MeasureOptions {
  /** Font size in points. Default 12. */
  size?: number;
  /** Wrap lines to this width, in points. */
  maxWidth?: number;
  /** Distance between lines, in points. Uses the font's own by default. */
  lineHeight?: number;
  /** Detected from the text by default. */
  direction?: 'ltr' | 'rtl';
}

/** A color made with rgb(), cmyk() or grayscale() from pdf-lib. */
export type Color = { type: string };

export interface DrawOptions extends MeasureOptions {
  /** Left edge. Default 0. */
  x?: number;
  /** Baseline of the first line. Default 0. */
  y?: number;
  color?: Color;
  /** 'start' (default) is right for right-to-left text, and left otherwise. */
  align?: 'start' | 'left' | 'center' | 'right';
}

export interface TextSize {
  /** Width of the longest line, in points. */
  width: number;
  /** Height of all lines, in points. */
  height: number;
  lineCount: number;
}

export interface PolyglotFont<Page> {
  drawText(page: Page, text: string, options?: DrawOptions): TextSize;
  measureText(text: string, options?: MeasureOptions): TextSize;
}

/**
 * Add a .ttf font to a document, ready to draw text in any language it covers.
 * Works with documents from pdf-lib and @cantoo/pdf-lib.
 */
export function embedPolyglotFont<Page>(
  pdfDoc: { addPage(...args: any[]): Page },
  bytes: FontBytes,
): PolyglotFont<Page>;
