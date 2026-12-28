// Talking to Beleidskompas from the browser. Messages go through LibreChat:
// Beleidskompas is a LibreChat custom endpoint ("govchat-beleidskompas" in
// librechat.yaml), so a case is a LibreChat conversation and the case id is
// its conversationId. The state of a case (the reports and the
// conversation) is kept by the Beleidskompas store, which the page
// reads through /govchat-api/beleidskompas/.
//
// Sending a message takes two calls: POST /api/agents/chat/:endpoint returns
// a {streamId} at once, and the reply arrives via SSE on
// GET /api/agents/chat/stream/:streamId (streamId === conversationId).
// LibreChat keeps a request running when the page stops listening, says
// which requests are running, and lets a page listen again.

import { getLibreChatAuthToken, librechatFetch, newClientMessageId } from "../../shared/librechat-api.js";

const BELEIDSKOMPAS_ENDPOINT = "govchat-beleidskompas";
// nginx forwards this to the store's "my cases" API, which answers with
// the cases of the logged-in user only (it reads who that is from the
// LibreChat cookie).
const STORE_URL = "/govchat-api/beleidskompas";
const NO_PARENT_MESSAGE_ID = "00000000-0000-0000-0000-000000000000";

/** Extracts the assistant's text from a LibreChat message object. LibreChat
 *  puts the text in the content parts and leaves `.text` empty once it uses
 *  those. */
function extractMessageText(message) {
  if (!message) return "";
  if (Array.isArray(message.content)) {
    const textPart = message.content.find((p) => p && p.type === "text" && typeof p.text === "string");
    if (textPart && textPart.text.trim()) return textPart.text.trim();
  }
  return String(message.text || "").trim();
}

/** Sends a rating for an answer to the admin, which stores it anonymously:
 *  no user or conversation id, only the rating, an optional comment, the
 *  step and substep it is about and the template version the page loaded.
 *  `kind` is the kind of the message the rating is for, and empty for an
 *  ordinary answer. */
export async function sendBeleidskompasFeedback({ rating, comment, stepId, substepId, versionId, kind }) {
  const resp = await fetch("/govchat-api/beleidskompas-feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rating, comment: String(comment || ""), step_id: stepId, substep_id: substepId || null, version_id: versionId || null, kind: kind || "" }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
}

/** The e-mail address LibreChat has for the logged-in user ("" when it has none). */
export async function fetchOwnEmail() {
  const resp = await librechatFetch("/api/user");
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const user = await resp.json().catch(() => ({}));
  return String(user?.email || "").trim();
}

/** Sends general feedback (free text about Beleidskompas as a whole) to the
 *  admin. Not anonymous: the admin looks up the sender's e-mail address from
 *  the access token, so an admin can reply. */
export async function sendBeleidskompasGeneralFeedback(text, category) {
  const resp = await librechatFetch("/govchat-api/beleidskompas-general-feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, category }),
  });
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
}

const REQUEST_META_LABEL = "beleidskompas-request";

/** The only channel to the orchestrator is the chat message, so what the
 *  orchestrator needs to know about a request travels behind the visible
 *  text of the message, in a markdown link definition with base64 JSON:
 *  the substep and the message the user typed. A markdown view does not show the definition, and what
 *  the user typed sits inside the JSON, so it can never be mistaken for
 *  one of those fields. The visible text is what the chat of LibreChat
 *  shows for this message. The reports and the conversation so
 *  far are not sent along: the orchestrator reads those from the store. A
 *  typed message means a conversation turn. Without one, Beleidskompas
 *  writes the report of the substep. */
export function composePrompt({ substep, message }) {
  const request = { substep_id: substep.id, message: String(message || "").trim() };
  const visible = request.message || `Deelstap ${substep.label}: ${substep.title}`;
  return `${visible}\n\n[${REQUEST_META_LABEL}]: data:application/json;base64,${base64Utf8(JSON.stringify(request))}`;
}

/** The request in a message composed by composePrompt: `{ substep_id,
 *  message }`, or null when the text holds none. */
