'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, 'overlay/src/shared', file), 'utf8');
const { validateDiagramSpec } = require(path.join(root, 'overlay/src/shared/diagram-spec.js'));

// Minimal SVG stand-in: enough structure to inspect what the renderer builds.
class FakeElement {
  constructor(name) { this.tagName = name; this.attributes = {}; this.children = []; this.textContent = ''; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  append(...nodes) { this.children.push(...nodes); }
  all(list = []) { for (const child of this.children) { list.push(child); child.all(list); } return list; }
}

function load() {
  const context = vm.createContext({ Math, Number, String, Object, Map, Set, Array, document: {
    createElementNS: (namespace, name) => { assert.equal(namespace, 'http://www.w3.org/2000/svg'); return new FakeElement(name); },
    createElement: () => ({ getContext: () => null }),
  } });
  const strip = (source) => source.replace(/^import .*$/gm, '').replace(/^export /gm, '');
  vm.runInContext(strip(read('diagram-layout.js')) + strip(read('diagram-render.js')) +
    '\nglobalThis.api = { layoutDiagram, wrapText, estimateWidth, renderDiagram, describe, outline, outlineText, rolesOf, PALETTE };', context);
  return context.api;
}
const api = load();

const permit = {
  titel: 'Aanvraag behandelen', bron: 'Fictief voorbeeld',
  stappen: [
    { id: 's', tekst: 'Aanvraag ontvangen', soort: 'start', rol: 'Balie' },
    { id: 'c', tekst: 'Is de aanvraag compleet?', soort: 'beslissing', rol: 'Balie' },
    { id: 'a', tekst: 'Aanvulling opvragen', rol: 'Balie' },
    { id: 't', tekst: 'Aanvraag toetsen', rol: 'Vergunningverlener' },
    { id: 'b', tekst: 'Besluit opstellen', soort: 'document', rol: 'Vergunningverlener' },
    { id: 'e', tekst: 'Afgerond', soort: 'einde' },
  ],
  pijlen: [
    { van: 's', naar: 'c' }, { van: 'c', naar: 'a', tekst: 'Nee' }, { van: 'a', naar: 'c' },
    { van: 'c', naar: 't', tekst: 'Ja' }, { van: 't', naar: 'b' }, { van: 'b', naar: 'e' }, { van: 'c', naar: 'e', tekst: 'Ingetrokken' },
  ],
};
const boxesOverlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const numbers = (d) => d.match(/-?\d+(?:\.\d+)?/g).map(Number);

test('layout places every step without overlap, inside the canvas, and follows the reading direction', () => {
  for (const richting of ['omlaag', 'rechts']) {
    const layout = api.layoutDiagram(validateDiagramSpec({ ...permit, richting }));
    assert.equal(layout.nodes.length, permit.stappen.length);
    assert.equal(layout.edges.length, permit.pijlen.length);
    for (const node of layout.nodes) {
      assert.ok(node.x >= 0 && node.y >= 0 && node.x + node.w <= layout.width && node.y + node.h <= layout.height, `${richting}: ${node.id} binnen het vlak`);
      for (const other of layout.nodes) if (other !== node) assert.ok(!boxesOverlap(node, other), `${richting}: ${node.id} en ${other.id} overlappen`);
    }
    const by = Object.fromEntries(layout.nodes.map((node) => [node.id, node]));
    const axis = richting === 'rechts' ? 'x' : 'y';
    for (const [before, after] of [['s', 'c'], ['c', 't'], ['t', 'b'], ['b', 'e'], ['c', 'a']]) assert.ok(by[before][axis] < by[after][axis], `${richting}: ${before} voor ${after}`);
    for (const edge of layout.edges) {
      assert.ok(numbers(edge.d).every(Number.isFinite), edge.d);
      assert.match(edge.d, /^M[\d. -]+( [LC][\d. -]+)+$/);
    }
  }
});

test('a loop back to an earlier step keeps its direction: the arrow points at the earlier step', () => {
  const layout = api.layoutDiagram(validateDiagramSpec(permit));
  const by = Object.fromEntries(layout.nodes.map((node) => [node.id, node]));
  const back = layout.edges.find((edge) => edge.from === 'a' && edge.to === 'c');
  assert.equal(back.arrow.direction, 'omhoog');
  assert.ok(Math.abs(back.arrow.y - (by.c.y + by.c.h)) <= by.c.h / 2 + 1 && back.arrow.x > by.c.x && back.arrow.x < by.c.x + by.c.w);
  const forward = layout.edges.find((edge) => edge.from === 'c' && edge.to === 'a');
  assert.equal(forward.arrow.direction, 'omlaag');
  assert.equal(forward.label.text, 'Nee');
  // A long arrow that skips layers is routed around the steps in between.
  const skip = layout.edges.find((edge) => edge.from === 'c' && edge.to === 'e');
  assert.ok((skip.d.match(/[LC]/g) || []).length >= 3);
});

test('a pure cycle and several separate flows still produce a finite layout', () => {
  const cycle = validateDiagramSpec({ titel: 'Kringloop', stappen: [{ id: 'a', tekst: 'Plan' }, { id: 'b', tekst: 'Doe' }, { id: 'c', tekst: 'Check' }, { id: 'd', tekst: 'Verbeter' }],
    pijlen: [{ van: 'a', naar: 'b' }, { van: 'b', naar: 'c' }, { van: 'c', naar: 'd' }, { van: 'd', naar: 'a' }] });
  const layout = api.layoutDiagram(cycle);
  assert.ok(layout.width > 0 && layout.height > 0 && Number.isFinite(layout.width + layout.height));
  assert.equal(layout.edges.filter((edge) => edge.arrow.direction === 'omhoog').length, 1);
  const split = validateDiagramSpec({ titel: 'Twee stromen', stappen: [{ id: 'a', tekst: 'A' }, { id: 'b', tekst: 'B' }, { id: 'c', tekst: 'C' }, { id: 'd', tekst: 'D' }],
    pijlen: [{ van: 'a', naar: 'b' }, { van: 'c', naar: 'd' }] });
  const nodes = api.layoutDiagram(split).nodes;
  for (const node of nodes) for (const other of nodes) if (node !== other) assert.ok(!boxesOverlap(node, other));
});

test('the largest allowed diagram is laid out quickly', () => {
  const stappen = Array.from({ length: 40 }, (_, index) => ({ id: `s${index}`, tekst: `Stap ${index} met een wat langere omschrijving van het werk` }));
  const pijlen = [];
  for (let index = 1; index < 40; index++) pijlen.push({ van: `s${Math.floor((index - 1) / 2)}`, naar: `s${index}` });
  const seen = new Set(pijlen.map((pijl) => `${pijl.van}>${pijl.naar}`));
  for (let index = 0; pijlen.length < 80; index++) {
    const pijl = { van: `s${39 - (index % 40)}`, naar: `s${(index * 7 + 3 + Math.floor(index / 40)) % 40}` };
    if (pijl.van === pijl.naar || seen.has(`${pijl.van}>${pijl.naar}`)) continue;
    seen.add(`${pijl.van}>${pijl.naar}`); pijlen.push(pijl);
  }
  const started = Date.now();
  const layout = api.layoutDiagram(validateDiagramSpec({ titel: 'Groot', stappen, pijlen }));
  assert.ok(Date.now() - started < 2000, 'indeling binnen twee seconden');
  assert.equal(layout.nodes.length, 40);
  for (const node of layout.nodes) for (const other of layout.nodes) if (node !== other) assert.ok(!boxesOverlap(node, other));
});

test('long words are broken instead of leaving the shape, and text is never dropped', () => {
  const lines = api.wrapText('Omgevingsvergunningaanvraagbehandelingsprocedure starten', 80, (value) => api.estimateWidth(value));
  assert.ok(lines.length > 2);
  assert.equal(lines.join('').replace(/-/g, ''), 'Omgevingsvergunningaanvraagbehandelingsprocedurestarten');
  for (const line of lines) assert.ok(api.estimateWidth(line) <= 80 + 8, line);
});

test('rendering uses one shape per step kind, text nodes only, and role colours with a legend', () => {
  const spec = validateDiagramSpec({ ...permit, stappen: [...permit.stappen.slice(0, 5), { id: 'e', tekst: '<img src=x onerror=alert(1)>', soort: 'einde' }] });
  for (const options of [{}, { dark: true }, { standalone: true }]) {
    const diagram = api.renderDiagram(spec, options);
    const nodes = diagram.svg.all();
    for (const node of nodes) for (const [key, value] of Object.entries(node.attributes)) {
      assert.ok(!/NaN|Infinity|undefined/.test(value), `${node.tagName}[${key}]=${value}`);
      assert.ok(!/^on/i.test(key) && key !== 'href' && key !== 'xlink:href' && key !== 'style', key);
    }
    const allowed = new Set(['g', 'rect', 'polygon', 'path', 'text']);
    for (const node of nodes) assert.ok(allowed.has(node.tagName), node.tagName);
    const groups = nodes.filter((node) => 'data-gc-node' in node.attributes);
    assert.deepEqual([...groups.map((group) => group.children[0].tagName)], ['rect', 'polygon', 'rect', 'rect', 'path', 'rect']);
    assert.ok(nodes.some((node) => node.tagName === 'text' && node.textContent.includes('<img')), 'tekst blijft tekst');
    assert.deepEqual([...diagram.legend.map((item) => item.label)], ['Balie', 'Vergunningverlener']);
    assert.match(diagram.svg.attributes['aria-label'], /Aanvraag behandelen/);
    const palette = api.PALETTE[options.dark && !options.standalone ? 'dark' : 'light'];
    assert.equal(groups[2].children[0].attributes.fill, palette.roles[0][0]);
    assert.equal(groups[3].children[0].attributes.fill, palette.roles[1][0]);
    if (options.standalone) {
      assert.ok(nodes.some((node) => node.tagName === 'text' && node.textContent === spec.titel), 'titel in download');
      assert.ok(nodes.some((node) => node.tagName === 'text' && node.textContent === 'Bron: Fictief voorbeeld'), 'bron in download');
    }
  }
  assert.equal(api.renderDiagram(validateDiagramSpec({ ...permit, stappen: permit.stappen.map(({ rol, ...step }) => step) }), {}).legend.length, 0);
});

test('the text alternative lists every step with what follows it', () => {
  const spec = validateDiagramSpec(permit);
  const items = api.outline(spec);
  assert.equal(items.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(items[1])), { number: 2, text: 'Is de aanvraag compleet?', kind: 'Beslissing', role: 'Balie',
    next: [{ label: 'Nee', number: 3, text: 'Aanvulling opvragen' }, { label: 'Ja', number: 4, text: 'Aanvraag toetsen' }, { label: 'Ingetrokken', number: 6, text: 'Afgerond' }] });
  const text = api.outlineText(spec);
  assert.match(text, /^Aanvraag behandelen\n\n1\. Aanvraag ontvangen \[Start\] \(Balie\)\n {3}ga naar 2\. Is de aanvraag compleet\?/);
  assert.match(text, /\n {3}Nee: ga naar 3\. Aanvulling opvragen\n/);
  assert.match(text, /\n\nBron: Fictief voorbeeld$/);
  assert.match(api.describe(spec), /6 stappen, waarvan 1 beslissing\./);
});

