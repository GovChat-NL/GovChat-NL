// Tekent een gevalideerd diagram (zie diagram-spec.js en diagram-layout.js) als SVG.
// Alles wordt opgebouwd met createElementNS en tekstknopen: geen innerHTML, geen
// externe bibliotheek, geen netwerkverkeer. De invoer moet al gevalideerd zijn.
import { layoutDiagram, estimateWidth, wrapText, FONT_SIZE, LINE_HEIGHT, LABEL_SIZE } from "./diagram-layout.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

// Per rol een rustige vulkleur met een duidelijke rand; de volgorde is gekozen op onderscheid bij kleurenblindheid.
export const PALETTE = Object.freeze({
  light: Object.freeze({
    surface: "#ffffff", text: "#191919", muted: "#666666", line: "#6b7280",
    step: ["#eef5fd", "#257de0"], decision: ["#fff6dc", "#c98a00"], neutral: ["#f4f4f4", "#8a8a8a"], terminal: ["#1f2a37", "#1f2a37", "#ffffff"],
    roles: [["#e9f2fd", "#257de0"], ["#fdeee6", "#e0631f"], ["#e3f6f1", "#009a7b"], ["#fbe9f1", "#d6508a"], ["#eeeafc", "#6a4ce2"], ["#fdf3d6", "#c98a00"]],
  }),
  dark: Object.freeze({
    surface: "#191919", text: "#efefef", muted: "#9c9c9c", line: "#9aa3ad",
    step: ["#16283d", "#338ced"], decision: ["#3a2e10", "#d28e05"], neutral: ["#262626", "#7a7a7a"], terminal: ["#e8ecf0", "#e8ecf0", "#191919"],
    roles: [["#16283d", "#338ced"], ["#3b2212", "#e76624"], ["#0f2f29", "#00a888"], ["#3a1727", "#e24d8b"], ["#241d45", "#9887ef"], ["#3a2e10", "#d28e05"]],
  }),
});

export const KIND_LABELS = Object.freeze({ start: "Start", stap: "Stap", beslissing: "Beslissing", document: "Document", einde: "Einde" });

let measureContext;
function measure(text, size = FONT_SIZE, weight = 400) {
  try {
    if (measureContext === undefined) {
      measureContext = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    }
    if (measureContext) {
      measureContext.font = `${weight} ${size}px ${FONT}`;
      const width = measureContext.measureText(String(text)).width;
      if (width > 0 || !String(text)) return width;
    }
  } catch { /* schatting hieronder */ }
  return estimateWidth(text, size, weight);
}

function svg(name, attributes = {}, text) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

export function rolesOf(spec) {
  const roles = [];
  // Begin- en eindpunten hebben een eigen vaste kleur en tellen niet mee voor de legenda.
  for (const step of spec.stappen) if (step.rol && step.soort !== "start" && step.soort !== "einde" && !roles.includes(step.rol)) roles.push(step.rol);
  return roles;
}

export function describe(spec) {
  const decisions = spec.stappen.filter((step) => step.soort === "beslissing").length;
  return `Procesdiagram: ${spec.titel}. ${spec.stappen.length} stappen${decisions ? `, waarvan ${decisions} ${decisions === 1 ? "beslissing" : "beslissingen"}` : ""}. De stappen staan ook als lijst onder het diagram.`;
}

// Tekstversie van het diagram: elke stap met wat erop volgt. Voor schermlezers en om te controleren.
export function outline(spec) {
  const number = new Map(spec.stappen.map((step, index) => [step.id, index + 1]));
  const text = new Map(spec.stappen.map((step) => [step.id, step.tekst]));
  return spec.stappen.map((step, index) => ({
    number: index + 1, text: step.tekst, kind: KIND_LABELS[step.soort || "stap"], role: step.rol || "",
    next: spec.pijlen.filter((arrow) => arrow.van === step.id).map((arrow) => ({ label: arrow.tekst || "", number: number.get(arrow.naar), text: text.get(arrow.naar) })),
  }));
}

export function outlineText(spec) {
  const lines = [spec.titel, ""];
  for (const item of outline(spec)) {
    lines.push(`${item.number}. ${item.text}${item.kind === "Stap" ? "" : ` [${item.kind}]`}${item.role ? ` (${item.role})` : ""}`);
    for (const next of item.next) lines.push(`   ${next.label ? `${next.label}: ` : ""}ga naar ${next.number}. ${next.text}`);
  }
  if (spec.bron) lines.push("", `Bron: ${spec.bron}`);
  return lines.join("\n");
}

function shape(node, fill, stroke) {
  const common = { fill, stroke, "stroke-width": 1.5 };
  const { x, y, w, h } = node;
  if (node.kind === "beslissing") {
    return svg("polygon", { ...common, "stroke-linejoin": "round", points: `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}` });
  }
  if (node.kind === "start" || node.kind === "einde") return svg("rect", { ...common, x, y, width: w, height: h, rx: Math.min(w, h) / 2 });
  if (node.kind === "document") {
    // Vel met omgevouwen hoek.
    const fold = 12;
    return svg("path", { ...common, "stroke-linejoin": "round",
      d: `M${x + 4} ${y} L${x + w - fold} ${y} L${x + w} ${y + fold} L${x + w} ${y + h - 4} Q${x + w} ${y + h} ${x + w - 4} ${y + h} L${x + 4} ${y + h} Q${x} ${y + h} ${x} ${y + h - 4} L${x} ${y + 4} Q${x} ${y} ${x + 4} ${y} Z M${x + w - fold} ${y} L${x + w - fold} ${y + fold} L${x + w} ${y + fold}` });
  }
  return svg("rect", { ...common, x, y, width: w, height: h, rx: 8 });
}

