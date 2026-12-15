// Rekent de plaats van stappen en pijlen uit voor een gevalideerd diagram (zie diagram-spec.js).
// Zuivere rekenfunctie zonder DOM: lagen (elke stap onder zijn voorgangers), een volgorde per
// laag met zo min mogelijk kruisende pijlen, en vloeiende lijnen die om stappen heen lopen.
// Het rekent in "dwars" (binnen een laag) en "hoofd" (de leesrichting) en zet dat pas aan het
// eind om naar x en y, zodat omlaag en naar rechts dezelfde code delen.

export const FONT_SIZE = 13;
export const LINE_HEIGHT = 17;
export const LABEL_SIZE = 12;
const GAP_CROSS = 34;
const GAP_DUMMY = 18;
const GAP_MAIN = 46;
const PADDING = 12;
const ARROW = 9;

// Schatting voor omgevingen zonder canvas (tests, server). In de browser meet de weergave echt.
export function estimateWidth(text, size = FONT_SIZE, weight = 400) {
  let units = 0;
  for (const character of String(text)) {
    if (/[ijlI.,:;!'|()\[\] ]/.test(character)) units += 0.3;
    else if (/[mwMW@%]/.test(character)) units += 0.88;
    else if (/[A-Z0-9€?]/.test(character)) units += 0.64;
    else units += 0.54;
  }
  return units * size * (weight >= 600 ? 1.06 : 1);
}

export function wrapText(text, maxWidth, measure) {
  const lines = [];
  let line = "";
  const push = (word) => {
    // Een woord dat nergens past, wordt afgebroken in plaats van buiten de vorm te steken.
    while (measure(word) > maxWidth && word.length > 1) {
      let cut = word.length - 1;
      while (cut > 1 && measure(word.slice(0, cut) + "-") > maxWidth) cut--;
      lines.push(word.slice(0, cut) + "-");
      word = word.slice(cut);
    }
    line = word;
  };
  for (const word of String(text).split(" ")) {
    if (!line) { push(word); continue; }
    if (measure(`${line} ${word}`) <= maxWidth) line = `${line} ${word}`;
    else { lines.push(line); line = ""; push(word); }
  }
  if (line) lines.push(line);
  return lines;
}

function nodeBox(step, measure) {
  const kind = step.soort || "stap";
  const weight = kind === "start" || kind === "einde" ? 600 : 400;
  // Een lang woord mag de vorm iets verbreden; pas daarboven wordt het afgebroken.
  const longestWord = Math.max(...step.tekst.split(" ").map((word) => measure(word, FONT_SIZE, weight)));
  const maxText = Math.max(kind === "beslissing" ? 118 : 158, Math.min(longestWord + 1, 200));
  const lines = wrapText(step.tekst, maxText, (value) => measure(value, FONT_SIZE, weight));
  const textWidth = Math.max(...lines.map((line) => measure(line, FONT_SIZE, weight)));
  const textHeight = lines.length * LINE_HEIGHT;
  let w, h;
  if (kind === "beslissing") {
    // De tekst moet binnen de ruit passen: breedte- en hoogteaandeel samen onder de 1.
    w = Math.max(132, textWidth / 0.56); h = Math.max(72, textHeight / 0.4);
  } else if (kind === "start" || kind === "einde") {
    w = Math.max(96, textWidth + 40); h = textHeight + 18;
  } else {
    w = Math.max(112, textWidth + 28); h = textHeight + 22;
  }
  return { id: step.id, kind, role: step.rol, lines, w: Math.ceil(w), h: Math.ceil(h) };
}

// Pijlen die een kring sluiten ("terug naar stap 2") worden voor het indelen omgedraaid.
function orient(count, edges) {
  const out = Array.from({ length: count }, () => []);
  edges.forEach((edge, index) => out[edge.from].push(index));
  const state = new Array(count).fill(0);
  const reversed = new Array(edges.length).fill(false);
  for (let root = 0; root < count; root++) {
    if (state[root]) continue;
    const stack = [[root, 0]];
    state[root] = 1;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const [vertex, cursor] = frame;
      if (cursor >= out[vertex].length) { state[vertex] = 2; stack.pop(); continue; }
      frame[1]++;
      const edge = out[vertex][cursor];
      const target = edges[edge].to;
      if (state[target] === 1) reversed[edge] = true;
      else if (state[target] === 0) { state[target] = 1; stack.push([target, 0]); }
    }
  }
  return reversed;
}

function assignLayers(count, links) {
  const layer = new Array(count).fill(0);
  const indegree = new Array(count).fill(0);
  const out = Array.from({ length: count }, () => []);
  for (const link of links) { indegree[link.to]++; out[link.from].push(link.to); }
  const queue = [];
  for (let vertex = 0; vertex < count; vertex++) if (!indegree[vertex]) queue.push(vertex);
  const sources = [...queue];
  for (let head = 0; head < queue.length; head++) {
    const vertex = queue[head];
    for (const target of out[vertex]) {
      layer[target] = Math.max(layer[target], layer[vertex] + 1);
      if (!--indegree[target]) queue.push(target);
    }
  }
  // Een zijtak zonder voorganger komt vlak boven de stap waar hij op uitkomt.
  for (const vertex of sources) if (out[vertex].length) layer[vertex] = Math.max(0, Math.min(...out[vertex].map((target) => layer[target])) - 1);
  return layer;
}

function countCrossings(layers) {
  let total = 0;
  for (let index = 0; index + 1 < layers.length; index++) {
    const position = new Map(layers[index + 1].map((vertex, order) => [vertex, order]));
    const pairs = [];
    layers[index].forEach((vertex, order) => { for (const target of vertex.down) pairs.push([order, position.get(target.vertex)]); });
    for (let a = 0; a < pairs.length; a++) for (let b = a + 1; b < pairs.length; b++) {
      if ((pairs[a][0] - pairs[b][0]) * (pairs[a][1] - pairs[b][1]) < 0) total++;
    }
  }
  return total;
}

function orderLayers(layers) {
  let best = layers.map((layer) => [...layer]);
  let bestCrossings = countCrossings(layers);
  for (let sweep = 0; sweep < 24 && bestCrossings > 0; sweep++) {
    const downward = sweep % 2 === 0;
    for (let step = 1; step < layers.length; step++) {
      const index = downward ? step : layers.length - 1 - step;
      const reference = layers[downward ? index - 1 : index + 1];
      const position = new Map(reference.map((vertex, order) => [vertex, order]));
      const keyed = layers[index].map((vertex, order) => {
        const neighbours = (downward ? vertex.up : vertex.down).map((link) => position.get(link.vertex));
        const key = neighbours.length ? neighbours.reduce((sum, value) => sum + value, 0) / neighbours.length : order;
        return { vertex, key, order };
      });
      keyed.sort((a, b) => a.key - b.key || a.order - b.order);
      layers[index].splice(0, layers[index].length, ...keyed.map((item) => item.vertex));
    }
    const crossings = countCrossings(layers);
    if (crossings < bestCrossings) { bestCrossings = crossings; best = layers.map((layer) => [...layer]); }
  }
  best.forEach((layer, index) => layers[index].splice(0, layers[index].length, ...layer));
}

// Zet elke knoop zo dicht mogelijk bij zijn gewenste plek zonder de volgorde of de
// minimale tussenruimte te schenden (isotone regressie met samengevoegde blokken).
function placeLayer(layer, desired) {
  const offsets = [0];
  for (let index = 1; index < layer.length; index++) {
    const a = layer[index - 1], b = layer[index];
    offsets.push(offsets[index - 1] + (a.c + b.c) / 2 + (a.dummy || b.dummy ? GAP_DUMMY : GAP_CROSS));
  }
  const blocks = [];
  desired.forEach((value, index) => {
    blocks.push({ sum: value - offsets[index], count: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].count > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].count) {
      const last = blocks.pop();
      blocks[blocks.length - 1].sum += last.sum; blocks[blocks.length - 1].count += last.count;
    }
  });
  let index = 0;
  for (const block of blocks) for (let member = 0; member < block.count; member++, index++) layer[index].x = block.sum / block.count + offsets[index];
}