test('chat integration renders from data only: no HTML injection, code execution or outside requests', () => {
  for (const file of ['diagrams.js', 'diagram-render.js', 'diagram-layout.js', 'diagram-spec.js']) {
    const source = read(file).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function|setAttribute\(\s*["']on|srcdoc|javascript:/, file);
    const addresses = source.split('http').length - 1;
    assert.equal(addresses, source.split('"http://www.w3.org/2000/svg"').length - 1, `${file}: geen externe adressen`);
  }
  const diagrams = read('diagrams.js');
  assert.equal(diagrams.match(/fetch\(/g).length, 1);
  assert.match(diagrams, /fetch\(POLICY_URL/);
  assert.match(diagrams, /policy\?\.tools\?\.diagram === true/);
  assert.doesNotMatch(read('diagram-render.js') + read('diagram-layout.js') + read('diagram-spec.js'), /fetch\(|XMLHttpRequest|import\(/);
});

test('overlay loads the diagram module and the stylesheet only hides code that is being shown as a diagram', () => {
  assert.match(fs.readFileSync(path.join(root, 'overlay/src/overlay.js'), 'utf8'), /import "\.\/shared\/diagrams\.js\?v=/);
  const css = read('diagrams.css');
  assert.match(css, /pre\[data-gc-diagram="ready"\] > :not\(\.gc-diagram\)/);
  assert.doesNotMatch(css, /pre\[data-gc-diagram="failed"\] > :not/);
  assert.doesNotMatch(css, /url\(|@import/);
});
