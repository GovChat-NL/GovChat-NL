"use strict";
(function(root) {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const labels = { queued: "In wachtrij", processing: "Wordt verwerkt", published: "Gepubliceerd", failed: "Verwerking mislukt", obsolete: "Vervallen", cleaned: "Opgeschoond" };
  function status(document) { return document.deleted ? "Verwijderd" : labels[document.status] || "Status onbekend"; }
  function canReplace(document) { return Boolean(document && !document.deleted && typeof document.source === "string" && document.source.startsWith("upload:")); }
  // Presentation settings with an environment default and an override in this panel.
  const SETTINGS = {
    links: { path: "/source-links", env: "DOCUMENT_LIBRARY_SOURCE_LINKS", label: "Klikbare bronnen", saved: "Instelling voor klikbare bronnen opgeslagen. Nieuwe antwoorden gebruiken deze direct." },
    originals: { path: "/source-originals", env: "DOCUMENT_LIBRARY_SOURCE_ORIGINALS", label: "Origineel bestand tonen", saved: "Instelling voor het originele bestand opgeslagen. Die geldt direct." },
  };
  class Api {
    constructor(fetchImpl, base) { this.fetch = fetchImpl; this.base = base; this.csrf = null; this.config = null; this.policy = null; this.links = null; this.originals = null; this.uncertain = false; }
    async request(path, method = "GET", body, extraHeaders = {}) {
      const mutation = method !== "GET";
      if (mutation && !this.csrf) throw new Error("Laad de pagina opnieuw om uw beheersessie te controleren.");
      if (mutation && this.uncertain) throw new Error("Vernieuw eerst de actuele status voordat u opnieuw wijzigt.");
      if (mutation) this.uncertain = true;
      let response;
      try { response = await this.fetch(this.base + path, { method, credentials: "same-origin", cache: "no-store", redirect: "error", headers: { Accept: "application/json", ...(mutation ? { "X-CSRF-Token": this.csrf } : {}), ...extraHeaders }, ...(body === undefined ? {} : { body }) }); }
      catch { throw new Error("Verbinding mislukt. De bewerking kan al verwerkt zijn. Vernieuw eerst de status; probeer niet blind opnieuw."); }
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401 || data.error?.code === "CSRF_REJECTED") this.csrf = null;
        const error = new Error(response.status === 401 ? "Uw beheersessie is verlopen. Meld u opnieuw aan." : `Verzoek geweigerd (${data.error?.code || response.status}). Vernieuw de actuele status.`); error.code = data.error?.code; throw error;
      }
      return data;
    }
    acceptPolicy(data) { if (typeof data.enabled !== "boolean") throw new Error("De actuele instelling is onbekend. Vernieuw eerst de status."); this.policy = data.enabled; }
    async initialize() {
      this.policy = null;
      const auth = await this.request("/csrf"); this.csrf = auth.csrfToken; this.config = await this.request("/config");
      this.acceptPolicy(await this.request("/policy"));
      if (!this.config.configured) this.uncertain = false;
      return this.config;
    }
    // Loaded beside the page, not as part of it: an older gateway without these
    // settings must not block document management.
    loadSettings() { return Promise.all(Object.keys(SETTINGS).map(name => this.request(SETTINGS[name].path).then(data => this.acceptSetting(name, data)).catch(() => { this[name] = null; }))); }
    acceptSetting(name, data) { if (typeof data.enabled !== "boolean" || !["admin", "environment", "default"].includes(data.source)) throw new Error("De actuele instelling is onbekend. Vernieuw eerst de status."); this[name] = { enabled: data.enabled, source: data.source }; }
    async saveSetting(name, enabled) {
      if (!this[name] || (enabled !== null && typeof enabled !== "boolean")) throw new Error("Vernieuw eerst de actuele instelling.");
      this[name] = null;
      this.acceptSetting(name, enabled === null ? await this.request(SETTINGS[name].path, "DELETE") : await this.request(SETTINGS[name].path, "POST", JSON.stringify({ enabled }), { "Content-Type": "application/json" }));
      this.uncertain = false;
    }
    async savePolicy(enabled) {
      if (typeof this.policy !== "boolean" || typeof enabled !== "boolean") throw new Error("Vernieuw eerst de actuele instelling.");
      this.policy = null;
      this.acceptPolicy(await this.request("/policy", "POST", JSON.stringify({ enabled }), { "Content-Type": "application/json" }));
      this.uncertain = false;
    }
    upload(file, document) {
      if (!this.config?.configured || !file || file.size < 1 || file.size > this.config.maxUploadBytes) throw new Error("Kies een niet-leeg bestand binnen de uploadlimiet.");
      if (!this.config.formats.includes(file.name.split(".").pop().toLowerCase())) throw new Error("Dit bestandsformaat is niet toegestaan.");
      if (document && !canReplace(document)) throw new Error("Vervang mapdocumenten alleen in de bewaakte bronmap.");
      const params = new URLSearchParams({ filename: file.name }); if (document) params.set("document_id", document.id);
      // File is sent directly as raw bytes. No base64 or arrayBuffer copy.
      return this.request("/documents?" + params, "POST", file, { "Content-Type": "application/octet-stream" });
    }
    save(document, title, description) { return this.request(`/documents/${document.id}`, "PATCH", JSON.stringify({ title, description }), { "Content-Type": "application/json" }); }
    retry(document) { return this.request(`/documents/${document.id}/retry`, "POST", ""); }
    remove(document) { return this.request(`/documents/${document.id}`, "DELETE", undefined, { "X-Document-Library-Confirm-Delete": document.id }); }
  }
  function mount(document, window) {
    const $ = id => document.getElementById(id), el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const api = new Api(window.fetch.bind(window), new URL("api/admin/document-library", new URL(".", window.location.href)).pathname);
    let busy = false, selected = null, documents = [], cursors = [null], nextCursor = null, search = "", nextOffset = null;
    const say = (message, failed = false) => { $("notice").textContent = message; $("notice").classList.toggle("error", failed); $("notice").setAttribute("role", failed ? "alert" : "status"); };
    function lock() {
      for (const button of document.querySelectorAll("button")) button.disabled = busy;
      const policyKnown = typeof api.policy === "boolean";
      $("policy-toggle").disabled = busy || !api.csrf || api.uncertain || !policyKnown;
      $("policy-toggle").setAttribute("aria-checked", String(api.policy === true));
      $("policy-toggle").textContent = api.policy === true ? "Raadplegen uitschakelen" : "Raadplegen inschakelen";
      $("policy-status").textContent = !policyKnown ? "Actuele instelling onbekend. Vernieuw de status; wijzigen is geblokkeerd." : api.policy ? "Ingeschakeld voor alle aangemelde gebruikers." : "Uitgeschakeld voor alle aangemelde gebruikers.";
      for (const [name, setting] of Object.entries(SETTINGS)) {
        const sources = { admin: "ingesteld in dit beheerpaneel", environment: `ingesteld via ${setting.env}`, default: "GovChat-standaard" }, value = api[name];
        $(`${name}-toggle`).disabled = busy || !api.csrf || api.uncertain || !value;
        $(`${name}-reset`).disabled = busy || !api.csrf || api.uncertain || value?.source !== "admin";
        $(`${name}-toggle`).setAttribute("aria-checked", String(value?.enabled === true));
        $(`${name}-toggle`).textContent = `${setting.label} ${value?.enabled ? "uitschakelen" : "inschakelen"}`;
        $(`${name}-status`).textContent = !value ? "Actuele instelling onbekend. Vernieuw de status; wijzigen is geblokkeerd." : `${value.enabled ? "Ingeschakeld" : "Uitgeschakeld"} (${sources[value.source]}).`;
      }
      const ready = !busy && api.config?.configured && api.csrf && !api.uncertain;
      $("upload").disabled = !ready;
      $("previous").disabled = busy || cursors.length <= 1; $("next").disabled = busy || !nextCursor;
      for (const id of ["save", "delete"]) $(id).disabled = !ready || !selected || selected.deleted;
      $("replace").disabled = !ready || !canReplace(selected); $("replace-file").disabled = !ready || !canReplace(selected);
      $("retry").disabled = !ready || !selected || selected.deleted || selected.status !== "failed";
      $("preview").disabled = busy || !selected || selected.deleted || !UUID.test(selected.version_id || "");
      $("more-passages").disabled = busy || nextOffset === null;
      for (const id of ["title", "description"]) $(id).disabled = !ready || !selected || selected.deleted;
    }
    async function run(task) { if (busy) return; busy = true; lock(); try { await task(); } catch(e) { say(e.message, true); } finally { busy = false; lock(); } }
    function clearPreview() { $("preview-panel").hidden = true; $("passages").replaceChildren(); nextOffset = null; }
    function select(item) {
      selected = item; clearPreview(); $("detail").hidden = !item;
      if (!item) { lock(); return; }
      $("detail-heading").textContent = item.title || item.filename;
      $("title").value = item.title || ""; $("description").value = item.description || "";
      $("detail-state").textContent = `${status(item)} · ${canReplace(item) ? "Handmatige upload" : "Bronmap / registratie"} · ${item.version_id ? "Een gepubliceerde versie is beschikbaar" : "Nog niet gepubliceerd"}`;
      $("detail-identifiers").textContent = `Document ${item.id} · Gepubliceerde versie: ${item.version_id || "geen"} · Gewenste versie: ${item.desired_version_id || "geen"}`;
      $("detail-error").hidden = !item.error; $("detail-error").textContent = item.error ? `Verwerkingsfout: ${item.error}` : "";
      $("replace-file").value = ""; lock();
    }
    function render() {
      $("documents").replaceChildren(); $("count").textContent = `${documents.length} documenten op deze pagina`;
      $("page-label").textContent = `Pagina ${cursors.length}`;
      if (!documents.length) $("documents").append(el("p", "Geen documenten gevonden.", "hint"));
      for (const item of documents) {
        const row = el("article", undefined, "document"), body = el("div"), title = el("h3", item.title || item.filename), badge = el("span", status(item), "badge " + (Object.hasOwn(labels, item.status) ? item.status : ""));
        body.append(title, badge, el("span", item.source?.startsWith("upload:") ? "Upload" : "Bronmap", "hint"), el("p", item.filename));
        if (item.description) body.append(el("p", item.description));
        if (item.error) body.append(el("p", `Fout: ${item.error}`, "error"));
        const button = el("button", "Beheren", "secondary"); button.type = "button"; button.addEventListener("click", () => { if (!busy) { select(item); $("detail-heading").tabIndex = -1; $("detail-heading").focus(); } });
        row.append(body, button); $("documents").append(row);
      }
    }
    async function load() {
      const params = new URLSearchParams({ limit: "25" }); if (search) params.set("query", search); if (cursors.at(-1)) params.set("cursor", cursors.at(-1));
      const result = await api.request("/documents?" + params); documents = result.documents; nextCursor = result.next_cursor;
      api.uncertain = false;
      const id = selected?.id; render(); select(id ? documents.find(item => item.id === id) || null : null);
    }
    async function preview(append = false) {
      if (!selected?.version_id) return;
      const params = new URLSearchParams({ version_id: selected.version_id, limit: "3", offset: String(append ? nextOffset : 0) });
      try {
        const result = await api.request(`/documents/${selected.id}/content?` + params);
        if (!append) $("passages").replaceChildren();
        for (const passage of result.passages) { $("passages").append(el("p", `Passage ${passage.ordinal + 1} · ${passage.passage_id}`, "identifier"), el("pre", passage.text, "passage")); }
        nextOffset = result.next_offset; $("preview-version").textContent = `Document ${result.id} · Versie ${result.version_id}`; $("preview-panel").hidden = false;
      } catch(e) { clearPreview(); throw e; }
    }
    $("refresh").addEventListener("click", () => run(async () => { await api.initialize(); api.loadSettings().then(lock); if (!api.config.configured) throw new Error("De documentendienst is niet geconfigureerd. Neem contact op met de technisch beheerder."); await load(); say("Actuele documentstatus geladen."); }));
    $("policy-toggle").addEventListener("click", () => {
      if (busy || typeof api.policy !== "boolean" || api.uncertain || !api.csrf) return;
      const enabled = !api.policy;
      if (enabled && !window.confirm("Documenten raadpleegbaar maken voor ALLE aangemelde gebruikers van deze installatie?")) return;
      run(async () => { await api.savePolicy(enabled); say("Instelling opgeslagen. Ingestie en samenvattingen blijven ongewijzigd; er zijn geen documenten verwijderd."); });
    });
    for (const [name, setting] of Object.entries(SETTINGS)) {
      $(`${name}-toggle`).addEventListener("click", () => { if (!busy && api[name] && !api.uncertain && api.csrf) run(async () => { await api.saveSetting(name, !api[name].enabled); say(setting.saved); }); });
      $(`${name}-reset`).addEventListener("click", () => { if (!busy && api[name]?.source === "admin" && !api.uncertain && api.csrf) run(async () => { await api.saveSetting(name, null); say(`${setting.label}: volgt weer de omgevingsvariabele of de GovChat-standaard.`); }); });
    }
    $("search-form").addEventListener("submit", event => { event.preventDefault(); run(async () => { search = $("query").value.trim(); cursors = [null]; await load(); say("Zoekresultaten geladen."); }); });
    $("previous").addEventListener("click", () => run(async () => { cursors.pop(); await load(); }));
    $("next").addEventListener("click", () => run(async () => { cursors.push(nextCursor); await load(); }));
    $("close-detail").addEventListener("click", () => select(null));
    $("upload-form").addEventListener("submit", event => { event.preventDefault(); run(async () => { say("Bestand uploaden… Wacht op ontvangstbevestiging."); const result = await api.upload($("upload-file").files[0]); $("upload-file").value = ""; cursors = [null]; await load(); say(result.duplicate ? "Deze versie is al ontvangen. Controleer de verwerkingsstatus." : "Bestand ontvangen. Verwerking is gestart; vernieuw de status om publicatie te controleren."); }); });
    $("replace-form").addEventListener("submit", event => { event.preventDefault(); run(async () => { say("Vervanging uploaden… De gepubliceerde versie blijft beschikbaar tot de nieuwe versie gereed is."); await api.upload($("replace-file").files[0], selected); await load(); say("Vervanging ontvangen. Controleer de verwerkingsstatus."); }); });
    $("metadata-form").addEventListener("submit", event => { event.preventDefault(); run(async () => { await api.save(selected, $("title").value, $("description").value); await load(); say("Metadata opgeslagen. De versie-ID is niet gewijzigd."); }); });
    $("retry").addEventListener("click", () => run(async () => { await api.retry(selected); await load(); say("Verwerking opnieuw ingepland."); }));
    $("delete").addEventListener("click", () => {
      if (!selected || !window.confirm(`Document “${selected.title || selected.filename}” verwijderen? De gepubliceerde inhoud wordt direct ingetrokken voor alle gebruikers. Dit kan niet ongedaan worden gemaakt.`)) return;
      run(async () => { await api.remove(selected); select(null); await load(); say("Document verwijderd en publicatie ingetrokken. Fysieke opschoning volgt later."); });
    });
    $("preview").addEventListener("click", () => run(() => preview()));
    $("more-passages").addEventListener("click", () => run(() => preview(true)));
    run(async () => { await api.initialize(); api.loadSettings().then(lock); if (!api.config.configured) throw new Error("De documentendienst is niet geconfigureerd. Neem contact op met de technisch beheerder."); $("upload-limit").textContent = `Maximaal ${(api.config.maxUploadBytes / 1048576).toLocaleString("nl-NL")} MiB per bestand. Alleen oorspronkelijke bytes; geen URL-import.`; await load(); say("Bibliotheek geladen. Kies een document om het te beheren."); });
    return { api, select, load };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { Api, mount, canReplace, status };
  else mount(root.document, root);
})(typeof window === "undefined" ? globalThis : window);
