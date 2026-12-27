import { readFileSync } from 'node:fs';

// One line in each tested language. The Chinese, Japanese and Korean fonts are cut
// down to the characters used here, to keep this folder small.
export const samples = JSON.parse(readFileSync(new URL('./samples.json', import.meta.url), 'utf8'));
export const read = (sample) => readFileSync(new URL(`./fonts/${sample.file}`, import.meta.url));
