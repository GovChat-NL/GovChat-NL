'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, 'overlay/src/shared', file), 'utf8');
const { validateChartSpec } = require(path.join(root, 'overlay/src/shared/chart-spec.js'));

// Minimal SVG stand-in: enough structure to inspect what the renderer builds.
class FakeElement {
  constructor(name) { this.tagName = name; this.attributes = {}; this.children = []; this.textContent = ''; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  append(...nodes) { this.children.push(...nodes); }
  all(list = []) { for (const child of this.children) { list.push(child); child.all(list); } return list; }
  querySelector(selector) { const key = selector.slice(1, -1); return this.all().find((node) => key in node.attributes) || null; }
}

function loadRenderer() {
  const context = vm.createContext({ Intl, Math, Number, String, Object, document: {
    createElementNS: (namespace, name) => { assert.equal(namespace, 'http://www.w3.org/2000/svg'); return new FakeElement(name); },
    createElement: () => ({ getContext: () => null }),
  } });
  vm.runInContext(read('chart-render.js').replace(/^export /gm, '') +
    '\nglobalThis.api = { renderChart, niceTicks, formatValue, tableData, toCsv, describe, PALETTE };', context);
  return context.api;
}
const api = loadRenderer();

const specs = {
  staaf: { type: 'staaf', titel: 'Aanvragen', categorieen: ['Q1', 'Q2', 'Q3'], reeksen: [{ naam: 'A', waarden: [4, -2, 0] }, { naam: 'B', waarden: [1, 2, 3] }] },
  gestapeld: { type: 'staaf', gestapeld: true, titel: 'Gestapeld', categorieen: ['a', 'b'], reeksen: [{ naam: 'A', waarden: [1, 2] }, { naam: 'B', waarden: [3, 0] }] },
  balk: { type: 'balk', titel: 'Meldingen', categorieen: ['Afval en zwerfvuil', 'Verlichting'], reeksen: [{ waarden: [1840, 1320] }], bron: 'Fictief' },
  lijn: { type: 'lijn', titel: 'Inwoners', eenheid: 'inwoners', categorieen: ['2021', '2022', '2023', '2024'], reeksen: [{ naam: 'A', waarden: [41200, null, 42100, 42800] }] },
  vlak: { type: 'vlak', gestapeld: true, titel: 'Energie', categorieen: ['2023', '2024'], reeksen: [{ naam: 'Zon', waarden: [12, 18] }, { naam: 'Wind', waarden: [30, 32] }] },
  cirkel: { type: 'cirkel', titel: 'Verdeling', categorieen: ['A', 'B', 'C'], reeksen: [{ waarden: [50, 30, 20] }] },
  ring: { type: 'ring', titel: 'Alles', eenheid: '€', categorieen: ['A', 'B'], reeksen: [{ waarden: [10, 0] }] },
};

test('every chart type renders finite geometry, one hover target per data point and a text label', () => {
  for (const [name, input] of Object.entries(specs)) {
    const spec = validateChartSpec(input);
    for (const options of [{ width: 640 }, { width: 280, dark: true }, { width: 800, standalone: true }]) {
      const chart = api.renderChart(spec, options);
      const nodes = chart.svg.all();
      for (const node of nodes) for (const [key, value] of Object.entries(node.attributes)) {
        assert.ok(!/NaN|Infinity|undefined/.test(value), `${name}: ${node.tagName}[${key}]=${value}`);
      }
      assert.ok(chart.height > 0 && Number.isFinite(chart.height), name);
      const targets = nodes.filter((node) => 'data-gc-tip' in node.attributes);
      assert.ok(targets.length >= 1 && targets.every((node) => chart.tips[Number(node.attributes['data-gc-tip'])]), name);
      assert.match(chart.svg.attributes['aria-label'], new RegExp(spec.titel));
      if (options.standalone) assert.ok(nodes.some((node) => node.tagName === 'text' && node.textContent === spec.titel), `${name}: titel in download`);
    }
  }
  assert.equal(api.renderChart(validateChartSpec(specs.staaf), {}).tips.length, 3);
  assert.equal(api.renderChart(validateChartSpec(specs.ring), {}).legend.length, 2);
});

test('series colours follow the series order and switch with the theme; downloads are always light', () => {
  const spec = validateChartSpec(specs.staaf);
  const fills = (options) => new Set(api.renderChart(spec, options).svg.all().filter((node) => node.tagName === 'path').map((node) => node.attributes.fill));
  assert.deepEqual([...fills({})].sort(), [...api.PALETTE.light.series].slice(0, 2).sort());
  assert.deepEqual([...fills({ dark: true })].sort(), [...api.PALETTE.dark.series].slice(0, 2).sort());
  assert.deepEqual([...fills({ dark: true, standalone: true })].sort(), [...api.PALETTE.light.series].slice(0, 2).sort());
});

test('axis ticks are round, ordered and cover the data', () => {
  for (const [min, max] of [[0, 521], [0, 1], [-35, 80], [41200, 46900], [0, 0.07], [0, 1e12], [5, 5]]) {
    const ticks = api.niceTicks(min, max);
    assert.ok(ticks[0] <= min && ticks[ticks.length - 1] >= max, `${min}-${max}: ${ticks}`);
    assert.ok(ticks.length >= 2 && ticks.length <= 12, `${min}-${max}: ${ticks.length}`);
    assert.ok(ticks.every((tick, index) => !index || tick > ticks[index - 1]));
  }
  assert.deepEqual([...api.niceTicks(0, 521)], [0, 200, 400, 600]);
});

test('values use Dutch number formatting and the unit in the right place', () => {
  assert.equal(api.formatValue(1234.5, undefined), '1.234,5');
  assert.equal(api.formatValue(92.4, '%'), '92,4%');
  assert.equal(api.formatValue(1200, '€'), '€ 1.200');
  assert.equal(api.formatValue(46900, 'inwoners'), '46.900 inwoners');
  assert.equal(api.formatValue(null, '%'), 'geen gegevens');
});

test('table and CSV carry the same figures; CSV cells cannot become spreadsheet formulas', () => {
  const table = api.tableData(validateChartSpec(specs.lijn));
  assert.deepEqual([...table.head], ['Categorie', 'A']);
  assert.deepEqual(table.rows.map((row) => [...row]), [['2021', '41.200'], ['2022', ''], ['2023', '42.100'], ['2024', '42.800']]);
  const csv = api.toCsv(validateChartSpec({ type: 'staaf', titel: 'T', categorieen: ['=HYPERLINK("http://x")', '+1', '@a', '-cmd', 'a;b'], reeksen: [{ naam: 'N', waarden: [-5, 1.5, 2, 3, 4] }] }));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[1], '"\'=HYPERLINK(""http://x"")";-5');
  assert.equal(lines[2], "'+1;1,5");
  assert.equal(lines[3], "'@a;2");
  assert.equal(lines[4], "'-cmd;3");
  assert.equal(lines[5], '"a;b";4');
});

