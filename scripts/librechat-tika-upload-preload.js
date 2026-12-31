'use strict';
// Selective, version-checked overlay for the pinned LibreChat upload handler.
// No file/context filter, no DB access, no changes to native text or media.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const origin = 'http://govchat-upload-extractor:8000';
const routeFile = fs.existsSync(path.join(__dirname, 'document-extractor-routes.json'))
  ? path.join(__dirname, 'document-extractor-routes.json')
  : path.join(__dirname, '../services/document-extractor/routes.json');
const mimes = new Set(Object.values(JSON.parse(fs.readFileSync(routeFile, 'utf8')))
  .flatMap(route => route.mimes));
const marker = `configuredText = await parseText({ req, file, file_id, allowNativeFallback: false });
      } catch (err) {`;

function rejectFallback(file) {
  if (mimes.has(file?.mimetype?.toLowerCase())) {
    const error = new Error('Document extraction failed. Please try again later or upload a readable, smaller document.');
    error.code = 'TIKA_EXTRACTION_FAILED';
    throw error;
  }
}

// v0.9.0 moved the fallback itself into @librechat/api (extractContextText). The upload
// handler still hands it the built-in document parser as `resolveDocumentText`, which that
// function calls only after the configured extraction failed or came back empty.
const markerV090 = `      resolveDocumentText,
      extractInspectable: extractInspectableFileText,`;

function patchUploadSource(source) {
  if (source.includes('.rejectFallback(file);')) {
    throw new Error('Unsupported LibreChat upload handler: Tika fallback guard requires revalidation');
  }
  const guard = `require(${JSON.stringify(__filename)}).rejectFallback(file);`;
  const before = source.split(marker).length === 2, v090 = source.split(markerV090).length === 2;
  if (before === v090) {
    throw new Error('Unsupported LibreChat upload handler: Tika fallback guard requires revalidation');
  }
  if (before) {
    return source.replace(marker, marker + `
        ${guard}`);
  }
  if (!source.includes('const { text } = await extractContextText({') ||
      !source.includes('parseText: (allowNativeFallback) =>')) {
    throw new Error('Unsupported LibreChat upload handler: Tika fallback guard requires revalidation');
  }
  return source.replace(markerV090, `      resolveDocumentText: () => {
        ${guard}
        return resolveDocumentText();
      },
      extractInspectable: extractInspectableFileText,`);
}

function install() {
  if (process.env.GOVCHAT_TIKA_UPLOAD_ENABLED !== 'true') return;
  const ragOrigin = process.env.RAG_API_URL;
  const splitRouter = process.env.GOVCHAT_PROJECT_RAG_ENABLED === 'true' &&
    ragOrigin === 'http://projects-rag-router:8000';
  if (ragOrigin !== origin && !splitRouter) {
    throw new Error('Tika upload guard requires the private Tika extraction origin');
  }
  const previous = Module._extensions['.js'];
  Module._extensions['.js'] = function load(module, filename) {
    if (filename.replace(/\\/g, '/').endsWith('/api/server/services/Files/process.js')) {
      return module._compile(patchUploadSource(fs.readFileSync(filename, 'utf8')), filename);
    }
    return previous(module, filename);
  };
}

module.exports = { rejectFallback, patchUploadSource, install };
install();
