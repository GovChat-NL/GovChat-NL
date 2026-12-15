// Toont grafiekblokken in de chat. De assistent schrijft een codeblok met de taal "grafiek"
// en daarin een JSON-specificatie; dit bestand valideert die en tekent er een grafiek van.
// Er wordt niets uitgevoerd of opgehaald: ongeldige invoer blijft gewoon als tekst staan.
import "./chart-spec.js";
import { renderChart, describe, tableData, toCsv, formatValue } from "./chart-render.js";

const Spec = globalThis.GovChatChartSpec;
const POLICY_URL = "/govchat-overlay/orchestrator-config.json";
const SELECTOR = `code.language-${Spec.FENCE}`;
const PENDING_MS = 6000;
const states = new WeakMap();
let scheduled = false;
let active = false;

function isDark() { return document.documentElement.classList.contains("dark"); }

function element(name, className, text) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, onClick) {
  const node = element("button", "gc-chart-button", label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function fileName(spec, extension) {
  const slug = spec.titel.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "grafiek"}.${extension}`;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url; link.download = name; link.rel = "noopener";
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// De download is altijd de lichte variant met titel, legenda en bron erin, voor gebruik in een document.
function downloadPng(spec) {
  const chart = renderChart(spec, { width: 800, standalone: true });
  const source = new XMLSerializer().serializeToString(chart.svg);
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
  const image = new Image();
  image.onload = () => {
    const canvas = element("canvas");
    canvas.width = chart.width * 2; canvas.height = chart.height * 2;
    const context = canvas.getContext("2d");
    context.scale(2, 2);
    context.drawImage(image, 0, 0, chart.width, chart.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => { if (blob) download(blob, fileName(spec, "png")); }, "image/png");
  };
  image.onerror = () => URL.revokeObjectURL(url);
  image.src = url;
}

function downloadCsv(spec) {
  download(new Blob([String.fromCharCode(0xfeff) + toCsv(spec)], { type: "text/csv;charset=utf-8" }), fileName(spec, "csv"));
}

function buildTable(spec) {
  const data = tableData(spec);
  const table = element("table", "gc-chart-table");
  const caption = element("caption", "", spec.titel);
  const head = element("tr");
  data.head.forEach((label) => { const cell = element("th", "", label); cell.scope = "col"; head.append(cell); });
  const body = element("tbody");
  data.rows.forEach((row) => {
    const line = element("tr");
    row.forEach((value, index) => { const cell = element(index ? "td" : "th", "", value); if (!index) cell.scope = "row"; line.append(cell); });
    body.append(line);
  });
  const header = element("thead"); header.append(head);
  table.append(caption, header, body);
  return table;
}

function buildLegend(items) {
  const list = element("ul", "gc-chart-legend");
  for (const item of items) {
    const entry = element("li");
    const swatch = element("span", "gc-chart-swatch");
    swatch.style.background = item.color;
    entry.append(swatch, element("span", "", item.label));
    if (item.detail) entry.append(element("span", "gc-chart-detail", item.detail));
    list.append(entry);
  }
  return list;
}

function attachTooltip(plot, chart) {
  const tip = element("div", "gc-chart-tip");
  tip.hidden = true;
  plot.append(tip);
  let guide = null;
  if (chart.guide) {
    guide = document.createElementNS("http://www.w3.org/2000/svg", "line");
    guide.setAttribute("y1", chart.guide.y1 + chart.offset.y); guide.setAttribute("y2", chart.guide.y2 + chart.offset.y);
    guide.setAttribute("stroke", chart.colors.axis); guide.setAttribute("stroke-width", "1");
    guide.setAttribute("pointer-events", "none"); guide.setAttribute("visibility", "hidden");
    chart.svg.insertBefore(guide, chart.svg.firstChild);
  }
  const hide = () => { tip.hidden = true; if (guide) guide.setAttribute("visibility", "hidden"); };
  chart.svg.addEventListener("pointerleave", hide);
  chart.svg.addEventListener("pointermove", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-gc-tip]") : null;
    const data = target ? chart.tips[Number(target.getAttribute("data-gc-tip"))] : null;
    if (!data) { hide(); return; }
    tip.replaceChildren(element("div", "gc-chart-tip-title", data.title));
    for (const row of data.rows) {
      const line = element("div", "gc-chart-tip-row");
      const swatch = element("span", "gc-chart-swatch");
      swatch.style.background = row.color;
      line.append(swatch, element("span", "gc-chart-tip-name", row.name), element("span", "gc-chart-tip-value", row.value));
      tip.append(line);
    }
    tip.hidden = false;
    const box = plot.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top;
    const left = x + 14 + tip.offsetWidth > box.width ? Math.max(0, x - 14 - tip.offsetWidth) : x + 14;
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(0, Math.min(box.height - tip.offsetHeight, y - tip.offsetHeight / 2))}px`;
    if (guide && target.hasAttribute("data-gc-guide")) {
      const gx = Number(target.getAttribute("data-gc-guide")) + chart.offset.x;
      guide.setAttribute("x1", gx); guide.setAttribute("x2", gx); guide.setAttribute("visibility", "visible");
    }
  });
}

function drawPlot(state) {
  const { spec, plot } = state;
  const width = Math.max(260, Math.min(760, Math.floor(plot.clientWidth || state.host.clientWidth || 640)));
  state.width = width;
  const chart = renderChart(spec, { width, dark: isDark() });
  plot.replaceChildren(chart.svg);
  attachTooltip(plot, chart);
  if (state.legend) state.legend.replaceWith(state.legend = buildLegend(chart.legend));
  state.legend.hidden = !chart.legend.length;
}