export function readRequest(text) {
  const marker = `[${REQUEST_META_LABEL}]: data:application/json;base64,`;
  const at = String(text || "").lastIndexOf(marker);
  if (at === -1) return null;
  try {
    const bytes = Uint8Array.from(atob(text.slice(at + marker.length).trim()), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (_) {
    return null;
  }
}

/** btoa only takes bytes, so the text goes through UTF-8 first. */
function base64Utf8(text) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// What the page says when Beleidskompas cannot be reached, by HTTP status
// (0: the request got no response at all).
const CONNECTION_CAUSES = {
  0: "Geen verbinding met Beleidskompas.",
  429: "De limiet voor het aantal berichten is bereikt.",
  502: "Beleidskompas is tijdelijk niet beschikbaar.",
  503: "Beleidskompas is tijdelijk niet beschikbaar.",
  504: "Beleidskompas deed er te lang over (time-out).",
};
// A 503 means LibreChat did not take the message, so only a 503 is sent
// again after these pauses; after other failures it may already be there.
const RETRY_PAUSES_MS = [500, 1000, 2000];

/** fetch rejects with a TypeError when there is no connection; that
 *  counts as a response with status 0. */
function noResponse(err) {
  if (!(err instanceof TypeError)) throw err;
  return { ok: false, status: 0, json: async () => ({}) };
}

/** Sends one message to the Beleidskompas custom endpoint and waits for
 *  the full reply via SSE. Returns { conversationId, messageId, text }.
 *  `pause(ms)` waits between two tries to start the answer. `onStart(id)`
 *  runs when LibreChat took the message, with the id of the case, which a
 *  new case gets at that moment. */
export async function sendBeleidskompasChatMessage(
  { text, conversationId, parentMessageId },
  { pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), onStart } = {},
) {
  const messageId = newClientMessageId();
  const startAnswer = () => librechatFetch("/api/agents/chat/" + BELEIDSKOMPAS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      sender: "User",
      isCreatedByUser: true,
      messageId,
      parentMessageId: parentMessageId || NO_PARENT_MESSAGE_ID,
      conversationId: conversationId || null,
      endpoint: BELEIDSKOMPAS_ENDPOINT,
      endpointType: "custom",
      model: BELEIDSKOMPAS_ENDPOINT,
      isContinued: false,
      isRegenerate: false,
      isTemporary: false,
      editedContent: null,
      addedConvo: null,
    }),
  }).catch(noResponse);
  let startResp = await startAnswer();
  for (const ms of RETRY_PAUSES_MS) {
    if (startResp.status !== 503) break;
    await pause(ms);
    startResp = await startAnswer();
  }
  const startData = await startResp.json().catch(() => ({}));
  if (!startResp.ok || !startData?.streamId) {
    throw new Error(
      CONNECTION_CAUSES[startResp.status] || String(startData?.message || startData?.error || `Kon geen antwoord starten (HTTP ${startResp.status}).`),
    );
  }

  if (onStart) onStart(startData.streamId);
  return listenForAnswer(startData.streamId);
}

/** Waits for the reply of the request that is running in a case. With
 *  `resume`, the page listens again to a request it stopped listening to:
 *  after another case was open, or after a reload. */
export async function listenForAnswer(streamId, resume = false) {
  const token = await getLibreChatAuthToken(false);
  const streamResp = await fetch(`/api/agents/chat/stream/${encodeURIComponent(streamId)}${resume ? "?resume=true" : ""}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
  }).catch(noResponse);
  if (!streamResp.ok || !streamResp.body) {
    throw new Error(CONNECTION_CAUSES[streamResp.status] || `Kon geen antwoordstroom openen (HTTP ${streamResp.status}).`);
  }

  const reader = streamResp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let finalPayload = null;
  let sawError = null;

  while (true) {
    const { value, done } = await reader.read().catch(() => {
      throw new Error(CONNECTION_CAUSES[0]);
    });
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx;
    while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
      const rawEvent = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      let eventName = "message";
      const dataLines = [];
      for (const line of rawEvent.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;

      let payload;
      try {
        payload = JSON.parse(dataLines.join("\n"));
      } catch (_) {
        continue;
      }

      if (eventName === "error" || payload?.error) {
        sawError = String(payload?.error || payload?.message || "Onbekende foutmelding van de server.");
        continue;
      }
      if (payload?.final) {
        finalPayload = payload;
      }
    }
    if (finalPayload) break;
  }
  try {
    reader.cancel();
  } catch (_) {
    // The reply is complete; a failed cancel of the stream changes nothing.
  }

  if (!finalPayload) {
    throw new Error(sawError || "Geen eindantwoord ontvangen van Beleidskompas.");
  }

  const responseMessage = finalPayload.responseMessage || {};
  return {
    conversationId: finalPayload?.conversation?.conversationId || streamId,
    messageId: responseMessage.messageId || null,
    text: extractMessageText(responseMessage),
  };
}

/** The request that is running in a case, as the page sent it:
 *  `{ substep_id, message }`. Null when none is running. */
export async function runningRequest(caseId) {
  const resp = await librechatFetch(`/api/agents/chat/status/${encodeURIComponent(caseId)}`, { method: "GET" });
  const status = resp.ok ? await resp.json().catch(() => ({})) : {};
  return status.active ? readRequest(status.resumeState?.userMessage?.text) || {} : null;
}

/** The cases of the user in which a request is running, each with the
 *  substep the request is about: a Map of case id to substep id. */
export async function runningSubsteps() {
  const resp = await librechatFetch("/api/agents/chat/active", { method: "GET" });
  const { activeJobIds = [] } = resp.ok ? await resp.json().catch(() => ({})) : {};
  const requests = await Promise.all(activeJobIds.map((id) => runningRequest(id).catch(() => null)));
  return new Map(activeJobIds.map((id, i) => [id, requests[i]?.substep_id || ""]).filter((entry, i) => requests[i]));
}

/** The last message of a LibreChat conversation: `{ id, text, request }`.
 *  LibreChat links every message to the one before it. The page sends the
 *  id along with the next message; without it, the next message would
 *  start a new branch in the conversation as LibreChat shows it. `text` is
 *  what Beleidskompas answered last, and `request` the request it
 *  answered. */
export async function fetchLastMessage(conversationId) {
  const resp = await librechatFetch(`/api/messages/${encodeURIComponent(conversationId)}`, { method: "GET" });
  if (!resp.ok) throw new Error(`Kon het gesprek niet ophalen (HTTP ${resp.status}).`);
  const messages = await resp.json().catch(() => []);
  const sorted = (Array.isArray(messages) ? messages : []).slice().sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
  const last = sorted.at(-1);
  if (!last) return { id: null, text: "", request: null };
  const asked = sorted.find((m) => m.messageId === last.parentMessageId);
  return { id: last.messageId || null, text: last.isCreatedByUser ? "" : extractMessageText(last), request: readRequest(asked?.text) };
}

/** Adds a file to the case as a document of this chat. The store reads the
 *  text out of it and indexes it; the agents search in it once it is
 *  ready. Returns the document as the store keeps it. */
export async function addCaseDocument(caseId, file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  // In pieces: String.fromCharCode cannot take a whole file as arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return documentRequest(`${STORE_URL}/cases/${encodeURIComponent(caseId)}/documents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: file.name, mime_type: file.type || "application/octet-stream", content_base64: btoa(binary) }),
  });
}

