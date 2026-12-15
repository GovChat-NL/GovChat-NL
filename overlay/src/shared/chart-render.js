// Tekent een gevalideerde grafiekspecificatie (zie chart-spec.js) als SVG.
// Alles wordt opgebouwd met createElementNS en tekstknopen: geen innerHTML, geen
// externe bibliotheek, geen netwerkverkeer. De invoer moet al gevalideerd zijn.

const SVG_NS = "http://www.w3.org/2000/svg";

// Vaste volgorde van reekskleuren; de volgorde is gekozen op onderscheid bij kleurenblindheid.
export const PALETTE = Object.freeze({
  light: Object.freeze({
    series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
    surface: "#ffffff", text: "#191919", muted: "#666666", grid: "#e6e6e6", axis: "#b3b3b3",
  }),
  dark: Object.freeze({
    series: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
    surface: "#191919", text: "#efefef", muted: "#9c9c9c", grid: "#333333", axis: "#5c5c5c",
  }),
});

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";
const number = new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("nl-NL", { notation: "compact", maximumFractionDigits: 1 });

export function formatNumber(value) { return number.format(value); }

export function formatValue(value, unit) {
  if (value === null || value === undefined) return "geen gegevens";
  const text = formatNumber(value);
  if (!unit) return text;
  if (unit === "%") return `${text}%`;
  if (/^[€$£]$/.test(unit)) return `${unit} ${text}`;
  return `${text} ${unit}`;
}

function formatTick(value, span) {
  return Math.abs(span) >= 10000 ? compact.format(value) : formatNumber(value);
}

// Ronde asverdeling: geeft oplopende tikken die [min, max] omvatten.
export function niceTicks(min, max, target = 5) {
  if (!(max > min)) { max = min + 1; }
  const rough = (max - min) / Math.max(1, target);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) || 10 * power;
  const start = Math.floor(min / step + 1e-9) * step;
  const ticks = [];
  for (let index = 0; index < 50; index++) {
    const value = Number((start + index * step).toPrecision(12));
    ticks.push(value);
    if (value >= max - step * 1e-9) break;
  }
  return ticks;
}

let measureContext;
function textWidth(text, size = 11, weight = 400) {
  const value = String(text);
  try {
    if (measureContext === undefined) {
      measureContext = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    }
    if (measureContext) {
      measureContext.font = `${weight} ${size}px ${FONT}`;
      return measureContext.measureText(value).width;
    }
  } catch { measureContext = null; }
  return value.length * size * 0.56;
}

function truncate(text, maxWidth, size = 11) {
  let value = String(text);
  if (textWidth(value, size) <= maxWidth) return value;
  while (value.length > 1 && textWidth(`${value}…`, size) > maxWidth) value = value.slice(0, -1);
  return `${value.trimEnd()}…`;
}

function wrap(text, maxWidth, size, weight, maxLines = 3) {
  const lines = [];
  let line = "";
  for (const word of String(text).split(/\s+/)) {
    const candidate = line ? `${line} ${word}` : word;
    if (!line || textWidth(candidate, size, weight) <= maxWidth) line = candidate;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = `${lines[maxLines - 1]}…`; }
  return lines.map((item) => truncate(item, maxWidth, size));
}

function svg(name, attributes = {}, text) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined && value !== null) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = String(text);
  return node;
}
const round = (value) => Math.round(value * 100) / 100;