function positionCross(layers) {
  for (const layer of layers) placeLayer(layer, layer.map(() => 0));
  const wish = (vertex, links) => {
    if (!links.length) return vertex.x;
    let sum = 0, weight = 0;
    for (const link of links) {
      // Doorlopende lijnen wegen zwaarder, zodat lange pijlen recht blijven.
      const factor = vertex.dummy && link.vertex.dummy ? 4 : vertex.dummy || link.vertex.dummy ? 2 : 1;
      sum += link.vertex.x * factor; weight += factor;
    }
    return sum / weight;
  };
  for (let round = 0; round < 12; round++) {
    for (let index = 1; index < layers.length; index++) placeLayer(layers[index], layers[index].map((vertex) => wish(vertex, vertex.up)));
    for (let index = layers.length - 2; index >= 0; index--) placeLayer(layers[index], layers[index].map((vertex) => wish(vertex, vertex.down)));
  }
  // Slotronde van boven naar beneden: een stap met één voorganger komt er recht onder te staan.
  for (let index = 1; index < layers.length; index++) placeLayer(layers[index], layers[index].map((vertex) => wish(vertex, vertex.up)));
}

// Afstand van het midden tot de rand in de hoofdrichting, op dwarsafstand dx van het midden.
function boundary(vertex, dx) {
  const half = vertex.m / 2;
  if (vertex.dummy) return half;
  if (vertex.kind === "beslissing") return half * Math.max(0, 1 - Math.abs(dx) / (vertex.c / 2));
  if (vertex.kind === "start" || vertex.kind === "einde") {
    const radius = Math.min(vertex.c, vertex.m) / 2;
    const over = Math.abs(dx) - (vertex.c / 2 - radius);
    if (over > 0) return half - (radius - Math.sqrt(Math.max(0, radius * radius - over * over)));
  }
  return half;
}

