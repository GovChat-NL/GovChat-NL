'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
// Execute the actual release policy logic and its real browser-equivalent URL guard.
module.exports = function loadPolicies(root) {
  const ts = require('typescript');
  const filename = path.join(root, 'client/src/utils/policies.ts');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS }, reportDiagnostics: true,
  });
  assert.deepEqual(compiled.diagnostics || [], []);
  const module = { exports: {} };
  vm.runInNewContext(compiled.outputText, { module, exports: module.exports, require(name) {
    assert.equal(name, 'librechat-data-provider');
    return require('librechat-data-provider');
  } }, { filename });
  return module.exports;
};