// Witte of bijna zwarte tekst, afhankelijk van de helderheid van de vulkleur.
function inkOn(hex) {
  const channel = (offset) => { const c = parseInt(hex.slice(offset, offset + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.36 ? "#191919" : "#ffffff";
}

// Rechthoek met alleen aan het data-uiteinde afgeronde hoeken; de basislijn blijft recht.
function barPath(x, y, width, height, end, radius = 4) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2, end === "left" || end === "right" ? height / 2 : width / 2,
    end === "left" || end === "right" ? width : height));
  const x2 = x + width, y2 = y + height;
  if (!r || end === "none") return `M${round(x)},${round(y)}H${round(x2)}V${round(y2)}H${round(x)}Z`;
  if (end === "top") return `M${round(x)},${round(y2)}V${round(y + r)}Q${round(x)},${round(y)} ${round(x + r)},${round(y)}H${round(x2 - r)}Q${round(x2)},${round(y)} ${round(x2)},${round(y + r)}V${round(y2)}Z`;
  if (end === "bottom") return `M${round(x)},${round(y)}V${round(y2 - r)}Q${round(x)},${round(y2)} ${round(x + r)},${round(y2)}H${round(x2 - r)}Q${round(x2)},${round(y2)} ${round(x2)},${round(y2 - r)}V${round(y)}Z`;
  if (end === "right") return `M${round(x)},${round(y)}H${round(x2 - r)}Q${round(x2)},${round(y)} ${round(x2)},${round(y + r)}V${round(y2 - r)}Q${round(x2)},${round(y2)} ${round(x2 - r)},${round(y2)}H${round(x)}Z`;
  return `M${round(x2)},${round(y)}H${round(x + r)}Q${round(x)},${round(y)} ${round(x)},${round(y + r)}V${round(y2 - r)}Q${round(x)},${round(y2)} ${round(x + r)},${round(y2)}H${round(x2)}Z`;
}

function seriesName(spec, index) { return spec.reeksen[index].naam || spec.y_as || spec.titel; }

function valueDomain(spec) {
  const stacked = spec.gestapeld === true;
  let min = 0, max = 0;
  if (stacked) {
    spec.categorieen.forEach((_, point) => { max = Math.max(max, spec.reeksen.reduce((sum, series) => sum + (series.waarden[point] || 0), 0)); });
  } else {
    const values = spec.reeksen.flatMap((series) => series.waarden).filter((value) => value !== null);
    min = Math.min(...values); max = Math.max(...values);
    // Staven beginnen altijd bij nul. Lijnen ook, tenzij de waarden dicht bij elkaar ver van nul liggen.
    const zoomable = spec.type === "lijn" && min > 0 && min > max * 0.6;
    if (!zoomable) { min = Math.min(0, min); max = Math.max(0, max); }
  }
  if (min === max) max = min + 1;
  return niceTicks(min, max, 5);
}

function tipRows(spec, colors, point) {
  return spec.reeksen.map((series, index) => ({ color: colors.series[index], name: seriesName(spec, index), value: formatValue(series.waarden[point], spec.eenheid) }));
}

function axisCaption(spec) { return spec.y_as || (spec.eenheid && !/^[%€$£]$/.test(spec.eenheid) ? spec.eenheid : ""); }
function tickLabel(spec, value, span) {
  const label = formatTick(value, span);
  if (spec.eenheid === "%") return `${label}%`;
  if (/^[€$£]$/.test(spec.eenheid || "")) return `${spec.eenheid} ${label}`;
  return label;
}