function assignPorts(vertex) {
  for (const side of ["up", "down"]) {
    const links = [...vertex[side]].sort((a, b) => a.vertex.x - b.vertex.x || a.segment.index - b.segment.index);
    const span = vertex.dummy ? 0 : vertex.c * 0.46;
    links.forEach((link, index) => {
      const dx = links.length > 1 ? ((index + 1) / (links.length + 1) - 0.5) * span * (links.length > 2 ? 1.3 : 1) : 0;
      const port = { cross: vertex.x + dx, main: vertex.y + (side === "down" ? 1 : -1) * boundary(vertex, dx) };
      if (side === "down") link.segment.start = port; else link.segment.end = port;
    });
  }
}

const round = (value) => Math.round(value * 10) / 10;

export function layoutDiagram(spec, { measure = estimateWidth, padding = PADDING } = {}) {
  const horizontal = spec.richting === "rechts";
  const boxes = spec.stappen.map((step) => nodeBox(step, measure));
  const index = new Map(boxes.map((box, position) => [box.id, position]));
  const arrows = spec.pijlen.map((arrow) => ({ from: index.get(arrow.van), to: index.get(arrow.naar), text: arrow.tekst }));
  const reversed = orient(boxes.length, arrows);
  const links = arrows.map((arrow, position) => (reversed[position] ? { from: arrow.to, to: arrow.from } : { from: arrow.from, to: arrow.to }));
  const layerOf = assignLayers(boxes.length, links);

  const vertices = boxes.map((box, position) => ({
    ...box, dummy: false, layer: layerOf[position], c: horizontal ? box.h : box.w, m: horizontal ? box.w : box.h, up: [], down: [], x: 0, y: 0,
  }));
  const layers = Array.from({ length: Math.max(...layerOf) + 1 }, () => []);
  // Beginvolgorde: de volgorde waarin het model de stappen noemt; die volgt meestal het verhaal.
  for (const vertex of vertices) layers[vertex.layer].push(vertex);

  let segmentCount = 0;
  const connect = (upper, lower) => {
    const segment = { index: segmentCount++, upper, lower, start: null, end: null };
    upper.down.push({ vertex: lower, segment });
    lower.up.push({ vertex: upper, segment });
    return segment;
  };
  const routes = links.map((link, position) => {
    const source = vertices[link.from], target = vertices[link.to];
    const labelWidth = arrows[position].text ? measure(arrows[position].text, LABEL_SIZE, 500) + 12 : 0;
    const segments = [];
    let previous = source;
    for (let layer = source.layer + 1; layer < target.layer; layer++) {
      const dummy = { dummy: true, layer, c: 8, m: 0, up: [], down: [], x: 0, y: 0 };
      layers[layer].push(dummy);
      segments.push(connect(previous, dummy));
      previous = dummy;
    }
    segments.push(connect(previous, target));
    return { segments, reversed: reversed[position], text: arrows[position].text, labelWidth, from: boxes[arrows[position].from].id, to: boxes[arrows[position].to].id };
  });

  orderLayers(layers);
  positionCross(layers);

  // Hoofdrichting: lagen onder elkaar, met extra ruimte waar een pijltekst tussen moet passen.
  let cursor = 0;
  layers.forEach((layer, position) => {
    const size = Math.max(...layer.map((vertex) => vertex.m));
    if (position) {
      let gap = GAP_MAIN;
      for (const vertex of layer) for (const link of vertex.up) {
        const route = routes.find((candidate) => candidate.segments.includes(link.segment));
        if (!route || !route.text) continue;
        const labelled = route.reversed ? route.segments[route.segments.length - 1] : route.segments[0];
        if (labelled === link.segment) gap = Math.max(gap, horizontal ? route.labelWidth + 30 : 58);
      }
      cursor += gap;
    }
    for (const vertex of layer) { vertex.y = cursor + size / 2; vertex.band = size; }
    cursor += size;
  });
  for (const layer of layers) for (const vertex of layer) {
    if (vertex.dummy) vertex.m = vertex.band;
    assignPorts(vertex);
  }

  let shiftX = 0, shiftY = 0;
  const point = (cross, main) => (horizontal ? { x: main + shiftX, y: cross + shiftY } : { x: cross + shiftX, y: main + shiftY });

  // De lijn stopt vlak voor de punt van de pijl; de pijlpunt zelf raakt de stap.
  for (const route of routes) {
    const first = route.segments[0], last = route.segments[route.segments.length - 1];
    route.tip = route.reversed ? { ...first.start } : { ...last.end };
    if (route.reversed) first.start = { cross: first.start.cross, main: first.start.main + ARROW - 2 };
    else last.end = { cross: last.end.cross, main: last.end.main - (ARROW - 2) };
    if (route.text) {
      const segment = route.reversed ? last : first;
      route.label = { text: route.text, cross: (segment.start.cross + segment.end.cross) / 2, main: (segment.start.main + segment.end.main) / 2,
        c: horizontal ? 20 : route.labelWidth, m: horizontal ? route.labelWidth : 20 };
    }
  }
  // Pijlteksten die elkaar raken schuiven uit elkaar binnen de laag.
  const labels = routes.map((route) => route.label).filter(Boolean).sort((a, b) => a.cross - b.cross);
  for (let a = 0; a < labels.length; a++) for (let b = a + 1; b < labels.length; b++) {
    if (Math.abs(labels[a].main - labels[b].main) >= (labels[a].m + labels[b].m) / 2) continue;
    const overlap = (labels[a].c + labels[b].c) / 2 + 4 - (labels[b].cross - labels[a].cross);
    if (overlap > 0) { labels[a].cross -= overlap / 2; labels[b].cross += overlap / 2; }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (cross, main, c, m) => {
    const a = point(cross - c / 2, main - m / 2), b = point(cross + c / 2, main + m / 2);
    minX = Math.min(minX, a.x); minY = Math.min(minY, a.y); maxX = Math.max(maxX, b.x); maxY = Math.max(maxY, b.y);
  };
  for (const layer of layers) for (const vertex of layer) include(vertex.x, vertex.y, vertex.dummy ? 12 : vertex.c, vertex.dummy ? 12 : vertex.m);
  for (const label of labels) include(label.cross, label.main, label.c, label.m);
  shiftX = padding - minX; shiftY = padding - minY;

  const edges = routes.map((route) => {
    const parts = [];
    route.segments.forEach((segment, position) => {
      const a = segment.start, b = segment.end, middle = (a.main + b.main) / 2;
      const p0 = point(a.cross, a.main), p1 = point(a.cross, middle), p2 = point(b.cross, middle), p3 = point(b.cross, b.main);
      parts.push(`${position ? "L" : "M"}${round(p0.x)} ${round(p0.y)}`);
      if (Math.abs(a.cross - b.cross) < 0.5) parts.push(`L${round(p3.x)} ${round(p3.y)}`);
      else parts.push(`C${round(p1.x)} ${round(p1.y)} ${round(p2.x)} ${round(p2.y)} ${round(p3.x)} ${round(p3.y)}`);
    });
    const tip = point(route.tip.cross, route.tip.main);
    const arrow = { x: round(tip.x), y: round(tip.y), direction: horizontal ? (route.reversed ? "links" : "rechts") : (route.reversed ? "omhoog" : "omlaag") };
    let label = null;
    if (route.label) {
      const centre = point(route.label.cross, route.label.main);
      label = { text: route.text, x: round(centre.x), y: round(centre.y), w: Math.ceil(route.labelWidth), h: 20 };
    }
    return { from: route.from, to: route.to, d: parts.join(" "), arrow, label };
  });

  const nodes = vertices.map((vertex) => {
    const centre = point(vertex.x, vertex.y);
    return { id: vertex.id, kind: vertex.kind, role: vertex.role, lines: vertex.lines, x: round(centre.x - vertex.w / 2), y: round(centre.y - vertex.h / 2), w: vertex.w, h: vertex.h };
  });
  return { width: Math.ceil(maxX - minX + padding * 2), height: Math.ceil(maxY - minY + padding * 2), horizontal, nodes, edges, arrowSize: ARROW };
}
