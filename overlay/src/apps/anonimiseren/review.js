// Pure helpers of the review screen. No DOM, no network.
export const STATUS_LABEL = { voorstel: "Open", lakken: "Lakken", niet: "Niet lakken" };
export const SOURCE_LABEL = { regels: "Herkend", taalmodel: "Taalmodel", zoekterm: "Zoekterm", patroon: "Patroon", handmatig: "Zelf gelakt", eindcontrole: "Eindcontrole" };

export const sameText = value => String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export function counts(findings) {
  const result = { voorstel: 0, lakken: 0, niet: 0 };
  for (const finding of findings) result[finding.status]++;
  return result;
}
// Other findings with the same text, so one decision can cover a name everywhere.
export function sameTextFindings(findings, finding) {
  const key = sameText(finding.text);
  if (!key) return [];
  return findings.filter(other => other.id !== finding.id && sameText(other.text) === key);
}
export function filterFindings(findings, filter) {
  return filter === "alle" ? findings : findings.filter(finding => finding.status === filter);
}
export function groupByPage(findings) {
  const pages = new Map();
  for (const finding of findings) {
    if (!pages.has(finding.page)) pages.set(finding.page, []);
    pages.get(finding.page).push(finding);
  }
  return [...pages.entries()].sort((a, b) => a[0] - b[0]);
}
// The next undecided proposal after `currentId`, wrapping around.
export function nextOpen(findings, currentId) {
  const open = findings.filter(finding => finding.status === "voorstel");
  if (!open.length) return null;
  const index = findings.findIndex(finding => finding.id === currentId);
  return findings.slice(index + 1).find(finding => finding.status === "voorstel") || open[0];
}
// A dragged area on a page as fractions [x, y, w, h], or null when it is too
// small to be meant as a redaction.
export function dragRect(start, end, box) {
  if (!box.width || !box.height) return null;
  const clamp = value => Math.min(1, Math.max(0, value));
  const x0 = clamp((Math.min(start.x, end.x) - box.left) / box.width), x1 = clamp((Math.max(start.x, end.x) - box.left) / box.width);
  const y0 = clamp((Math.min(start.y, end.y) - box.top) / box.height), y1 = clamp((Math.max(start.y, end.y) - box.top) / box.height);
  if (x1 - x0 < 0.006 || y1 - y0 < 0.004) return null;
  const round = value => Math.round(value * 100000) / 100000;
  return [round(x0), round(y0), round(x1 - x0), round(y1 - y0)];
}
export function statusChip(document) {
  if (document.status === "queued" || document.status === "running") return ["Bezig", "busy"];
  if (document.status === "failed") return ["Mislukt", "error"];
  if (document.counts?.voorstel) return [`${document.counts.voorstel} open`, "attention"];
  // Nothing proposed is not the same as assessed: a scan has to be read by a person.
  const decided = (document.counts?.lakken || 0) + (document.counts?.niet || 0);
  if (!decided && document.scannedPages) return ["Scan: zelf lakken", "attention"];
  if (!decided) return ["Geen voorstellen", "neutral"];
  return ["Beoordeeld", "done"];
}
export function megabytes(bytes) {
  if (bytes < 100 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("nl-NL")} kB`;
  return `${(Math.round(bytes / 1024 / 1024 * 10) / 10).toLocaleString("nl-NL")} MB`;
}
