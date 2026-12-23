// Working copy of the instrumentenkoffer for the selected template version.

const bodyOf = ({ id, instrument_id, name, category, profile, sections }) => ({
  id, instrument_id, name, category, profile, sections,
});

export const instrumentSame = (a, b) => JSON.stringify(bodyOf(a)) === JSON.stringify(bodyOf(b));

export function kofferText(store) {
  return JSON.stringify({
    instruments: store.kofferInstruments.map(bodyOf),
    imageIds: [...store.kofferImageIds].sort(),
  });
}

export function kofferBody(store) {
  const saved = JSON.parse(store.kofferSaved);
  const instruments = store.kofferInstruments.map((ins) => {
    const was = saved.instruments.find((s) => s.id && s.id === ins.id);
    if (ins.id && was && instrumentSame(was, ins)) return { id: ins.id };
    const { id, template_id, ...body } = ins;
    return body;
  });
  return { instruments, image_ids: store.kofferImageIds };
}

/** Summary rows for the overview: saved list minus removed, plus edits. */
export function kofferOverview(store) {
  const saved = JSON.parse(store.kofferSaved).instruments;
  const savedById = new Map(saved.filter((s) => s.id).map((s) => [s.id, s]));
  const nowById = new Map(store.kofferInstruments.filter((i) => i.id).map((i) => [i.id, i]));
  const pending = [];
  // _at is the place in the working copy, for putting a change back.
  for (const [_at, ins] of store.kofferInstruments.entries()) {
    if (!ins.id) {
      pending.push({ ...ins, _unsaved: "new", _at });
      continue;
    }
    const was = savedById.get(ins.id);
    if (!was || !instrumentSame(was, ins)) pending.push({ ...ins, _unsaved: "edited", _at });
  }
  for (const was of saved) {
    if (was.id && !nowById.has(was.id)) pending.push({ id: was.id, name: was.name, category: was.category, has_description: was.sections?.length > 0, _unsaved: "removed" });
  }
  const stable = store.kofferInstruments
    .filter((ins) => ins.id && savedById.has(ins.id) && instrumentSame(savedById.get(ins.id), ins))
    .map((ins) => ({
      id: ins.id,
      name: ins.name,
      category: ins.category,
      has_description: (ins.sections || []).length > 0,
    }));
  return { pending, stable };
}

/** A name without case, accents and surrounding spaces, a run of spaces counting as one; the rule of the server (instrument-format.js). */
export const plainName = (name) => String(name ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");

/** The name of the first instrument in `list` that an earlier one has too, or undefined. */
export function doubleName(list) {
  const names = list.map((ins) => plainName(ins.name));
  return list[names.findIndex((name, i) => names.indexOf(name) !== i)]?.name;
}

/** Whether an instrument of `list`, other than the one at place `except`, has this name. */
export const nameTaken = (list, name, except) => list.some((ins, at) => at !== except && plainName(ins.name) === plainName(name));

/** Merge imported instruments into the working copy: same instrument_id replaces in place (keeping its id), others (also those without a key) are added at the end. */
export function mergeImport(current, imported) {
  const next = [...current];
  let replaced = 0;
  let added = 0;
  for (const ins of imported) {
    const at = next.findIndex((c) => ins.instrument_id && c.instrument_id === ins.instrument_id);
    if (at < 0) {
      next.push(ins);
      added++;
    } else {
      const { id } = next[at];
      next[at] = { ...(id ? { id } : {}), ...ins };
      replaced++;
    }
  }
  return { instruments: next, added, replaced };
}

/** The editor's instrument as a one-instrument koffer file; the key is made from the name (same rule as the server) when it has none yet. */
export function instrumentFile(ins) {
  const { instrument_id, name, category, profile, sections } = ins;
  const key = instrument_id
    || String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")
    || "instrument";
  const body = { instrument_id: instrument_id || undefined, name, category, profile, sections };
  return { filename: `${key}.json`, text: JSON.stringify({ instruments: [body] }, null, 2) };
}

export function withImageIds(sections, images) {
  const byFile = new Map(images.map((image) => [image.filename, image.id]));
  const walk = (list) => list.map((section) => ({
    ...section,
    pieces: section.pieces.map((piece) => (piece.type === "image" ? { ...piece, image_id: byFile.get(piece.file) ?? null } : piece)),
    sections: walk(section.sections || []),
  }));
  return walk(sections);
}