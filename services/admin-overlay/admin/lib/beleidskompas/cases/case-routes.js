"use strict";

const { logActivity } = require("../shared/activity");

/**
 * The HTTP endpoints of the Beleidskompas store.
 *
 * There are two kinds of caller. n8n is trusted: it sends the store token
 * (BELEIDSKOMPAS_STORE_TOKEN) with every request, as a bearer token or in
 * the header x-govchat-token, the same two ways the other internal
 * endpoints of this service take a token. Because n8n is trusted, it also
 * names the user the case belongs to (`user_id`, the LibreChat user id the
 * bridge passes on). The page is not trusted: it sends no token and names
 * no user; the user is read from the LibreChat login (`resolveUser`, the
 * same check the service does for the transcript sessions). The page reads
 * under /my, and adds and removes the documents of a chat there. The
 * repository checks every case against the user.
 *
 * The handlers are plain functions: they take `{ headers, params, query,
 * body }` and return `{ status, body }`. That keeps them testable without
 * express. mount() ties them to an express app; only there is express
 * loaded.
 *
 * Every endpoint answers JSON. An error from the repository (400, 403, 404, or
 * 503 while the database is not ready yet) becomes the HTTP status;
 * anything else is a 500 with a generic message.
 */

const { HttpError } = require("../shared/errors");
const { createTokenCheck } = require("../shared/internal-token");
const { writeFactsheet: writeWithModel } = require("../factsheets/write-factsheet");
const { migrationFile, digest } = require("./case-migration");
const { exportCase, FORMATS } = require("../exports/case-export");

// "1.3 en 1.5"
const SUBSTEP_LIST = new Intl.ListFormat("nl", { type: "conjunction" });

/** `writeFactsheet` asks the chat model for a factsheet; the tests replace it.
 *  `getCitations(caseId, numbers)` gives the citations of a case with those numbers. */