// Staaf-, lijn- en vlakdiagram: categorieën horizontaal, waarden verticaal.
function drawVertical(spec, width, colors, tips) {
  const ticks = valueDomain(spec);
  const lo = ticks[0], hi = ticks[ticks.length - 1], span = hi - lo;
  const labels = ticks.map((tick) => tickLabel(spec, tick, span));
  const count = spec.categorieen.length;
  const left = Math.ceil(Math.max(...labels.map((label) => textWidth(label)))) + 12;
  const right = 14, top = axisCaption(spec) ? 30 : 14;
  const plotWidth = width - left - right;
  const band = plotWidth / count;
  const widest = Math.max(...spec.categorieen.map((label) => textWidth(label)));
  const rotated = widest > band - 6 && band >= 15;
  const every = rotated || widest <= band - 6 ? 1 : Math.ceil((Math.min(widest, 70) + 10) / band);
  const rotatedRoom = rotated ? Math.min(78, Math.ceil(Math.min(widest, 110) * 0.64) + 14) : 0;
  const bottom = (rotated ? rotatedRoom : 24) + (spec.x_as ? 20 : 0);
  const plotHeight = Math.round(Math.max(170, Math.min(280, width * 0.42)));
  const height = top + plotHeight + bottom;
  const y = (value) => top + plotHeight - ((value - lo) / span) * plotHeight;
  const x = (point) => left + band * (point + 0.5);
  const root = svg("g");

  ticks.forEach((tick, index) => {
    root.append(svg("line", { x1: left, x2: width - right, y1: round(y(tick)), y2: round(y(tick)), stroke: tick === 0 ? colors.axis : colors.grid, "stroke-width": 1 }));
    root.append(svg("text", { x: left - 8, y: round(y(tick)) + 4, "text-anchor": "end", "font-size": 11, fill: colors.muted }, labels[index]));
  });
  if (axisCaption(spec)) root.append(svg("text", { x: 0, y: 12, "font-size": 11, fill: colors.muted }, truncate(axisCaption(spec), width - 20)));
  spec.categorieen.forEach((label, point) => {
    if (point % every) return;
    const baseline = top + plotHeight + 16;
    if (rotated) {
      root.append(svg("text", { x: round(x(point)), y: baseline - 4, "text-anchor": "end", "font-size": 11, fill: colors.muted,
        transform: `rotate(-40 ${round(x(point))} ${baseline - 4})` }, truncate(label, 110)));
    } else {
      root.append(svg("text", { x: round(x(point)), y: baseline, "text-anchor": "middle", "font-size": 11, fill: colors.muted }, truncate(label, Math.max(band * every - 6, 24))));
    }
  });
  if (spec.x_as) root.append(svg("text", { x: left + plotWidth / 2, y: height - 4, "text-anchor": "middle", "font-size": 11, fill: colors.muted }, truncate(spec.x_as, plotWidth)));

  const zero = y(Math.max(lo, Math.min(hi, 0)));
  const seriesCount = spec.reeksen.length;
  if (spec.type === "staaf") {
    const stacked = spec.gestapeld === true;
    const slots = stacked ? 1 : seriesCount;
    const thickness = Math.max(1, Math.min(24, (band * 0.72 - 2 * (slots - 1)) / slots));
    const groupWidth = thickness * slots + 2 * (slots - 1);
    spec.categorieen.forEach((_, point) => {
      let sum = 0;
      const topIndex = stacked ? spec.reeksen.reduce((last, series, index) => (series.waarden[point] > 0 ? index : last), -1) : -1;
      spec.reeksen.forEach((series, index) => {
        const value = series.waarden[point];
        if (!value) return;
        const barX = x(point) - groupWidth / 2 + (stacked ? 0 : index * (thickness + 2));
        if (stacked) {
          const y1 = y(sum + value), y0 = y(sum) - (sum > 0 ? 2 : 0);
          sum += value;
          if (y0 - y1 < 0.5) return;
          root.append(svg("path", { d: barPath(barX, y1, thickness, y0 - y1, index === topIndex ? "top" : "none"), fill: colors.series[index] }));
        } else {
          const y1 = Math.min(y(value), zero), barHeight = Math.max(1, Math.abs(y(value) - zero));
          root.append(svg("path", { d: barPath(barX, y1, thickness, barHeight, value >= 0 ? "top" : "bottom"), fill: colors.series[index] }));
        }
      });
    });
    if (seriesCount === 1 && count <= 16) {
      const values = spec.reeksen[0].waarden.map((value) => formatValue(value, spec.eenheid));
      if (Math.max(...values.map((value) => textWidth(value))) <= band - 4) {
        spec.reeksen[0].waarden.forEach((value, point) => {
          root.append(svg("text", { x: round(x(point)), y: round(value >= 0 ? y(value) - 6 : y(value) + 14), "text-anchor": "middle", "font-size": 11, "font-weight": 600, fill: colors.text }, values[point]));
        });
      }
    }
  } else {
    const stacked = spec.gestapeld === true;
    const sums = spec.categorieen.map(() => 0);
    const layers = spec.reeksen.map((series) => series.waarden.map((value, point) => {
      if (value === null) return null;
      const base = stacked ? sums[point] : Math.max(lo, Math.min(hi, 0));
      if (stacked) sums[point] += value;
      return { x: x(point), y: y(stacked ? sums[point] : value), base: y(base) };
    }));
    const segments = (points) => {
      const result = []; let current = [];
      for (const point of points) { if (point) current.push(point); else if (current.length) { result.push(current); current = []; } }
      if (current.length) result.push(current);
      return result;
    };
    const path = (points) => points.map((point, index) => `${index ? "L" : "M"}${round(point.x)},${round(point.y)}`).join("");
    if (spec.type === "vlak") {
      layers.forEach((points, index) => segments(points).forEach((segment) => {
        const back = segment.slice().reverse().map((point) => `L${round(point.x)},${round(point.base)}`).join("");
        root.append(svg("path", { d: `${path(segment)}${back}Z`, fill: colors.series[index], "fill-opacity": stacked ? 0.32 : 0.12 }));
      }));
    }
    layers.forEach((points, index) => {
      segments(points).forEach((segment) => root.append(svg("path", { d: path(segment), fill: "none", stroke: colors.series[index], "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" })));
      const lonely = (point) => points[point] && !points[point - 1] && !points[point + 1];
      points.forEach((point, position) => {
        if (point && (count <= 24 || lonely(position))) root.append(svg("circle", { cx: round(point.x), cy: round(point.y), r: 4, fill: colors.series[index], stroke: colors.surface, "stroke-width": 2 }));
      });
    });
  }

  // Onzichtbare trefvlakken per categorie; groter dan de markering zelf.
  spec.categorieen.forEach((label, point) => {
    tips.push({ title: label, rows: tipRows(spec, colors, point) });
    root.append(svg("rect", { x: round(left + band * point), y: top, width: round(band), height: plotHeight, fill: "transparent", "data-gc-tip": tips.length - 1,
      ...(spec.type === "staaf" ? {} : { "data-gc-guide": round(x(point)) }) }));
  });
  return { root, height, guide: spec.type === "staaf" ? null : { y1: top, y2: top + plotHeight } };
}

