// Regel onder een antwoord: welk model Auto koos (#455). Alleen de beslissingen, zonder
// browser, zodat de tests ze los kunnen draaien. De weergave staat in auto-model-note.js.

export const SLOTS = ["luna", "terra", "sol"];
export const MAX_REMEMBERED = 200;
// De klok van de chat en die van GovChat Admin kunnen iets verschillen.
export const SKEW_MS = 15_000;

// Staat Auto aan? Het bestand komt van GovChat Admin en bevat geen modelnamen.
export function autoEnabled(value) {
  return Boolean(value && typeof value === "object" && value.version === 1 && value.enabled === true);
}

// Het laatste antwoord in beeld, met het tijdstip van de vraag waar het op antwoordt.
// Geen doel als het laatste bericht van de gebruiker is, of als het antwoord met een
// vaste keuze (Luna, Terra of Sol) is gemaakt.
export function targetMessage(thread) {
  const list = Array.isArray(thread) ? thread.filter(message => message && typeof message.messageId === "string") : [];
  const last = list[list.length - 1];
  if (!last || last.isCreatedByUser || last.unfinished || last.error) return null;
  if (typeof last.model === "string" && last.model && last.model.toLowerCase() !== "auto") return null;
  const question = list.find(message => message.messageId === last.parentMessageId && message.isCreatedByUser)
    || [...list].reverse().find(message => message.isCreatedByUser);
  const askedAt = Date.parse(question?.createdAt || "");
  if (!Number.isFinite(askedAt)) return null;
  return { messageId: last.messageId, askedAt };
}

// De keuze hoort alleen bij dit antwoord als hij na de vraag is gemaakt. Zo krijgt een
// antwoord met een vaste keuze nooit de regel van een eerdere vraag met Auto.
export function acceptsChoice(choice, target, skewMs = SKEW_MS) {
  if (!choice || typeof choice !== "object" || !target) return false;
  if (!SLOTS.includes(choice.slot)) return false;
  if (typeof choice.label !== "string" || !choice.label.trim() || choice.label.length > 40) return false;
  return Number.isFinite(choice.at) && choice.at >= target.askedAt - skewMs;
}

export function noteText(label) {
  return `Auto koos ${String(label).trim()} voor dit antwoord.`;
}

// Per antwoord de naam van de keuze, zodat de regel blijft staan bij terugbladeren.
// Alleen het berichtnummer en de naam; de oudste vervallen.
export function rememberNote(state, messageId, label, max = MAX_REMEMBERED) {
  const next = {};
  const entries = Object.entries(state && typeof state === "object" ? state : {})
    .filter(([id, value]) => id !== messageId && typeof value === "string" && value.length <= 40);
  for (const [id, value] of entries.slice(-(max - 1))) next[id] = value;
  next[messageId] = String(label).trim();
  return next;
}
