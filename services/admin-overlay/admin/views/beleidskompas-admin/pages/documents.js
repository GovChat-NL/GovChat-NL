// Document library: the documents of the template in a Finder list, with a wide preview.
import * as api from "../api.js";
import { h, icon, toast, askText, formatDate, formatBytes } from "../dom.js";
import { finder } from "../components/finder.js";

// How the index_status of a document shows: the text and the look of its badge.
const INDEX_STATUS = {
  pending: { label: "In de wachtrij", look: "badge-waiting" },
  indexing: { label: "Wordt ingelezen", look: "badge-waiting" },
  ready: { label: "Klaar voor gebruik", look: "badge-live" },
  failed: { label: "Inlezen mislukt", look: "badge-failed" },
};

// The formats an administrator can upload. The service can read more
// formats than these.
const UPLOAD_FORMATS = [".pdf", ".docx", ".xlsx", ".txt", ".md"];
const canUpload = (file) => UPLOAD_FORMATS.some((format) => file.name.toLowerCase().endsWith(format));

const REFRESH_EVERY_MS = 3000;
let refreshTimer = null;

// A deleted document is never indexed again, so it is never busy.
const isBusy = (doc) => doc.available && (doc.index_status === "pending" || doc.index_status === "indexing");
const statusesOf = (docs) => docs.map((doc) => `${doc.id}:${doc.index_status}`).join();
const onThisPage = () => location.hash.includes("editor/documents");

function statusBadge(doc) {
  const status = INDEX_STATUS[doc.index_status];
  return status ? h("span", { class: `badge ${status.look}` }, status.label) : null;
}

/** While a document waits or is being indexed, asks every few seconds for
 *  the statuses and redraws the page when one changed. */
function watchIndexing(store, render) {
  clearTimeout(refreshTimer);
  if (!store.documents.some(isBusy)) return;

  refreshTimer = setTimeout(async () => {
    if (!onThisPage()) return;
    const before = statusesOf(store.documents);
    store.documents = await api.listDocuments(store.templateId).catch(() => store.documents);
    if (statusesOf(store.documents) !== before) render();
    else watchIndexing(store, render);
  }, REFRESH_EVERY_MS);
}

// Whether the document passes the filter: its name or one of its tags holds `query`, in capitals or
// not, and it has the tag `tag` when one is chosen.
const matches = (doc, query, tag) => [doc.filename, ...doc.tags].some((text) => text.toLowerCase().includes(query.trim().toLowerCase())) && (!tag || doc.tags.includes(tag));