// Balkdiagram: categorieën verticaal, waarden horizontaal. Geschikt voor lange labels.
function drawHorizontal(spec, width, colors, tips) {
  const ticks = valueDomain(spec);
  const lo = ticks[0], hi = ticks[ticks.length - 1], span = hi - lo;
  const stacked = spec.gestapeld === true;
  const seriesCount = spec.reeksen.length;
  const slots = stacked ? 1 : seriesCount;
  const single = seriesCount === 1;
  const values = single ? spec.reeksen[0].waarden.map((value) => formatValue(value, spec.eenheid)) : [];
  const left = Math.ceil(Math.min(width * 0.38, Math.max(...spec.categorieen.map((label) => textWidth(label, 12))))) + 10;
  const right = single ? Math.ceil(Math.max(...values.map((value) => textWidth(value, 11, 600)))) + 12 : 16;
  const top = axisCaption(spec) ? 30 : 8;
  const thickness = Math.min(20, slots === 1 ? 20 : 14);
  const row = thickness * slots + 2 * (slots - 1) + 14;
  const plotHeight = row * spec.categorieen.length;
  const bottom = 24 + (spec.x_as ? 18 : 0);
  const height = top + plotHeight + bottom;
  const plotWidth = Math.max(40, width - left - right);
  const x = (value) => left + ((value - lo) / span) * plotWidth;
  const zero = x(Math.max(lo, Math.min(hi, 0)));
  const root = svg("g");
  const minGap = Math.max(...ticks.map((tick) => textWidth(tickLabel(spec, tick, span)))) + 10;
  const every = Math.max(1, Math.ceil(minGap / (plotWidth / (ticks.length - 1))));
  ticks.forEach((tick, index) => {
    root.append(svg("line", { x1: round(x(tick)), x2: round(x(tick)), y1: top, y2: top + plotHeight, stroke: tick === 0 ? colors.axis : colors.grid, "stroke-width": 1 }));
    if (index % every === 0) root.append(svg("text", { x: round(x(tick)), y: top + plotHeight + 16, "text-anchor": "middle", "font-size": 11, fill: colors.muted }, tickLabel(spec, tick, span)));
  });
  if (axisCaption(spec)) root.append(svg("text", { x: 0, y: 12, "font-size": 11, fill: colors.muted }, truncate(axisCaption(spec), width - 20)));
  if (spec.x_as) root.append(svg("text", { x: left + plotWidth / 2, y: height - 4, "text-anchor": "middle", "font-size": 11, fill: colors.muted }, truncate(spec.x_as, plotWidth)));
  spec.categorieen.forEach((label, point) => {
    const rowTop = top + row * point, barTop = rowTop + 7;
    root.append(svg("text", { x: left - 8, y: round(rowTop + row / 2 + 4), "text-anchor": "end", "font-size": 12, fill: colors.text }, truncate(label, left - 10, 12)));
    let sum = 0;
    const lastIndex = stacked ? spec.reeksen.reduce((last, series, index) => (series.waarden[point] > 0 ? index : last), -1) : -1;
    spec.reeksen.forEach((series, index) => {
      const value = series.waarden[point];
      if (!value) return;
      if (stacked) {
        const x0 = x(sum) + (sum > 0 ? 2 : 0), x1 = x(sum + value);
        sum += value;
        if (x1 - x0 < 0.5) return;
        root.append(svg("path", { d: barPath(x0, barTop, x1 - x0, thickness, index === lastIndex ? "right" : "none"), fill: colors.series[index] }));
      } else {
        const start = Math.min(x(value), zero), barWidth = Math.max(1, Math.abs(x(value) - zero));
        root.append(svg("path", { d: barPath(start, barTop + index * (thickness + 2), barWidth, thickness, value >= 0 ? "right" : "left"), fill: colors.series[index] }));
      }
    });
    if (single) {
      const value = spec.reeksen[0].waarden[point];
      root.append(svg("text", { x: round(value >= 0 ? x(value) + 6 : zero + 6), y: round(barTop + thickness / 2 + 4), "font-size": 11, "font-weight": 600, fill: colors.text }, values[point]));
    }
    tips.push({ title: label, rows: tipRows(spec, colors, point) });
    root.append(svg("rect", { x: 0, y: rowTop, width, height: row, fill: "transparent", "data-gc-tip": tips.length - 1 }));
  });
  return { root, height, guide: null };
}

