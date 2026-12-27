import samples from '../../test/samples.json';

const files = import.meta.glob(['../../test/fonts/*.ttf', '!../../test/fonts/NotoSans{SC,JP,KR}.ttf'], {
  query: '?url', import: 'default', eager: true,
});
// The full Chinese, Japanese and Korean fonts are 6 to 10 MB, so they are only fetched when needed.
const cdn = (name) => `https://cdn.jsdelivr.net/npm/@expo-google-fonts/noto-sans-${name.toLowerCase()}@0.4.4/400Regular/NotoSans${name}_400Regular.ttf`;
const large = { 'NotoSansSC.ttf': 'SC', 'NotoSansJP.ttf': 'JP', 'NotoSansKR.ttf': 'KR' };

const scripts = {
  Russian: 'Cyrillic', Ukrainian: 'Cyrillic', Greek: 'Greek', Armenian: 'Armenian', Japanese: 'Hiragana}\\p{Script=Katakana',
  Korean: 'Hangul', Chinese: 'Han', Georgian: 'Georgian', Amharic: 'Ethiopic', Bengali: 'Bengali', Gujarati: 'Gujarati',
  Punjabi: 'Gurmukhi', Telugu: 'Telugu', Kannada: 'Kannada', Malayalam: 'Malayalam', Sinhala: 'Sinhala', Khmer: 'Khmer',
  Burmese: 'Myanmar', Arabic: 'Arabic', Persian: 'Arabic', Hebrew: 'Hebrew', Hindi: 'Devanagari', Tamil: 'Tamil', Thai: 'Thai',
};

// What goes wrong in each sample line. See benchmark/ for how this was found.
const apart = 'Look at the first PDF: letters that belong together are pulled apart.';
const year = 'Look at the number: the year 2026 is printed as 6202 in the first PDF.';
const crash = 'pdf-lib stops with an error on this line, so there is no PDF at all.';
const problems = {
  'pdf-lib': {
    Arabic: `${year} Many letters are broken too.`, Persian: `${year} Many letters are broken too.`, Hebrew: year,
    Korean: 'Look at the first PDF: there is a wide gap after the first word.',
    Punjabi: crash, Sinhala: crash, Malayalam: 'Look at the first PDF: some letters are printed on top of each other.',
    Burmese: 'Look at the first PDF: some marks are attached to the wrong letter.',
    ...Object.fromEntries(['Bengali', 'Gujarati', 'Telugu', 'Kannada', 'Khmer', 'Hindi', 'Tamil', 'Thai'].map((l) => [l, apart])),
  },
  fork: {
    Arabic: year, Persian: year, Hebrew: year,
    Bengali: 'Look at the end of the first PDF: the letters of the last word overlap.',
    Burmese: 'Look at the first PDF: some marks are attached to the wrong letter.',
  },
};

export const languages = samples.map(({ name, file, text }) => ({
  name,
  text,
  script: scripts[name] && new RegExp(`[\\p{Script=${scripts[name]}}]`, 'u'),
  font: large[file] ? cdn(large[file]) : files[`../../test/fonts/${file}`],
  isLarge: file in large,
  problem: (tool) => problems[tool][name],
})).sort((a, b) => a.name.localeCompare(b.name));

/** The language to switch to when the text is in another script, or null to stay. */
export function detect(text, current) {
  if (current.script?.test(text)) return null;
  // Japanese also uses Chinese characters, so look for its own letters first.
  const order = ['Japanese', 'Arabic', 'Russian', ...languages.map((l) => l.name)];
  const name = order.find((n) => languages.find((l) => l.name === n).script?.test(text));
  return name ? languages.find((l) => l.name === name) : null;
}
