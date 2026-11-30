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

import { getLibreChatAuthToken, librechatFetch, newClientMessageId } from "../../shared/librechat-api.js";

const BELEIDSKOMPAS_ENDPOINT = "govchat-beleidskompas";
// nginx forwards this to the store's "my cases" API, which answers with
// the cases of the logged-in user only (it reads who that is from the
// LibreChat cookie).
const STORE_URL = "/govchat-api/beleidskompas";
const NO_PARENT_MESSAGE_ID = "00000000-0000-0000-0000-000000000000";
// How much text of attached documents LibreChat passes on with a message.
// Its own default is 100000 tokens, and what is over the limit is left out
// without a warning.
const FILE_TOKEN_LIMIT = 200000;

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
 *  step and substep it is about and the template version the page loaded. */
export async function sendBeleidskompasFeedback({ rating, comment, stepId, substepId, versionId }) {
  const resp = await fetch("/govchat-api/beleidskompas-feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rating, comment: String(comment || ""), step_id: stepId, substep_id: substepId || null, version_id: versionId || null }),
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
export async function sendBeleidskompasGeneralFeedback(text) {
  const resp = await librechatFetch("/govchat-api/beleidskompas-general-feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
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

/** Adds a document to LibreChat as text ("Upload as Text"). LibreChat checks
 *  the type and the size (fileConfig in librechat.yaml), reads the text out
 *  of the file and keeps it with the user. The result goes along with the
 *  next message, as one of the `files` of sendBeleidskompasChatMessage; from
 *  then on LibreChat sends the text with every message of that conversation. */
export async function uploadBeleidskompasDocument(file) {
  const form = new FormData();
  form.append("endpoint", BELEIDSKOMPAS_ENDPOINT);
  form.append("endpointType", "custom");
  form.append("file_id", newClientMessageId());
  form.append("tool_resource", "context");
  form.append("message_file", "true");
  form.append("file", file, file.name);
  const resp = await librechatFetch("/api/files", { method: "POST", body: form });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.file_id) throw new Error(String(data?.message || data?.error || `HTTP ${resp.status}`));
  return { file_id: data.file_id, filepath: data.filepath, type: data.type, filename: data.filename || file.name };
}

/** Sends one message to the Beleidskompas custom endpoint and waits for
 *  the full reply via SSE. `files` are documents added with
 *  uploadBeleidskompasDocument that have not gone along with a message yet.
 *  Returns { conversationId, messageId, text }.
 *  `pause(ms)` waits between two tries to start the answer. */
export async function sendBeleidskompasChatMessage(
  { text, conversationId, parentMessageId, files },
  { pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {},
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
      files: files || [],
      fileTokenLimit: FILE_TOKEN_LIMIT,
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

  const streamId = startData.streamId;
  const token = await getLibreChatAuthToken(false);
  const streamResp = await fetch(`/api/agents/chat/stream/${encodeURIComponent(streamId)}`, {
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

/** The id of the last message of a LibreChat conversation. LibreChat links
 *  every message to the one before it. The page sends that id along with
 *  the next message; without it, the next message would start a new
 *  branch in the conversation as LibreChat shows it. */
export async function fetchLastMessageId(conversationId) {
  const resp = await librechatFetch(`/api/messages/${encodeURIComponent(conversationId)}`, { method: "GET" });
  if (!resp.ok) throw new Error(`Kon het gesprek niet ophalen (HTTP ${resp.status}).`);
  const messages = await resp.json().catch(() => []);
  const last = (Array.isArray(messages) ? messages : [])
    .slice()
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
    .pop();
  return (last && last.messageId) || null;
}

/** The state of a case as the store keeps it: the newest report per
 *  substep and the turns of the conversation. Throws
 *  when the case is not in the store or belongs to another user. */
export async function fetchCaseState(caseId) {
  const resp = await fetch(`${STORE_URL}/cases/${encodeURIComponent(caseId)}`, { cache: "no-store" });
  if (!resp.ok) throw new Error(`Kon de stand van de casus niet ophalen (HTTP ${resp.status}).`);
  return resp.json();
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
    results[substepId] = { report_text: String(report.text || ""), citations: report.citations || [], retrieval_trace: report.retrieval_trace || null, updated_at: updatedAt };
    if (updatedAt >= newest) {
      newest = updatedAt;
      lastReportSubstepId = substepId;
    }
  }
  const messages = (state?.turns || []).map((t) => ({
    role: t.role,
    text: String(t.text || ""),
    agent: t.role === "assistant" ? t.step_id || null : null,
    substepId: t.asked_from || "",
    ts: t.created_at,
  }));
  return { results, messages, lastReportSubstepId };
}

/** The user's own cases from the store, newest first, so a case can be
 *  reopened without its id already being in sessionStorage. */
export async function listBeleidskompasCases(limit) {
  const resp = await fetch(`${STORE_URL}/cases?limit=${encodeURIComponent(limit || 20)}`, { cache: "no-store" });
  if (!resp.ok) throw new Error(`Kon casuslijst niet ophalen (HTTP ${resp.status}).`);
  const cases = await resp.json().catch(() => []);
  return (Array.isArray(cases) ? cases : []).map((c) => ({
    conversationId: c.id,
    title: String(c.title || "").trim() || "Naamloze casus",
    updatedAt: c.updated_at || c.created_at || null,
  }));
}
