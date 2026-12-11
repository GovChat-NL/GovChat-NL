const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createVersimpelaarCore } = require('../../services/admin-overlay/admin/lib/versimpelaar-core');
const core = createVersimpelaarCore();
const dir = path.join(__dirname, 'corpus');
const terms = ['Provinciale Staten', 'Gedeputeerde Staten', 'Commissaris van de Koning', 'Gemeenteraad', 'Burgemeester', 'Wethouder', 'Subsidie', 'Begroting', 'Verordening'];
// Stored first-attempt drafts from a capable LLM (see corpus/llm-drafts). Under
// the former all-or-nothing checks half of them failed (paragraph count, exact
// term counts or any verifier doubt). Every one must now be delivered.
for (const file of fs.readdirSync(path.join(dir, 'llm-drafts')).filter(f => /\.B[12]\.json$/.test(f)).sort()) {
  test(`corpus draft ${file} is delivered with honest status`, async () => {
    const [base, level] = file.split('.');
    const source = fs.readFileSync(path.join(dir, `${base}.txt`), 'utf8');
    const draft = JSON.parse(fs.readFileSync(path.join(dir, 'llm-drafts', file), 'utf8'));
    const verify = JSON.parse(fs.readFileSync(path.join(dir, 'llm-drafts', file.replace('.json', '.verify.json')), 'utf8'));
    assert.deepEqual(core.issues(source.trim(), draft.text.trim(), terms), []);
    const result = await core.simplify({ text: source, level, preserved_words: terms }, async messages => JSON.stringify(JSON.parse(messages[1].content).rewritten ? verify : draft));
    core.result(result, source.trim(), level, terms);
    const doubted = !(verify.equivalent && verify.legal_equivalent && verify.complete && verify.no_added_facts && !verify.discrepancies.length);
    if (result.chunks === 1 && doubted && draft.text.trim() !== source.trim()) assert.equal(result.checks.factual_equivalence, false);
  });
}