export function renderDocuments({ store, render }) {
  const docs = store.documents.filter((d) => d.available);
  const ui = store.ui;
  const selected = docs.find((d) => d.id === ui.docId) || null;

  // The versions come along: which of them tick a deleted document changes with a delete or an upload.
  const reloadDocs = async () => {
    store.documents = await api.listDocuments(store.templateId);
    store.templates = api.listTemplates((await api.getState()).state);
    render();
  };

  // A document that is ready needs no badge in the list.
  const files = docs.map((d) => ({ id: d.id, name: d.filename, badge: d.index_status === "ready" ? null : statusBadge(d) }));

  // Every tag of the library.
  const allTags = [...new Set(docs.flatMap((d) => d.tags))].sort((a, b) => a.localeCompare(b));
  if (!allTags.includes(ui.docTag)) ui.docTag = "";

  const preview = selected ? docPreview(selected, { store, allTags, reloadDocs }) : emptyPreview();

  // `accept` only sets what the file picker shows, so the files are checked too.
  const uploadInput = h("input", { type: "file", multiple: true, hidden: true, accept: UPLOAD_FORMATS.join(",") });
  uploadInput.addEventListener("change", async () => {
    const chosen = [...(uploadInput.files || [])];
    const refused = chosen.filter((file) => !canUpload(file));
    if (refused.length) toast(`Niet geüpload: ${refused.map((file) => file.name).join(", ")}. Toegestaan zijn ${UPLOAD_FORMATS.join(", ")}.`, "error");

    try {
      const uploaded = [];
      for (const file of chosen.filter(canUpload)) uploaded.push((await api.uploadDocument(store.templateId, file)).document);
      if (uploaded.length) toast("Document(en) geüpload", "success");
      // Select and preview the (first) uploaded document.
      if (uploaded[0]) ui.docId = uploaded[0].id;
      await reloadDocs();
      document.querySelector(".finder-item.is-selected")?.scrollIntoView({ block: "nearest" });
    } catch (err) {
      toast(`Uploaden mislukt: ${err.message}`, "error");
    } finally {
      uploadInput.value = "";
    }
  });

  // Hides the documents that do not match, without a redraw, so the input keeps its focus.
  const filterList = () => content.querySelectorAll(".finder-item").forEach((item, i) => { item.hidden = !matches(docs[i], ui.docQuery, ui.docTag); });
  const search = h("input", { class: "input", type: "search", placeholder: "Zoek op naam of tag", "aria-label": "Zoek op naam of tag", value: ui.docQuery,
    onInput: (e) => { ui.docQuery = e.target.value; filterList(); } });

  // The tags of the library as pills, behind a button that opens. A click on a pill shows the
  // documents with that tag, and a second click all documents again.
  const pills = allTags.map((tag) =>
    h("button", { type: "button", class: "badge badge-waiting", "aria-pressed": String(tag === ui.docTag), onClick: () => {
      ui.docTag = ui.docTag === tag ? "" : tag;
      pills.forEach((pill, i) => pill.setAttribute("aria-pressed", String(allTags[i] === ui.docTag)));
      filterList();
    } }, tag),
  );
  const tagFilter = allTags.length ? h("details", { open: Boolean(ui.docTag) }, h("summary", { class: "btn btn-small btn-secondary" }, "Tags"), h("div", { class: "tags" }, pills)) : null;

  const controls = [
    h("button", { class: "btn btn-secondary", title: `Toegestaan: ${UPLOAD_FORMATS.join(", ")}`, onClick: () => uploadInput.click() }, icon("upload", 14), "Uploaden"),
    uploadInput,
  ];

  const content = finder({
    files,
    selectedFile: selected?.id ?? null,
    onFile: (id) => {
      // The redraw rebuilds the list (and starts the new preview at the top); keep the list where it was.
      const listTop = document.querySelector(".finder-files")?.scrollTop || 0;
      ui.docId = id;
      render();
      document.querySelector(".finder-files").scrollTop = listTop;
    },
    filter: h("div", { class: "finder-filter" }, search, tagFilter),
    preview,
  });
  filterList();

  watchIndexing(store, render);

  return { controls, content };
}

function emptyPreview() {
  return h("div", { class: "preview-empty" }, icon("file", 40), h("p", {}, "Selecteer een document om het te bekijken."));
}

/** Why indexing the document failed, with a button to try again. */
function indexFailure(doc, reloadDocs) {
  const tryAgain = async () => {
    try {
      await api.reindexDocument(doc.id);
      await reloadDocs();
    } catch (err) {
      toast(`Opnieuw inlezen mislukt: ${err.message}`, "error");
    }
  };

  return h(
    "div",
    { class: "notice notice-error" },
    h("span", {}, `Inlezen is mislukt: ${doc.index_error}`),
    h("button", { class: "btn btn-small btn-secondary", onClick: tryAgain }, "Opnieuw inlezen"),
  );
}

/** What the document holds. A PDF is shown in the document viewer of the
 *  overlay; any other document, and a PDF the viewer cannot show, as the
 *  text that was kept at the upload. */
function docContent(doc) {
  const text = h("pre", { class: "preview-text" }, doc.preview_text || "Geen voorbeeld beschikbaar.");
  if (doc.mime_type !== "application/pdf") return text;

  const viewer = h("div", { class: "preview-document" });
  import("/beleidskompas-admin/overlay/shared/document-viewer.js")
    .then(({ showDocument }) => showDocument(viewer, { url: api.downloadUrl(doc.id) }))
    .catch(() => viewer.replaceWith(text));
  return viewer;
}