// Cirkel- en ringdiagram: delen van een geheel.
function drawRound(spec, width, colors, tips, legend) {
  const values = spec.reeksen[0].waarden;
  const total = values.reduce((sum, value) => sum + value, 0);
  const size = Math.min(width, 260);
  const radius = size / 2 - 4, inner = spec.type === "ring" ? radius * 0.6 : 0;
  const cx = width / 2, cy = size / 2;
  const root = svg("g");
  const point = (angle, r) => `${round(cx + r * Math.sin(angle))},${round(cy - r * Math.cos(angle))}`;
  let angle = 0;
  values.forEach((value, index) => {
    const share = value / total;
    const percent = `${formatNumber(Math.round(share * 1000) / 10)}%`;
    legend.push({ color: colors.series[index], label: spec.categorieen[index], detail: `${percent} · ${formatValue(value, spec.eenheid)}` });
    if (!(value > 0)) return;
    const start = angle, end = angle + share * Math.PI * 2;
    angle = end;
    tips.push({ title: spec.categorieen[index], rows: [{ color: colors.series[index], name: percent, value: formatValue(value, spec.eenheid) }] });
    const attributes = { fill: colors.series[index], stroke: colors.surface, "stroke-width": 2, "stroke-linejoin": "round", "data-gc-tip": tips.length - 1 };
    if (share > 0.9999) {
      // Eén deel van 100%: een boog van 360 graden valt weg, teken daarom een volle cirkel of ring.
      if (inner) root.append(svg("circle", { cx, cy, r: (radius + inner) / 2, fill: "none", stroke: colors.series[index], "stroke-width": radius - inner, "data-gc-tip": tips.length - 1 }));
      else root.append(svg("circle", { cx, cy, r: radius, ...attributes }));
    } else {
      const large = end - start > Math.PI ? 1 : 0;
      const d = inner
        ? `M${point(start, radius)}A${radius},${radius} 0 ${large} 1 ${point(end, radius)}L${point(end, inner)}A${inner},${inner} 0 ${large} 0 ${point(start, inner)}Z`
        : `M${round(cx)},${round(cy)}L${point(start, radius)}A${radius},${radius} 0 ${large} 1 ${point(end, radius)}Z`;
      root.append(svg("path", { d, ...attributes }));
    }
    if (end - start >= 0.42) {
      const middle = (start + end) / 2, r = inner ? (radius + inner) / 2 : radius * 0.66;
      const [tx, ty] = point(middle, r).split(",").map(Number);
      root.append(svg("text", { x: tx, y: ty + 4, "text-anchor": "middle", "font-size": 12, "font-weight": 600, fill: inkOn(colors.series[index]), "pointer-events": "none" }, percent));
    }
  });
  if (inner) {
    root.append(svg("text", { x: cx, y: cy + 2, "text-anchor": "middle", "font-size": 18, "font-weight": 600, fill: colors.text }, truncate(formatValue(total, spec.eenheid), inner * 1.8, 18)));
    root.append(svg("text", { x: cx, y: cy + 20, "text-anchor": "middle", "font-size": 11, fill: colors.muted }, "totaal"));
  }
  return { root, height: size, guide: null };
}