/** Takes a document out of the case. The agents no longer search in it. */
export function removeCaseDocument(caseId, documentId) {
  return documentRequest(`${STORE_URL}/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}`, { method: "DELETE" });
}

async function documentRequest(url, options) {
  const resp = await fetch(url, options);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(resp.status === 413 ? "het bestand is te groot" : String(data.error || `HTTP ${resp.status}`));
  return data;
}

/** The state of a case as the store keeps it: the newest report per
 *  substep and the turns of the conversation. Throws
 *  when the case is not in the store or belongs to another user. */
export async function fetchCaseState(caseId, { opened = false } = {}) {
  const resp = await fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}${opened ? "?view=open" : ""}`, { cache: "no-store" });
  if (!resp.ok) throw new Error(`Kon de stand van de casus niet ophalen (HTTP ${resp.status}).`);
  return resp.json();
}

/** Makes the factsheet of a step of a case from the reports of its
 *  substeps, in place of the one it had. Throws with the reason the store
 *  gives when it is not made. */
export async function makeFactsheet(caseId, stepId) {
  const resp = await fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}/factsheets/${encodeURIComponent(stepId)}`, { method: "POST" });
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
}

/** Download one case document or a ZIP with both in the chosen format. */
export function caseExportUrl(caseId, kind, format) {
  return `${STORE_URL}/cases/${encodeURIComponent(caseId)}/export/${kind}/${format}`;
}

/** The citations of a case: what the markers in its reports and answers
 *  point to. */
export async function fetchCaseCitations(caseId) {
  const resp = await fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}/citations`, { cache: "no-store" });
  if (!resp.ok) throw new Error(`Kon de bronnen van de casus niet ophalen (HTTP ${resp.status}).`);
  const { citations } = await resp.json();
  return Array.isArray(citations) ? citations : [];
}

/** The address of the file of a document, as the user opens it from the
 *  case: a document of the library, or one of this chat. */
export function caseDocumentFileUrl(caseId, documentId) {
  return `${STORE_URL}/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}/file`;
}

/** An instrument of the Instrumentenkoffer with its description:
 *  `{ id, name, category, sections }`. Throws with the text the panel shows
 *  when the instrument cannot be read, for example because it was removed
 *  after the scores were calculated. */
export async function fetchInstrument(id) {
  const resp = await fetch(`${STORE_URL}/instruments/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (resp.status === 404) throw new Error("De beschrijving van dit instrument is niet meer beschikbaar.");
  if (!resp.ok) throw new Error(`Kon de beschrijving van het instrument niet ophalen (HTTP ${resp.status}).`);
  const { instrument } = await resp.json();
  return instrument;
}

/** The address of an image in the description of an instrument. */
export function instrumentImageUrl(imageId) {
  return `${STORE_URL}/instrument-images/${encodeURIComponent(imageId)}/file`;
}

