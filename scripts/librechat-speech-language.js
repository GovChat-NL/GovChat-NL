"use strict";

// Request-time default for LibreChat's speech-to-text language (`languageSTT`).
// LibreChat sends `speech.speechTab.speechToText` from getAppConfig to the
// browser, which uses it only when the user has not chosen a language yet.
const fs = require("node:fs");
const Module = require("node:module");
const { AUTO, validateMetadata, languageFromEnv } = require("./speech-language");

function readLanguage({ filename = process.env.GOVCHAT_SPEECH_LANGUAGE_FILE || "/app/govchat-public/speech-language.json", env = process.env } = {}) {
  try {
    // O_NOFOLLOW refuses a symlink in the same call that opens the file (no check-then-use race).
    const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try { return validateMetadata(JSON.parse(fs.readFileSync(fd, "utf8"))).language; }
    finally { fs.closeSync(fd); }
  } catch (error) {
    // Optional admin-overlay profile absent: use env/default. Corrupt metadata is an error.
    if (error.code !== "ENOENT") throw new Error("Publieke spraaktaalmetadata ongeldig of onleesbaar");
    return languageFromEnv(env).language;
  }
}

let lastWarning = "";
// A broken speech setting must not take the whole chat down: log it and leave
// LibreChat's own behaviour (no default language) in place.
function effectiveLanguage(options) {
  try { lastWarning = ""; return readLanguage(options); }
  catch (error) {
    if (error.message !== lastWarning) console.error("GovChat spraaktaal: " + error.message + "; standaardtaal niet toegepast");
    lastWarning = error.message;
    return AUTO;
  }
}

function overlaySpeechLanguage(config, language) {
  if (!config || typeof config !== "object" || language === AUTO) return config;
  const speechTab = config.speech?.speechTab;
  // Speech-to-text switched off in the config (for example minimal UI): leave it off.
  if (speechTab?.speechToText === false) return config;
  // `true` equals LibreChat's own default (speech-to-text on), so the object form keeps that behaviour.
  const speechToText = speechTab?.speechToText && typeof speechTab.speechToText === "object" ? speechTab.speechToText : {};
  return {
    ...config,
    speech: { ...config.speech, speechTab: { ...speechTab, speechToText: { ...speechToText, languageSTT: language } } },
  };
}

function installSpeechLanguageOverlay() {
  const original = Module._load;
  const wrapped = new WeakSet();
  const target = "/app/api/server/services/Config/app.js";
  Module._load = function loadWithSpeechLanguage(request, parent, isMain) {
    const exports = original.apply(this, arguments);
    if (exports && !wrapped.has(exports) && Module._resolveFilename(request, parent, isMain) === target) {
      if (typeof exports.getAppConfig !== "function") throw new Error("LibreChat-spraaktaaloverlay niet compatibel met configuratie-API");
      const fn = exports.getAppConfig;
      exports.getAppConfig = async function () { return overlaySpeechLanguage(await fn.apply(this, arguments), effectiveLanguage()); };
      wrapped.add(exports);
    }
    return exports;
  };
}

module.exports = { readLanguage, effectiveLanguage, overlaySpeechLanguage, installSpeechLanguageOverlay };