// Bouwt de SVG. Met standalone: true komen titel, legenda en bron ín de afbeelding (voor de download).
export function renderChart(spec, { width = 640, dark = false, standalone = false } = {}) {
  const colors = dark && !standalone ? PALETTE.dark : PALETTE.light;
  const tips = [], legend = [];
  const padding = standalone ? 24 : 0;
  const inner = Math.max(240, Math.round(width)) - padding * 2;
  const drawing = spec.type === "balk" ? drawHorizontal(spec, inner, colors, tips)
    : spec.type === "cirkel" || spec.type === "ring" ? drawRound(spec, inner, colors, tips, legend)
      : drawVertical(spec, inner, colors, tips);
  if (!legend.length && spec.reeksen.length > 1) spec.reeksen.forEach((series, index) => legend.push({ color: colors.series[index], label: series.naam, detail: "" }));

  const root = svg("svg", { xmlns: SVG_NS, role: "img", "font-family": FONT });
  let offset = padding, total = inner + padding * 2;
  if (standalone) {
    root.append(svg("rect", { x: 0, y: 0, width: total, height: 10, fill: colors.surface, "data-gc-background": "" }));
    for (const line of wrap(spec.titel, inner, 17, 600, 3)) { offset += 18; root.append(svg("text", { x: padding, y: offset, "font-size": 17, "font-weight": 600, fill: colors.text }, line)); offset += 5; }
    if (spec.ondertitel) for (const line of wrap(spec.ondertitel, inner, 12, 400, 3)) { offset += 15; root.append(svg("text", { x: padding, y: offset, "font-size": 12, fill: colors.muted }, line)); }
    offset += 12;
    if (legend.length) {
      let x = padding; offset += 12;
      for (const item of legend) {
        const label = item.detail ? `${item.label} (${item.detail})` : item.label;
        const itemWidth = 16 + textWidth(label, 12) + 18;
        if (x > padding && x + itemWidth > padding + inner) { x = padding; offset += 20; }
        root.append(svg("rect", { x, y: offset - 9, width: 10, height: 10, rx: 2, fill: item.color }));
        root.append(svg("text", { x: x + 16, y: offset, "font-size": 12, fill: colors.text }, truncate(label, inner - 16, 12)));
        x += itemWidth;
      }
      offset += 16;
    }
  }
  drawing.root.setAttribute("transform", `translate(${padding} ${offset})`);
  root.append(drawing.root);
  let height = offset + drawing.height + padding;
  if (standalone && spec.bron) {
    height += 6;
    for (const line of wrap(`Bron: ${spec.bron}`, inner, 11, 400, 2)) { height += 14; root.append(svg("text", { x: padding, y: height - padding, "font-size": 11, fill: colors.muted }, line)); }
    height += 4;
  }
  if (standalone) root.querySelector("[data-gc-background]").setAttribute("height", height);
  root.setAttribute("viewBox", `0 0 ${total} ${height}`);
  root.setAttribute("width", total);
  root.setAttribute("height", height);
  root.setAttribute("aria-label", describe(spec));
  return { svg: root, width: total, height, tips, legend, guide: drawing.guide, colors, offset: { x: padding, y: offset } };
}