function buildCard(state) {
  const { spec, host } = state;
  const card = element("figure", "gc-chart-card");
  card.setAttribute("aria-label", describe(spec));
  const head = element("figcaption", "gc-chart-head");
  head.append(element("div", "gc-chart-title", spec.titel));
  if (spec.ondertitel) head.append(element("div", "gc-chart-subtitle", spec.ondertitel));
  card.append(head);

  if (spec.type === "kerncijfers") {
    const tiles = element("div", "gc-chart-tiles");
    for (const item of spec.items) {
      const tile = element("div", "gc-chart-tile");
      tile.append(element("div", "gc-chart-tile-label", item.label), element("div", "gc-chart-tile-value", formatValue(item.waarde, item.eenheid)));
      if (item.toelichting) tile.append(element("div", "gc-chart-tile-note", item.toelichting));
      tiles.append(tile);
    }
    card.append(tiles);
    state.plot = null;
  } else {
    state.legend = buildLegend([]);
    state.plot = element("div", "gc-chart-plot");
    card.append(state.legend, state.plot);
  }

  const foot = element("div", "gc-chart-foot");
  foot.append(element("span", "gc-chart-source", spec.bron ? `Bron: ${spec.bron}` : ""));
  const actions = element("div", "gc-chart-actions");
  const tableWrap = element("div", "gc-chart-table-wrap");
  tableWrap.hidden = !state.tableOpen;
  if (state.tableOpen) tableWrap.append(buildTable(spec));
  if (spec.type !== "kerncijfers") {
    const toggle = button(state.tableOpen ? "Verberg tabel" : "Toon tabel", () => {
      state.tableOpen = !state.tableOpen;
      tableWrap.hidden = !state.tableOpen;
      toggle.textContent = state.tableOpen ? "Verberg tabel" : "Toon tabel";
      toggle.setAttribute("aria-expanded", String(state.tableOpen));
      if (state.tableOpen && !tableWrap.firstChild) tableWrap.append(buildTable(spec));
    });
    toggle.setAttribute("aria-expanded", String(state.tableOpen));
    actions.append(toggle, button("Download PNG", () => downloadPng(spec)));
  }
  actions.append(button("Download CSV", () => downloadCsv(spec)));
  foot.append(actions);
  card.append(foot, tableWrap);
  host.replaceChildren(card);
  if (state.plot) drawPlot(state);
}

function showMessage(state, className, text) {
  state.host.replaceChildren(element("div", className, text));
}

function process(code) {
  const pre = code.closest("pre");
  if (!pre) return;
  let state = states.get(pre);
  if (!state) {
    state = { host: element("div", "gc-chart"), text: null, dark: null, tableOpen: false, timer: 0 };
    state.host.setAttribute("contenteditable", "false");
    states.set(pre, state);
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(() => {
        if (state.spec && state.plot && state.host.isConnected && Math.abs((state.plot.clientWidth || 0) - state.width) > 8 && state.plot.clientWidth >= 260) drawPlot(state);
      }).observe(state.host);
    }
  }
  if (state.host.parentNode !== pre) pre.append(state.host);
  const text = code.textContent || "";
  const dark = isDark();
  if (state.text === text && state.dark === dark) return;
  const changed = state.text !== text;
  state.text = text; state.dark = dark;
  if (!changed && state.spec) { buildCard(state); return; }
  clearTimeout(state.timer);
  const result = Spec.parseChartBlock(text.trim());
  state.spec = result.spec || null;
  if (result.spec) {
    pre.setAttribute("data-gc-chart", "ready");
    buildCard(state);
  } else if (result.incomplete) {
    // Tijdens het streamen is de JSON nog niet af. Blijft dat zo, dan tonen we de ruwe tekst.
    pre.setAttribute("data-gc-chart", "pending");
    showMessage(state, "gc-chart-pending", "Grafiek wordt opgebouwd…");
    state.timer = setTimeout(() => {
      pre.setAttribute("data-gc-chart", "failed");
      showMessage(state, "gc-chart-error", "Deze grafiek kon niet worden getoond. De gegevens staan hierboven als tekst.");
    }, PENDING_MS);
  } else {
    pre.setAttribute("data-gc-chart", "failed");
    showMessage(state, "gc-chart-error", `Deze grafiek kon niet worden getoond: ${result.error}. De gegevens staan hierboven als tekst.`);
  }
}

function scan() {
  scheduled = false;
  if (!active) return;
  document.querySelectorAll(SELECTOR).forEach((code) => {
    try { process(code); } catch (error) { console.warn("[govchat] grafiek niet getoond", error); }
  });
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  (window.requestAnimationFrame || setTimeout)(scan);
}

async function chartsEnabled() {
  try {
    const response = await fetch(POLICY_URL, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) return false;
    const policy = await response.json();
    return policy?.tools?.chart === true;
  } catch { return false; }
}

export async function initializeCharts() {
  if (window.__govchatChartsInitialized) return;
  window.__govchatChartsInitialized = true;
  // Staat de grafiektool uit of ontbreekt de beheerconfiguratie, dan blijft alles gewone tekst.
  if (!(await chartsEnabled())) return;
  active = true;
  if (!document.querySelector('link[data-gc-charts]')) {
    const css = element("link");
    css.rel = "stylesheet"; css.href = new URL("./charts.css", import.meta.url).href; css.setAttribute("data-gc-charts", "");
    document.head.append(css);
  }
  new MutationObserver((mutations) => {
    if (mutations.every((mutation) => mutation.target instanceof Element && mutation.target.closest(".gc-chart"))) return;
    schedule();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  schedule();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initializeCharts);
else initializeCharts();