function arrowHead(arrow, size, color) {
  const { x, y } = arrow, half = size * 0.48;
  const points = {
    omlaag: `${x},${y} ${x - half},${y - size} ${x + half},${y - size}`,
    omhoog: `${x},${y} ${x - half},${y + size} ${x + half},${y + size}`,
    rechts: `${x},${y} ${x - size},${y - half} ${x - size},${y + half}`,
    links: `${x},${y} ${x + size},${y - half} ${x + size},${y + half}`,
  }[arrow.direction];
  return svg("polygon", { points, fill: color });
}

// Geeft { svg, width, height, legend } terug. standalone: lichte, losse afbeelding met titel,
// legenda en bron erin, voor de download.
export function renderDiagram(spec, { dark = false, standalone = false } = {}) {
  const colors = PALETTE[dark && !standalone ? "dark" : "light"];
  const layout = layoutDiagram(spec, { measure });
  const roles = rolesOf(spec);
  const legend = roles.map((role, index) => ({ label: role, color: colors.roles[index % colors.roles.length][0], border: colors.roles[index % colors.roles.length][1] }));

  let width = layout.width, height = layout.height, offsetX = 0, offsetY = 0;
  const extras = [];
  if (standalone) {
    width = Math.max(layout.width + 24, 520);
    offsetX = (width - layout.width) / 2;
    let y = 30;
    for (const line of wrapText(spec.titel, width - 40, (value) => measure(value, 16, 600))) {
      extras.push(svg("text", { x: 20, y, "font-size": 16, "font-weight": 600, fill: colors.text }, line)); y += 21;
    }
    if (spec.ondertitel) for (const line of wrapText(spec.ondertitel, width - 40, (value) => measure(value, 13))) {
      extras.push(svg("text", { x: 20, y: y - 2, "font-size": 13, fill: colors.muted }, line)); y += 18;
    }
    if (legend.length) {
      let x = 20;
      y += 4;
      for (const item of legend) {
        const itemWidth = 18 + measure(item.label, 12) + 16;
        if (x + itemWidth > width - 20 && x > 20) { x = 20; y += 18; }
        extras.push(svg("rect", { x, y: y - 10, width: 11, height: 11, rx: 2, fill: item.color, stroke: item.border }));
        extras.push(svg("text", { x: x + 17, y, "font-size": 12, fill: colors.text }, item.label));
        x += itemWidth;
      }
      y += 12;
    }
    offsetY = y;
    height = offsetY + layout.height + (spec.bron ? 30 : 8);
    if (spec.bron) extras.push(svg("text", { x: 20, y: height - 14, "font-size": 12, fill: colors.muted }, `Bron: ${spec.bron}`.slice(0, 120)));
  }

  const root = svg("svg", { xmlns: SVG_NS, viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": describe(spec), "font-family": FONT });
  if (standalone) root.append(svg("rect", { width, height, fill: colors.surface }));
  root.append(...extras);
  const canvas = svg("g", offsetX || offsetY ? { transform: `translate(${offsetX} ${offsetY})` } : {});
  root.append(canvas);

  const lines = svg("g", { fill: "none", stroke: colors.line, "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const heads = svg("g");
  for (const edge of layout.edges) {
    lines.append(svg("path", { d: edge.d }));
    heads.append(arrowHead(edge.arrow, layout.arrowSize, colors.line));
  }
  canvas.append(lines, heads);

  for (const node of layout.nodes) {
    let pair = node.kind === "beslissing" ? colors.decision : node.kind === "document" ? colors.neutral : colors.step;
    let ink = colors.text;
    if (node.kind === "start" || node.kind === "einde") { pair = colors.terminal; ink = colors.terminal[2]; }
    else if (roles.length) pair = node.role ? colors.roles[roles.indexOf(node.role) % colors.roles.length] : colors.neutral;
    const group = svg("g", { "data-gc-node": node.id });
    group.append(shape(node, pair[0], pair[1]));
    const first = node.y + node.h / 2 - (node.lines.length - 1) * LINE_HEIGHT / 2;
    node.lines.forEach((line, index) => {
      group.append(svg("text", { x: node.x + node.w / 2, y: first + index * LINE_HEIGHT, "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": FONT_SIZE, "font-weight": node.kind === "start" || node.kind === "einde" ? 600 : 400, fill: ink }, line));
    });
    canvas.append(group);
  }

  for (const edge of layout.edges) {
    if (!edge.label) continue;
    const { x, y, w, h, text } = edge.label;
    canvas.append(svg("rect", { x: x - w / 2, y: y - h / 2, width: w, height: h, rx: 6, fill: colors.surface, stroke: colors.line, "stroke-opacity": 0.35 }));
    canvas.append(svg("text", { x, y, "text-anchor": "middle", "dominant-baseline": "central", "font-size": LABEL_SIZE, "font-weight": 500, fill: colors.text }, text));
  }
  return { svg: root, width, height, legend, layout };
}