function docPreview(doc, { store, allTags, reloadDocs }) {
  // The steps that tick the document, each with its substeps that use it. A substep without a choice of its own uses all documents of its step.
  const usedIn = store.flow.steps
    .filter((s) => api.stepDocumentIds(s).has(doc.id))
    .map((s) => {
      const subs = (s.substeps || []).filter((sub) => !sub.document_ids || sub.document_ids.map(String).includes(doc.id));
      return subs.length ? `${s.title} (${subs.map((sub) => sub.title).join(", ")})` : s.title;
    });

  const actions = h(
    "div",
    { class: "preview-actions" },
    h(
      "button",
      {
        class: "btn btn-small btn-secondary",
        onClick: async () => {
          const name = await askText({ title: "Document hernoemen", label: "Bestandsnaam", value: doc.filename, confirm: "Hernoemen", required: true });
          if (!name || name === doc.filename) return;
          try {
            await api.updateDocument(doc.id, { filename: name });
            await reloadDocs();
          } catch (err) {
            toast(`Hernoemen mislukt: ${err.message}`, "error");
          }
        },
      },
      "Hernoemen",
    ),
    h(
      "button",
      {
        class: "btn btn-small btn-secondary",
        onClick: async () => {
          // The tags of the library as pills, with those of this document on; a click turns a tag on or off.
          const chosen = new Set(doc.tags);
          const pills = allTags.map((tag) =>
            h("button", { type: "button", class: "badge badge-waiting", "aria-pressed": String(chosen.has(tag)), onClick: (e) => {
              if (!chosen.delete(tag)) chosen.add(tag);
              e.target.setAttribute("aria-pressed", String(chosen.has(tag)));
            } }, tag),
          );
          const added = await askText({ title: "Tags", content: pills.length ? h("div", { class: "tags" }, pills) : null, label: "Nieuwe tag", placeholder: "Bijv. omgevingswet", confirm: "Opslaan" });
          if (added === null) return;
          try {
            await api.updateDocument(doc.id, { tags: [...chosen, added] });
            await reloadDocs();
          } catch (err) {
            toast(`Tags opslaan mislukt: ${err.message}`, "error");
          }
        },
      },
      "Tags",
    ),
    h("a", { class: "btn btn-small btn-secondary", href: api.downloadUrl(doc.id), download: doc.filename }, icon("download", 14), "Downloaden"),
    h(
      "button",
      {
        class: "btn btn-small btn-danger",
        onClick: async () => {
          // The saved versions that tick the document, per template.
          const templates = store.templates
            .map((t) => ({ name: t.name, versions: t.versions.filter((v) => (v.snapshot.steps || []).some((s) => api.stepDocumentIds(s).has(doc.id))).sort((a, b) => a.version - b.version) }))
            .filter((t) => t.versions.length);
          const used = templates.map((t) => `${t.name} (${t.versions.map((v) => `v${v.version}`).join(", ")})`).join(", ");
          const message = `Weet je zeker dat je “${doc.filename}” wilt verwijderen?${used ? ` Het wordt gebruikt in ${used}. Na het verwijderen kun je deze versies niet meer live zetten.` : ""}`;
          if ((await askText({ title: "Document verwijderen?", message, confirm: "Verwijderen" })) === null) return;
          try {
            await api.deleteDocument(doc.id);
            toast(`Document “${doc.filename}” verwijderd.`, "success");
            store.ui.docId = null;
            await reloadDocs();
          } catch (err) {
            toast(`Verwijderen mislukt: ${err.message}`, "error");
          }
        },
      },
      icon("trash", 14),
      "Verwijderen",
    ),
  );

  return h(
    "div",
    { class: "preview" },
    h("div", { class: "preview-head" }, h("h2", {}, doc.filename), actions),
    h(
      "dl",
      { class: "kv kv-inline" },
      h("dt", {}, "Type"), h("dd", {}, doc.mime_type),
      h("dt", {}, "Grootte"), h("dd", {}, formatBytes(doc.size_bytes)),
      h("dt", {}, "Laatst geüpload"), h("dd", {}, formatDate(doc.uploaded_at)),
      h("dt", {}, "Tags"), h("dd", { class: "tags" }, doc.tags.length ? doc.tags.map((tag) => h("span", { class: "badge badge-waiting" }, tag)) : "geen"),
      h("dt", {}, "Gebruikt in"), h("dd", {}, usedIn.length ? usedIn.join(", ") : "geen stappen"),
      h("dt", {}, "Status"), h("dd", {}, statusBadge(doc)),
    ),
    doc.index_status === "failed" ? indexFailure(doc, reloadDocs) : null,
    docContent(doc),
  );
}