// Korte beschrijving voor schermlezers; de volledige cijfers staan in de tabelweergave.
export function describe(spec) {
  const kind = { staaf: "Staafdiagram", balk: "Balkdiagram", lijn: "Lijndiagram", vlak: "Vlakdiagram", cirkel: "Cirkeldiagram", ring: "Ringdiagram", kerncijfers: "Kerncijfers" }[spec.type];
  if (spec.type === "kerncijfers") return `${kind}: ${spec.titel}. ${spec.items.map((item) => `${item.label}: ${formatValue(item.waarde, item.eenheid)}`).join("; ")}.`;
  return `${kind}: ${spec.titel}. ${spec.categorieen.length} categorieën, ${spec.reeksen.length} ${spec.reeksen.length === 1 ? "reeks" : "reeksen"}. De cijfers staan in de tabel onder de grafiek.`;
}

// Tabelgegevens: dezelfde cijfers als de grafiek, voor de tabelweergave en de CSV-download.
export function tableData(spec) {
  if (spec.type === "kerncijfers") {
    return { head: ["Kerncijfer", "Waarde", "Toelichting"], rows: spec.items.map((item) => [item.label, formatValue(item.waarde, item.eenheid), item.toelichting || ""]) };
  }
  const head = [spec.x_as || "Categorie", ...spec.reeksen.map((series, index) => series.naam || spec.y_as || (spec.eenheid ? `Waarde (${spec.eenheid})` : "Waarde") + (spec.reeksen.length > 1 ? ` ${index + 1}` : ""))];
  return { head, rows: spec.categorieen.map((label, point) => [label, ...spec.reeksen.map((series) => (series.waarden[point] === null ? "" : formatNumber(series.waarden[point])))]) };
}

// CSV met puntkomma's (Nederlandse Excel). Cellen die als formule gelezen kunnen worden krijgen een apostrof.
export function toCsv(spec) {
  const { head, rows } = tableData(spec);
  const cell = (value) => {
    let text = String(value);
    if (/^[=+@\t\r]/.test(text) || (/^-/.test(text) && !/^-[\d.,]+$/.test(text))) text = `'${text}`;
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [head, ...rows].map((row) => row.map(cell).join(";")).join("\r\n") + "\r\n";
}