function createBeleidskompasHandlers({ repository, internalToken, resolveUser, getLive, getDocuments, storeCitations, getCitations, writeFactsheet = writeWithModel }) {
  const refuseToken = createTokenCheck(internalToken);

  /** The answer when a request from n8n may not go through, or null when
   *  it may. */
  function refuse(req) {
    if (!repository) return { status: 503, body: { error: "Beleidskompas store is not configured" } };
    return refuseToken(req.headers);
  }

  // The user comes from the body of a write and from the query of a read.
  function userOf(req) {
    return String((req.body && req.body.user_id) || (req.query && req.query.user_id) || "").trim();
  }

  /** Turns the result of `work`, or the error it raised, into a response. */
  async function answer(work) {
    try {
      return { status: 200, body: await work() };
    } catch (err) {
      if (err instanceof HttpError) return { status: err.status, body: { error: err.message } };
      console.error("[beleidskompas-store]", err);
      return { status: 500, body: { error: "Beleidskompas store error" } };
    }
  }

  /** For n8n: runs `work` when the token is right. */
  function handle(req, work) {
    const refused = refuse(req);
    if (refused) return Promise.resolve(refused);
    return answer(work);
  }

  /** For the page: runs `work(userId)` for the logged-in LibreChat user. */
  function handleMine(req, work) {
    if (!repository) return Promise.resolve({ status: 503, body: { error: "Beleidskompas store is not configured" } });
    const user = typeof resolveUser === "function" ? resolveUser(req) : null;
    const userId = String((user && user.id) || "").trim();
    if (!userId) return Promise.resolve({ status: 401, body: { error: "Unauthorized" } });
    return answer(() => work(userId));
  }

  const q = (req) => req.query || {};
  const b = (req) => req.body || {};
  const p = (req) => req.params || {};

  return {
    // The live template for the orchestrator, read from the template tables.
    live: (req) => Promise.resolve(refuseToken(req.headers) || answer(async () => (typeof getLive === "function" ? getLive() : {}))),

    newCaseOpened: (req) => handleMine(req, (userId) => {
      logActivity("case.opened", "user", { actor_id: userId });
      return { ok: true };
    }),

    myCases: (req) => handleMine(req, (userId) => repository.listCases({ userId, limit: q(req).limit })),

    myCase: (req) =>
      handleMine(req, async (userId) => {
        const state = await repository.getState({ caseId: p(req).id, userId, maxTurns: q(req).view === "open" ? null : q(req).max_turns });
        if (!state) throw new HttpError(404, "Unknown case");
        if (q(req).view === "open") logActivity("case.selected", "user", { actor_id: userId, case_id: state.id });
        return state;
      }),

    // The user gives a case a name of their own: one line of at most 60
    // characters. An empty name is refused. The answer has the name as it
    // was stored.
    setMyTitle: (req) =>
      handleMine(req, async (userId) => {
        const title = String(b(req).title || "").replace(/\s+/g, " ").trim().slice(0, 60).trim();
        if (!title) throw new HttpError(400, "Title is required");
        await repository.setTitle({ caseId: p(req).id, userId, title });
        logActivity("case.renamed", "user", { actor_id: userId, case_id: p(req).id });
        return { title };
      }),

    // The user stars a case, or takes the star away.
    setMyStar: (req) =>
      handleMine(req, async (userId) => {
        const starred = b(req).starred === true;
        await repository.setStarred({ caseId: p(req).id, userId, starred });
        return { starred };
      }),

    // The user looks at a case, on the substep `substep_id`: the chat and the report of that substep are no longer new.
    setMySeen: (req) => handleMine(req, async (userId) => {
      await repository.markSeen({ caseId: p(req).id, userId, substepId: b(req).substep_id });
      if (b(req).selected === true) logActivity("case.selected", "user", { actor_id: userId, case_id: p(req).id });
      return { ok: true };
    }),
    deleteMyCase: (req) =>
      handleMine(req, async (userId) => {
        await repository.deleteCase({ caseId: p(req).id, userId });
        logActivity("case.deleted", "user", { actor_id: userId, case_id: p(req).id });
        return { ok: true };
      }),

    // A document the user adds in a chat goes to the document repository
    // (`getDocuments`), which indexes it like a document of the library.
    addMyDocument: (req) =>
      handleMine(req, async (userId) => {
        const state = await repository.getState({ caseId: p(req).id, userId, maxTurns: 1 });
        if (!state) throw new HttpError(404, "Unknown case");
        const document = await getDocuments().uploadDocument({ ...b(req), case_id: state.id });
        logActivity("case.document_added", "user", { actor_id: userId, case_id: state.id, document_id: document.id });
        return document;
      }),

    removeMyDocument: (req) =>
      handleMine(req, async (userId) => {
        await getDocuments().deleteCaseDocument({ caseId: p(req).id, userId, documentId: p(req).docId });
        logActivity("case.document_removed", "user", { actor_id: userId, case_id: p(req).id, document_id: p(req).docId });
        return { ok: true };
      }),

    // The user asks for the factsheet of a step, once every substep of the
    // step has a report. A new factsheet replaces the old one; when making
    // it fails, the old one stays.
    makeMyFactsheet: (req) =>
      handleMine(req, async (userId) => {
        const state = await repository.getState({ caseId: p(req).id, userId, maxTurns: 1 });
        if (!state) throw new HttpError(404, "Unknown case");
        const { flow, settings } = await getLive();
        const step = flow?.steps.find((s) => s.id === p(req).stepId);
        if (!step) throw new HttpError(404, "Unknown step");
        const missing = step.substeps.flatMap((s, i) => (state.reports[s.id] ? [] : [`${step.nr}.${i + 1}`]));
        if (missing.length) throw new HttpError(400, `Werk eerst deelstap ${SUBSTEP_LIST.format(missing)} uit.`);
        const reports = Object.fromEntries(step.substeps.map((s) => [s.id, state.reports[s.id].text]));
        const written = await writeFactsheet({ step, reports, model: settings.default_model });
        // Markers that point to no citation of the case go.
        const { text } = await storeCitations({ caseId: state.id, stepId: step.id, text: written });
        if (!text.trim()) throw new HttpError(502, "Het model gaf een lege factsheet");
        const factsheet = await repository.setFactsheet({ caseId: state.id, userId, stepId: step.id, text });
        logActivity("factsheet.made", "user", { actor_id: userId, case_id: state.id, step_id: step.id });
        return factsheet;
      }),

    // The Rapport or the Factsheet of the user's case as a Word or PDF
    // file, with what is stored now. The answer has `file`, which mount
    // sends as the file itself.
    exportMyCase: (req) =>
      handleMine(req, async (userId) => {
        const { kind, format } = p(req);
        const migration = kind === "migratie" && format === "json";
        const document = ["rapport", "factsheet", "both", "gesprek"].includes(kind) && Object.hasOwn(FORMATS, format);
        if (!migration && !document) throw new HttpError(404, "Unknown export");
        const state = await repository.getState({ caseId: p(req).id, userId, maxTurns: migration || kind === "gesprek" ? null : 1 });
        if (!state) throw new HttpError(404, "Unknown case");
        let file;
        if (migration) {
          const snapshot = migrationFile(state);
          const content = Buffer.from(JSON.stringify({ snapshot, digest: digest(snapshot) }));
          file = { content, mime: "application/json", filename: `${state.title || "Casus"} - migratie.json` };
        } else {
          const { flow } = await getLive();
          file = await exportCase({ state, flow, kind, format, getCitations: (numbers) => getCitations(state.id, numbers) });
        }
        logActivity("case.exported", "user", { actor_id: userId, case_id: state.id, kind, format });
        return { file };
      }),

    startMigration: (req) => handleMine(req, (userId) => repository.startMigration({
      sourceId: p(req).id, userId, authorization: req.headers?.authorization, fileDigest: b(req).digest,
    })),
    importMigration: (req) => handleMine(req, (userId) => repository.importMigration({
      sourceId: p(req).id, destinationId: p(req).destination, userId, file: b(req).snapshot,
    })),

    listCases: (req) => handle(req, () => repository.listCases({ userId: userOf(req), limit: q(req).limit })),

    // The orchestrator also reads new cases, so an unknown case is empty
    // here. For the page it stays a 404.
    getCase: (req) =>
      handle(req, async () => {
        const state = await repository.getState({ caseId: p(req).id, userId: userOf(req), maxTurns: q(req).max_turns });
        if (q(req).report_substep) {
          logActivity("report.requested", "user", { actor_id: userOf(req), case_id: p(req).id, substep_id: q(req).report_substep });
        }
        return state || { id: p(req).id, case_text: null, reports: {}, turns: [] };
      }),

    setText: (req) => handle(req, () => repository.setCaseText({ caseId: p(req).id, userId: userOf(req), text: b(req).text })),

    setTitle: (req) =>
      handle(req, async () => {
        await repository.setTitle({ caseId: p(req).id, userId: userOf(req), title: b(req).title });
        return { ok: true };
      }),

    // The agent of a step wrote references in the text. `storeCitations` stores a
    // citation for each and puts a marker in its place. The report is
    // stored with the markers, and the answer has that text.
    addReport: (req) =>
      handle(req, async () => {
        const caseId = p(req).id;
        const userId = userOf(req);
        const ids = { case_id: caseId, case_owner_id: userId, substep_id: b(req).substep_id };
        let cited, saved;
        try {
          // A citation belongs to a case, so the case has to be there first.
          await repository.ensureCase({ id: caseId, userId });
          cited = await storeCitations({ caseId, stepId: b(req).step_id, substepId: b(req).substep_id, text: b(req).text });
          saved = await repository.addReport({ caseId, userId, substepId: b(req).substep_id, text: cited.text, retrievalTrace: b(req).retrieval_trace });
        } catch (error) {
          logActivity("report.save_failed", "service", ids);
          throw error;
        }
        const event = { ...ids, version: saved.version };
        logActivity("report.saved", "service", event);
        // The workspace considers a substep done once its first report exists.
        if (saved.version === 1) logActivity("substep.completed", "service", event);
        return { ...saved, text: cited.text };
      }),

    addTurn: (req) =>
      handle(req, () =>
        repository.addTurn({
          caseId: p(req).id,
          userId: userOf(req),
          role: b(req).role,
          stepId: b(req).step_id,
          askedFrom: b(req).asked_from,
          newInformation: b(req).new_information,
          kind: b(req).kind,
          data: b(req).data,
          text: b(req).text,
        }),
      ),
  };
}

