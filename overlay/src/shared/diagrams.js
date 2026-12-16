// Toont procesdiagrammen in de chat. De assistent schrijft een codeblok met de taal
// "procesdiagram" en daarin een JSON-specificatie; dit bestand valideert die en tekent er een
// diagram van. Er wordt niets uitgevoerd of opgehaald: ongeldige invoer blijft gewoon als tekst staan.
import "./diagram-spec.js";
import { renderDiagram, describe, outline, outlineText } from "./diagram-render.js";

const Spec = globalThis.GovChatDiagramSpec;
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
  const node = element("button", "gc-diagram-button", label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function fileName(spec, extension) {
  const slug = spec.titel.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "procesdiagram"}.${extension}`;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url; link.download = name; link.rel = "noopener";
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// De download is altijd de lichte variant met titel, legenda en bron erin, voor gebruik in een document.
function standaloneSource(spec) {
  const diagram = renderDiagram(spec, { standalone: true });
  return { diagram, source: new XMLSerializer().serializeToString(diagram.svg) };
}

function downloadSvg(spec) {
  download(new Blob([standaloneSource(spec).source], { type: "image/svg+xml;charset=utf-8" }), fileName(spec, "svg"));
}

function downloadPng(spec) {
  const { diagram, source } = standaloneSource(spec);
  const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
  const image = new Image();
  image.onload = () => {
    const canvas = element("canvas");
    canvas.width = diagram.width * 2; canvas.height = diagram.height * 2;
    const context = canvas.getContext("2d");
    context.scale(2, 2);
    context.drawImage(image, 0, 0, diagram.width, diagram.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => { if (blob) download(blob, fileName(spec, "png")); }, "image/png");
  };
  image.onerror = () => URL.revokeObjectURL(url);
  image.src = url;
}

function buildLegend(items) {
  const list = element("ul", "gc-diagram-legend");
  for (const item of items) {
    const entry = element("li");
    const swatch = element("span", "gc-diagram-swatch");
    swatch.style.background = item.color;
    swatch.style.borderColor = item.border;
    entry.append(swatch, element("span", "", item.label));
    list.append(entry);
  }
  list.hidden = !items.length;
  return list;
}

function buildOutline(spec) {
  const list = element("ol", "gc-diagram-outline");
  for (const item of outline(spec)) {
    const entry = element("li");
    entry.append(element("span", "gc-diagram-outline-text", item.text));
    const notes = [item.kind === "Stap" ? "" : item.kind, item.role].filter(Boolean).join(" · ");
    if (notes) entry.append(element("span", "gc-diagram-outline-note", ` (${notes})`));
    if (item.next.length) {
      const next = element("ul");
      for (const target of item.next) next.append(element("li", "", `${target.label ? `${target.label}: ` : ""}ga naar ${target.number}. ${target.text}`));
      entry.append(next);
    }
    list.append(entry);
  }
  return list;
}

function drawPlot(state) {
  const diagram = renderDiagram(state.spec, { dark: isDark() });
  // Brede diagrammen krimpen mee tot een leesbare ondergrens; daarna schuift het vlak horizontaal.
  diagram.svg.style.maxWidth = "100%";
  diagram.svg.style.minWidth = `${Math.min(diagram.width, Math.max(320, Math.round(diagram.width * 0.62)))}px`;
  diagram.svg.style.height = "auto";
  state.plot.replaceChildren(diagram.svg);
  state.legend.replaceWith(state.legend = buildLegend(diagram.legend));
}

function buildCard(state) {
  const { spec, host } = state;
  const card = element("figure", "gc-diagram-card");
  card.setAttribute("aria-label", describe(spec));
  const head = element("figcaption", "gc-diagram-head");
  head.append(element("div", "gc-diagram-title", spec.titel));
  if (spec.ondertitel) head.append(element("div", "gc-diagram-subtitle", spec.ondertitel));
  state.legend = buildLegend([]);
  state.plot = element("div", "gc-diagram-plot");
  state.plot.tabIndex = 0;
  state.plot.setAttribute("role", "group");
  state.plot.setAttribute("aria-label", "Diagram; schuif horizontaal als het niet past");
  card.append(head, state.legend, state.plot);

  const foot = element("div", "gc-diagram-foot");
  foot.append(element("span", "gc-diagram-source", spec.bron ? `Bron: ${spec.bron}` : ""));
  const actions = element("div", "gc-diagram-actions");
  const outlineWrap = element("div", "gc-diagram-outline-wrap");
  outlineWrap.hidden = !state.outlineOpen;
  if (state.outlineOpen) outlineWrap.append(buildOutline(spec));
  const toggle = button(state.outlineOpen ? "Verberg stappen" : "Toon stappen", () => {
    state.outlineOpen = !state.outlineOpen;
    outlineWrap.hidden = !state.outlineOpen;
    toggle.textContent = state.outlineOpen ? "Verberg stappen" : "Toon stappen";
    toggle.setAttribute("aria-expanded", String(state.outlineOpen));
    if (state.outlineOpen && !outlineWrap.firstChild) outlineWrap.append(buildOutline(spec));
  });
  toggle.setAttribute("aria-expanded", String(state.outlineOpen));
  const copy = button("Kopieer als tekst", async () => {
    try { await navigator.clipboard.writeText(outlineText(spec)); copy.textContent = "Gekopieerd"; }
    catch { copy.textContent = "Kopiëren lukt niet"; }
    setTimeout(() => { copy.textContent = "Kopieer als tekst"; }, 2000);
  });
  actions.append(toggle, copy, button("Download PNG", () => downloadPng(spec)), button("Download SVG", () => downloadSvg(spec)));
  foot.append(actions);
  card.append(foot, outlineWrap);
  host.replaceChildren(card);
  drawPlot(state);
}

function showMessage(state, className, text) {
  state.host.replaceChildren(element("div", className, text));
}

function process(code) {
  const pre = code.closest("pre");
  if (!pre) return;
  let state = states.get(pre);
  if (!state) {
    state = { host: element("div", "gc-diagram"), text: null, dark: null, outlineOpen: false, timer: 0 };
    state.host.setAttribute("contenteditable", "false");
    states.set(pre, state);
  }
  if (state.host.parentNode !== pre) pre.append(state.host);
  const text = code.textContent || "";
  const dark = isDark();
  if (state.text === text && state.dark === dark) return;
  const changed = state.text !== text;
  state.text = text; state.dark = dark;
  if (!changed && state.spec) { drawPlot(state); return; }
  clearTimeout(state.timer);
  const result = Spec.parseDiagramBlock(text.trim());
  state.spec = result.spec || null;
  if (result.spec) {
    pre.setAttribute("data-gc-diagram", "ready");
    buildCard(state);
  } else if (result.incomplete) {
    // Tijdens het streamen is de JSON nog niet af. Blijft dat zo, dan tonen we de ruwe tekst.
    pre.setAttribute("data-gc-diagram", "pending");
    showMessage(state, "gc-diagram-pending", "Diagram wordt opgebouwd…");
    state.timer = setTimeout(() => {
      pre.setAttribute("data-gc-diagram", "failed");
      showMessage(state, "gc-diagram-error", "Dit diagram kon niet worden getoond. De gegevens staan hierboven als tekst.");
    }, PENDING_MS);
  } else {
    pre.setAttribute("data-gc-diagram", "failed");
    showMessage(state, "gc-diagram-error", `Dit diagram kon niet worden getoond: ${result.error}. De gegevens staan hierboven als tekst.`);
  }
}

function scan() {
  scheduled = false;
  if (!active) return;
  document.querySelectorAll(SELECTOR).forEach((code) => {
    try { process(code); } catch (error) { console.warn("[govchat] diagram niet getoond", error); }
  });
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  (window.requestAnimationFrame || setTimeout)(scan);
}

async function diagramsEnabled() {
  try {
    const response = await fetch(POLICY_URL, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok) return false;
    const policy = await response.json();
    return policy?.tools?.diagram === true;
  } catch { return false; }
}

export async function initializeDiagrams() {
  if (window.__govchatDiagramsInitialized) return;
  window.__govchatDiagramsInitialized = true;
  // Staat de diagramtool uit of ontbreekt de beheerconfiguratie, dan blijft alles gewone tekst.
  if (!(await diagramsEnabled())) return;
  active = true;
  if (!document.querySelector("link[data-gc-diagrams]")) {
    const css = element("link");
    css.rel = "stylesheet"; css.href = new URL("./diagrams.css", import.meta.url).href; css.setAttribute("data-gc-diagrams", "");
    document.head.append(css);
  }
  new MutationObserver((mutations) => {
    if (mutations.every((mutation) => mutation.target instanceof Element && mutation.target.closest(".gc-diagram"))) return;
    schedule();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  schedule();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initializeDiagrams);
else initializeDiagrams();
