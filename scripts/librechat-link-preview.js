"use strict";

// Request-time link-preview metadata. At startup the branding wrapper writes a
// marked block with the env settings into index.html. When the admin panel has
// published its own settings, this overlay swaps that block in every HTML shell
// LibreChat sends, so a change in the admin panel needs no restart.
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

function loadLinkPreview() {
  for (const candidate of ["./link-preview.js", "../services/admin-overlay/admin/lib/link-preview.js"]) {
    const file = path.resolve(__dirname, candidate);
    if (fs.existsSync(file)) return require(file);
  }
  throw new Error("link-preview.js ontbreekt");
}
const linkPreview = loadLinkPreview();

function createBlockSource({ filename = process.env.GOVCHAT_LINK_PREVIEW_FILE || "/app/govchat-public/link-preview.json", env = process.env } = {}) {
  let cacheKey = "";
  let cached = null;
  let lastWarning = "";
  const appName = env.APP_TITLE || "GovChat-NL";
  let publicURL = "";
  try { publicURL = linkPreview.httpURL(env.PUBLIC_BASE_URL || env.DOMAIN_CLIENT || "", "PUBLIC_BASE_URL"); } catch { publicURL = ""; }
  // Returns the block to insert, or null to keep the startup block.
  return function currentBlock() {
    try {
      let stat;
      try { stat = fs.lstatSync(filename); } catch (error) { if (error.code === "ENOENT") { cacheKey = ""; cached = null; return null; } throw error; }
      const key = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
      if (key !== cacheKey) {
        const metadata = linkPreview.readPublished(filename);
        cached = metadata ? linkPreview.renderBlockFromMetadata(metadata, { appName, publicURL }) : null;
        cacheKey = key;
      }
      lastWarning = "";
      return cached;
    } catch (error) {
      // A broken file must not take the chat down: keep the startup metadata.
      if (error.message !== lastWarning) console.error("GovChat linkvoorbeeld: " + error.message + "; instellingen uit de serverconfiguratie gebruikt");
      lastWarning = error.message;
      return null;
    }
  };
}

function transformHTML(body, currentBlock) {
  if (typeof body !== "string" || !body.includes(linkPreview.START_MARKER)) return body;
  const block = currentBlock();
  return block ? linkPreview.replaceBlock(body, block) : body;
}

function patchResponse(response, currentBlock) {
  const send = response.send;
  response.send = function sendWithLinkPreview(body) {
    return send.call(this, transformHTML(body, currentBlock));
  };
}

function installLinkPreviewOverlay(options = {}) {
  const currentBlock = createBlockSource(options);
  const original = Module._load;
  const patched = new WeakSet();
  const suffix = `${path.sep}node_modules${path.sep}express${path.sep}index.js`;
  Module._load = function loadWithLinkPreview(request, parent, isMain) {
    const exports = original.apply(this, arguments);
    if (exports && exports.response && !patched.has(exports.response)) {
      let resolved = "";
      try { resolved = Module._resolveFilename(request, parent, isMain); } catch { resolved = ""; }
      if (resolved.endsWith(suffix) && typeof exports.response.send === "function") {
        patchResponse(exports.response, currentBlock);
        patched.add(exports.response);
      }
    }
    return exports;
  };
}

module.exports = { createBlockSource, transformHTML, patchResponse, installLinkPreviewOverlay };
