import results from '../../benchmark/results.json';

const percent = (n) => `${n}%`;
const element = (tag, props) => Object.assign(document.createElement(tag), props);

for (const span of document.querySelectorAll('#exact span')) span.textContent = percent(results.overall[span.dataset.tool].exact);
document.querySelector('#count').textContent = results.sentences.toLocaleString('en');
for (const dd of document.querySelectorAll('#overall dd')) dd.textContent = percent(results.overall[dd.dataset.tool].drawn);

const worstFirst = Object.entries(results.languages).sort(
  ([a, x], [b, y]) => x['pdf-lib'].drawn - y['pdf-lib'].drawn || x['cantoo-pdf-lib'].drawn - y['cantoo-pdf-lib'].drawn || a.localeCompare(b),
);

function cell(tool, score) {
  const td = element('td', { className: tool });
  const bar = element('span', { className: 'bar', ariaHidden: 'true' });
  bar.style.setProperty('--share', percent(score.drawn));
  td.append(element('span', { textContent: percent(score.drawn) }), bar);
  return td;
}

document.querySelector('tbody').append(
  ...worstFirst.map(([name, scores]) => {
    const row = element('tr', {});
    row.append(element('th', { scope: 'row', textContent: name }), ...['pdf-lib', 'pdf-polyglot', 'cantoo-pdf-lib'].map((t) => cell(t, scores[t])));
    return row;
  }),
);