/** Turns the state from the store into what the screen works with: the
 *  report per substep (`results`, in the shape of the step cards), the
 *  chat messages and the substep with the newest report
 *  (`lastReportSubstepId`), so a reopened case continues there. */
export function readCaseState(state) {
  const results = {};
  let lastReportSubstepId = "";
  let newest = "";
  for (const [substepId, report] of Object.entries(state?.reports || {})) {
    const updatedAt = String(report.created_at || "");
    results[substepId] = { report_text: String(report.text || ""), retrieval_trace: report.retrieval_trace || null, updated_at: updatedAt, behind: Boolean(report.behind), isNew: Boolean(report.new), progress: report.progress ?? "" };
    if (updatedAt >= newest) {
      newest = updatedAt;
      lastReportSubstepId = substepId;
    }
  }
  const messages = (state?.turns || []).map((t) => ({
    role: t.role,
    text: String(t.text || ""),
    agent: t.role === "assistant" ? t.step_id || null : null,
    kind: t.kind || null,
    data: t.data || null,
    substepId: t.asked_from || "",
    ts: t.created_at,
  }));
  return { results, messages, lastReportSubstepId, factsheets: state?.factsheets || {} };
}

/** Gives a case a name of the user's own: first in the store, then in
 *  LibreChat, where the case is a conversation with a title of its own.
 *  Returns the name as the store keeps it: one line, cut when it is long. */
export async function renameCase(caseId, title) {
  const json = (method, data) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const stored = await fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}/title`, json("PUT", { title }));
  if (!stored.ok) throw new Error(`HTTP ${stored.status}`);
  const kept = (await stored.json()).title;
  const renamed = await librechatFetch("/api/convos/update", json("POST", { arg: { conversationId: caseId, title: kept } }));
  if (!renamed.ok) throw new Error(`HTTP ${renamed.status}`);
  return kept;
}

/** The user's own cases from the store: the starred ones first, and then
 *  the one that was worked on last first. `newSubsteps` are the substeps
 *  with an answer that came in after the user last looked at the case.
 *  Each case has
 *  the template version it started on (`versionId`) and, per substep with
 *  a report, how far that report is (`reports`, see substepStatus). */
export async function listBeleidskompasCases() {
  const resp = await fetch(`${STORE_URL}/cases?limit=200`, { cache: "no-store" });
  if (!resp.ok) throw new Error(`Kon casuslijst niet ophalen (HTTP ${resp.status}).`);
  const cases = await resp.json().catch(() => []);
  return (Array.isArray(cases) ? cases : []).map((c) => ({
    conversationId: c.id,
    title: String(c.title || "").trim() || "Naamloze casus",
    updatedAt: c.updated_at || c.created_at || null,
    starred: Boolean(c.starred),
    newSubsteps: c.new_substeps || [],
    versionId: String(c.template_version_id ?? ""),
    liveVersionId: String(c.live_version_id ?? ""),
    reports: c.reports || {},
  }));
}

/** Opening a blank workspace precedes assignment of a conversation ID. */
export async function recordNewCaseOpened() {
  const response = await fetch(`${STORE_URL}/cases/opened`, { method: "POST", keepalive: true });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

/** Deletes a case with everything under it. */
export async function deleteCase(caseId) {
  const resp = await fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}`, { method: "DELETE" });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
}

/** Stars a case, or takes its star away. */
export async function starCase(caseId, starred) {
  const resp = await fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}/star`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ starred }) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
}

/** Tells the store that the user looks at a case now, so the answers in its
 *  chat are no longer new and, with `substepId`, neither is the report of
 *  that substep. */
export function markCaseSeen(caseId, substepId, selected = false) {
  fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}/seen`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ substep_id: substepId, selected }) }).catch(console.error);
}

/** Runs `load`, and when it fails runs it again up to 3 times, a second apart. */
export async function withRetries(load) {
  for (let retry = 0; ; retry++) {
    try {
      return await load();
    } catch (err) {
      if (retry === 3) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

export async function downloadMigration(caseId) {
  const response = await fetch(caseExportUrl(caseId, "migratie", "json"), { cache: "no-store" });
  if (!response.ok) throw new Error("Exporteren is mislukt. Probeer het opnieuw.");
  const blob = await response.blob();
  const { digest } = JSON.parse(await blob.text());
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `casus-${caseId}-migratie.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  return digest;
}

export async function migrationRequest(caseId, destination, body) {
  const path = `${STORE_URL}/cases/${encodeURIComponent(caseId)}/migration`;
  const response = await librechatFetch(destination ? `${path}/${encodeURIComponent(destination)}/import` : path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || (response.status === 413 ? "Het migratiebestand is te groot." : "Migreren is mislukt. Probeer het opnieuw.")), { status: response.status });
  return result.id;
}
