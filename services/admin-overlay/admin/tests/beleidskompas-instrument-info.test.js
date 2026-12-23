"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { instrumentText } = require("../lib/beleidskompas/instruments/instrument-text");
const { mount } = require("../lib/beleidskompas/instruments/info-routes");

test("instrumentText writes every piece type, with sub-sections one level deeper", () => {
  const sections = [
    {
      title: "Wat is het", label: "A",
      pieces: [
        { type: "text", text: "Een tekst." },
        { type: "list", ordered: false, items: ["een", "twee"] },
        { type: "list", ordered: true, items: ["eerst", "dan"] },
        { type: "table", header: ["Kolom", "Waarde"], rows: [["a", "1"], ["b", "2"]] },
        { type: "image", file: "x.png", caption: "Het proces" },
        { type: "image", file: "y.png", caption: "" },
        { type: "note", text: "Let op" },
      ],
      sections: [{ title: "Detail", label: "", pieces: [{ type: "text", text: "Dieper." }], sections: [] }],
    },
    { title: "Daarna", label: "B", pieces: [], sections: [] },
  ];
  assert.equal(instrumentText(sections), [
    "# A Wat is het",
    "Een tekst.",
    "- een\n- twee",
    "1. eerst\n2. dan",
    "Kolom | Waarde\na | 1\nb | 2",
    "[Afbeelding: Het proces]",
    "[Afbeelding: y.png]",
    "Opmerking: Let op",
    "## Detail",
    "Dieper.",
    "# B Daarna",
  ].join("\n"));
});

test("instrumentText says when there is no description", () => {
  assert.equal(instrumentText([]), "Er is geen beschrijving van dit instrument opgeslagen.");
});

const TOKEN = "store-secret";

/** `allowed` is what the live template says about the tool; `checked` gets the arguments of the question. */
async function post({ token, body, result = { found: true, instruments: [] }, allowed: toolAllowed = true, checked = [] }) {
  let handlers;
  const asked = [];
  const repository = { liveInstrumentInfo: async (name) => { asked.push(name); return result; } };
  const templates = { liveToolAllowed: async (...args) => { checked.push(args); return toolAllowed; } };
  mount({ post: (path, ...added) => { handlers = { path, added }; } }, { internalToken: TOKEN, getRepository: () => repository, getTemplates: () => templates });

  const answer = { status: 200, body: null, asked, path: handlers.path };
  const res = {
    status(code) { answer.status = code; return res; },
    json(value) { answer.body = value; },
  };
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {}, body };
  const [requireToken, run] = handlers.added;
  let allowed = false;
  requireToken(req, res, () => { allowed = true; });
  if (allowed) await run(req, res);
  return answer;
}

test("the info endpoint needs the store token, refuses an empty name and passes the answer through", async () => {
  const result = { found: true, instruments: [{ name: "Subsidies", category: "", text: "# A Wat" }] };

  assert.equal((await post({ body: { name: "Subsidies" } })).status, 401);
  assert.equal((await post({ token: TOKEN, body: { name: "  " } })).status, 400);
  assert.equal((await post({ token: TOKEN, body: {} })).status, 400);

  const answer = await post({ token: TOKEN, body: { name: " Subsidies " }, result });
  assert.equal(answer.path, "/api/beleidskompas/instruments/info");
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, result);
  assert.deepEqual(answer.asked, ["Subsidies"]);
});

test("the info endpoint refuses a step that does not have the tool, before it looks anything up", async () => {
  const checked = [];
  const answer = await post({ token: TOKEN, body: { step_id: "stap1", substep_id: "1.2", name: "Subsidies" }, allowed: false, checked });

  assert.equal(answer.status, 403);
  assert.deepEqual(answer.body, { error: "This tool is not available in this step or sub-step" });
  assert.deepEqual(answer.asked, []);
  assert.deepEqual(checked, [["stap1", "1.2", "instrument_info"]]);
});
