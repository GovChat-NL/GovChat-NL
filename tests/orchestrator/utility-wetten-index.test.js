"use strict";

// Zoeken in de wettenindex (#381) met een nep-Qdrant en nep-LiteLLM.
const test = require("node:test");
const assert = require("node:assert/strict");
const lib = "../../services/admin-overlay/admin/lib/";
const { createWettenIndex, sparseQuery, tokens } = require(lib + "wetten-index");
const { wettenTool } = require(lib + "utility-wetten");

const now = () => Date.parse("2026-12-17T10:00:00Z");
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function point(bwb, article, part = 0, extra = {}) {
  return {
    id: `${bwb}-${article}-${part}`, score: 1,
    payload: {
      bwb_id: bwb, law_title: "Algemene wet bestuursrecht", type: "wet", article, article_title: null,
      path: ["Hoofdstuk 6 Aanvullende bepalingen over bezwaar en beroep"], part,
      text: "1 De termijn voor het indienen van een bezwaar- of beroepschrift bedraagt zes weken.\n" + "x ".repeat(300),
      valid_from: "2026-07-01", juriconnect: `jci1.3:c:${bwb}&artikel=${article}`,
      link: `https://wetten.overheid.nl/jci1.3:c:${bwb}&artikel=${article}&z=2026-07-01&g=2026-07-01`, indexed_at: "2026-12-17T03:00:00+00:00",
      ...extra,
    },
  };
}

function fake({ dense = 4, points = 100, embedding = [0.1, 0.2, 0.3, 0.4], hits } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method: init.method || "GET", body, headers: init.headers });
    if (url.endsWith("/collections/wetten_artikelen")) {
      if (points === null) return json({ status: { error: "Not found" } }, 404);
      return json({ result: { points_count: points, config: { params: { vectors: dense ? { betekenis: { size: dense, distance: "Cosine" } } : {} } } } });
    }
    if (url.endsWith("/v1/embeddings")) return embedding ? json({ data: [{ index: 0, embedding }] }) : json({ error: "down" }, 500);
    if (url.endsWith("/points/query")) {
      return json({ result: { points: hits || [point("BWBR0005537", "6:7"), point("BWBR0005537", "6:7", 1), point("BWBR0005537", "6:8"), point("onzin", "1")] } });
    }
    return json({}, 404);
  };
  return { calls, fetchImpl };
}

const env = { WETTEN_INDEX_QDRANT_URL: "http://qdrant:6333/", WETTEN_INDEX_QDRANT_API_KEY: "test-sleutel", LITELLM_URL: "http://litellm:4000", LITELLM_API_KEY: "test", WETTEN_INDEX_EMBEDDING_MODEL: "govchat-embedding" };

test("discover: words and meaning are fused with RRF and each article appears once", async () => {
  const { calls, fetchImpl } = fake();
  const index = createWettenIndex({ env, fetchImpl, now });
  const found = await index.discover("termijn voor bezwaar tegen een besluit", { limit: 5 });
  assert.equal(found.mode, "hybrid");
  assert.deepEqual(found.articles.map((a) => a.article), ["6:7", "6:8"]);
  assert.ok(found.articles[0].snippet.length <= 360);
  assert.match(found.articles[0].link, /^https:\/\/wetten\.overheid\.nl\/jci1\.3:c:BWBR0005537&artikel=6:7/);
  const query = calls.find((c) => c.url.endsWith("/points/query"));
  assert.equal(query.url, "http://qdrant:6333/collections/wetten_artikelen/points/query");
  assert.equal(query.headers["api-key"], "test-sleutel");
  assert.deepEqual(query.body.query, { fusion: "rrf" });
  assert.deepEqual(query.body.prefetch.map((p) => p.using), ["woorden", "betekenis"]);
  assert.deepEqual(query.body.prefetch[0].query, sparseQuery("termijn voor bezwaar tegen een besluit"));
  const embed = calls.find((c) => c.url.endsWith("/v1/embeddings"));
  assert.deepEqual(embed.body, { model: "govchat-embedding", input: ["termijn voor bezwaar tegen een besluit"] });
});

test("discover: without an embedding model, or when it fails, only words are used", async () => {
  for (const setup of [{ env: { ...env, WETTEN_INDEX_EMBEDDING_MODEL: "" }, fake: {} }, { env, fake: { embedding: null } }, { env, fake: { embedding: [1, 2] } }, { env, fake: { dense: 0 } }]) {
    const { calls, fetchImpl } = fake(setup.fake);
    const found = await createWettenIndex({ env: setup.env, fetchImpl, now }).discover("bezwaartermijn", { limit: 5 });
    assert.equal(found.mode, "keyword");
    const query = calls.find((c) => c.url.endsWith("/points/query")).body;
    assert.equal(query.using, "woorden");
    assert.equal(query.prefetch, undefined);
  }
});

test("discover: a missing, empty or failing index is reported as unavailable", async () => {
  for (const options of [{ points: null }, { points: 0 }]) {
    const { fetchImpl } = fake(options);
    await assert.rejects(createWettenIndex({ env, fetchImpl, now }).discover("bezwaar"), { code: "INDEX_UNAVAILABLE" });
  }
  await assert.rejects(createWettenIndex({ env, fetchImpl: async () => { throw new Error("ECONNREFUSED"); }, now }).discover("bezwaar"), { code: "INDEX_UNAVAILABLE" });
});

test("discover: a query of stopwords only is refused, and links outside wetten.overheid.nl are dropped", async () => {
  const { fetchImpl } = fake({ embedding: null, hits: [point("BWBR0005537", "1:1", 0, { link: "https://example.org/x" })] });
  const index = createWettenIndex({ env, fetchImpl, now });
  await assert.rejects(index.discover("wat is het"), { code: "INVALID_INPUT" });
  const found = await index.discover("bestuursorgaan");
  assert.equal(found.articles[0].link, null);
});

test("tokens: the same words as the indexer, without stopwords", () => {
  assert.deepEqual(tokens("Hoeveel tijd heeft iemand om bezwaar te maken?"), ["hoeveel", "tijd", "iemand", "bezwaar", "maken"]);
});

test("wetten tool: discover only works when the index is switched on", async () => {
  const { fetchImpl } = fake();
  const index = createWettenIndex({ env, fetchImpl, now });
  const body = { action: "discover", query: "termijn voor bezwaar" };
  await assert.rejects(wettenTool(body, { default_timezone: "Europe/Amsterdam" }, null, { now, index }), { code: "INDEX_DISABLED" });
  await assert.rejects(wettenTool(body, { wetten_index: true }, null, { now, index: null }), { code: "INDEX_DISABLED" });
  const result = await wettenTool({ ...body, limit: 1 }, { wetten_index: true, default_timezone: "Europe/Amsterdam" }, null, { now, index });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "hybrid");
  assert.equal(result.total, 1);
  assert.match(result.notice, /De index wijst alleen aan/);
  assert.equal(result.index_note, undefined);
  const dated = await wettenTool({ ...body, date: "2025-01-01" }, { wetten_index: true, default_timezone: "Europe/Amsterdam" }, null, { now, index });
  assert.match(dated.index_note, /valid today/);
  await assert.rejects(wettenTool({ ...body, limit: 11 }, { wetten_index: true }, null, { now, index }), { code: "INVALID_INPUT" });
});