test('chat integration renders from data only: no HTML injection, code execution or outside requests', () => {
  for (const file of ['charts.js', 'chart-render.js', 'chart-spec.js']) {
    const source = read(file).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function|setAttribute\(\s*["']on|srcdoc|javascript:/, file);
    // De SVG-naamruimte is de enige toegestane URL-achtige tekst; daarbuiten mag geen adres voorkomen.
    assert.ok(!source.split('"http://www.w3.org/2000/svg"').join('').includes('://'), `${file}: geen externe adressen`);
  }
  const charts = read('charts.js');
  assert.equal(charts.match(/fetch\(/g).length, 1);
  assert.match(charts, /fetch\(POLICY_URL/);
  assert.match(charts, /policy\?\.tools\?\.chart === true/);
  assert.doesNotMatch(read('chart-render.js') + read('chart-spec.js'), /fetch\(|XMLHttpRequest|import\(/);
});

test('overlay loads the chart module and the stylesheet only hides code that is being shown as a chart', () => {
  assert.match(fs.readFileSync(path.join(root, 'overlay/src/overlay.js'), 'utf8'), /import "\.\/shared\/charts\.js\?v=/);
  const css = read('charts.css');
  assert.match(css, /pre\[data-gc-chart="ready"\] > :not\(\.gc-chart\)/);
  assert.doesNotMatch(css, /pre\[data-gc-chart="failed"\] > :not/);
  assert.doesNotMatch(css, /url\(|@import/);
});
