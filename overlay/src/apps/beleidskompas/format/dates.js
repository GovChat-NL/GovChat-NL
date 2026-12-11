// Dates and times as text for the Beleidskompas screen.

export function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
}

export function formatRelativeCaseDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
  } catch (_) {
    return "";
  }
}