/** Ties the handlers to an express app under `/api/beleidskompas`. The
 *  page's endpoints get the whole request, because `resolveUser` reads the
 *  cookies. */
function mount(app, { repository, internalToken, resolveUser, getLive, getDocuments, storeCitations, getCitations }) {
  const handlers = createBeleidskompasHandlers({ repository, internalToken, resolveUser, getLive, getDocuments, storeCitations, getCitations });
  const route = (handler) => (req, res) =>
    handler({ headers: req.headers, params: req.params, query: req.query, body: req.body, cookies: req.cookies }).then((answer) => {
      const file = answer.status === 200 && answer.body.file;
      if (!file) return res.status(answer.status).json(answer.body);
      res.setHeader("Content-Type", file.mime);
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
      res.send(file.content);
    });
  app.get("/api/beleidskompas/live", route(handlers.live));
  app.post("/api/beleidskompas/my/cases/opened", route(handlers.newCaseOpened));
  app.get("/api/beleidskompas/my/cases", route(handlers.myCases));
  app.get("/api/beleidskompas/my/cases/:id", route(handlers.myCase));
  app.put("/api/beleidskompas/my/cases/:id/title", route(handlers.setMyTitle));
  app.put("/api/beleidskompas/my/cases/:id/star", route(handlers.setMyStar));
  app.put("/api/beleidskompas/my/cases/:id/seen", route(handlers.setMySeen));
  app.delete("/api/beleidskompas/my/cases/:id", route(handlers.deleteMyCase));
  app.post("/api/beleidskompas/my/cases/:id/documents", route(handlers.addMyDocument));
  app.delete("/api/beleidskompas/my/cases/:id/documents/:docId", route(handlers.removeMyDocument));
  app.post("/api/beleidskompas/my/cases/:id/factsheets/:stepId", route(handlers.makeMyFactsheet));
  app.get("/api/beleidskompas/my/cases/:id/export/:kind/:format", route(handlers.exportMyCase));
  app.post("/api/beleidskompas/my/cases/:id/migration", route(handlers.startMigration));
  app.post("/api/beleidskompas/my/cases/:id/migration/:destination/import", route(handlers.importMigration));
  app.get("/api/beleidskompas/cases", route(handlers.listCases));
  app.get("/api/beleidskompas/cases/:id", route(handlers.getCase));
  app.put("/api/beleidskompas/cases/:id/text", route(handlers.setText));
  app.put("/api/beleidskompas/cases/:id/title", route(handlers.setTitle));
  app.post("/api/beleidskompas/cases/:id/reports", route(handlers.addReport));
  app.post("/api/beleidskompas/cases/:id/turns", route(handlers.addTurn));
}

module.exports = { createBeleidskompasHandlers, mount };
