'use strict';
// Languages the Vertaler can offer. The administrator chooses a subset
// (VERTALER_LANGUAGES or the admin panel); users never send free text as a
// language, only one of these codes. `name` is shown to users, `prompt` is the
// unambiguous name given to the language model.
const LANGUAGES = Object.freeze([
  { code: 'nl', name: 'Nederlands', prompt: 'Dutch (Nederlands)' },
  { code: 'en', name: 'Engels', prompt: 'English' },
  { code: 'de', name: 'Duits', prompt: 'German (Deutsch)' },
  { code: 'fr', name: 'Frans', prompt: 'French (français)' },
  { code: 'es', name: 'Spaans', prompt: 'Spanish (español)' },
  { code: 'it', name: 'Italiaans', prompt: 'Italian (italiano)' },
  { code: 'pt', name: 'Portugees', prompt: 'Portuguese (português)' },
  { code: 'pl', name: 'Pools', prompt: 'Polish (polski)' },
  { code: 'tr', name: 'Turks', prompt: 'Turkish (Türkçe)' },
  { code: 'ar', name: 'Arabisch', prompt: 'Modern Standard Arabic', rtl: true },
  { code: 'uk', name: 'Oekraïens', prompt: 'Ukrainian' },
  { code: 'ru', name: 'Russisch', prompt: 'Russian' },
  { code: 'ro', name: 'Roemeens', prompt: 'Romanian' },
  { code: 'bg', name: 'Bulgaars', prompt: 'Bulgarian' },
  { code: 'hu', name: 'Hongaars', prompt: 'Hungarian' },
  { code: 'cs', name: 'Tsjechisch', prompt: 'Czech' },
  { code: 'el', name: 'Grieks', prompt: 'Greek' },
  { code: 'sv', name: 'Zweeds', prompt: 'Swedish' },
  { code: 'da', name: 'Deens', prompt: 'Danish' },
  { code: 'no', name: 'Noors', prompt: 'Norwegian (Bokmål)' },
  { code: 'fi', name: 'Fins', prompt: 'Finnish' },
  { code: 'fy', name: 'Fries', prompt: 'West Frisian (Frysk)' },
  { code: 'pap', name: 'Papiaments', prompt: 'Papiamento' },
  { code: 'zh', name: 'Chinees (vereenvoudigd)', prompt: 'Simplified Chinese' },
  { code: 'ja', name: 'Japans', prompt: 'Japanese' },
  { code: 'ko', name: 'Koreaans', prompt: 'Korean' },
  { code: 'hi', name: 'Hindi', prompt: 'Hindi' },
  { code: 'id', name: 'Indonesisch', prompt: 'Indonesian' },
  { code: 'fa', name: 'Perzisch (Farsi)', prompt: 'Persian (Farsi)', rtl: true },
  { code: 'so', name: 'Somalisch', prompt: 'Somali' },
  { code: 'ti', name: 'Tigrinya', prompt: 'Tigrinya' },
].map(Object.freeze));
const BY_CODE = new Map(LANGUAGES.map(language => [language.code, language]));
const AUTO = 'auto';
const TONES = Object.freeze(['neutraal', 'formeel', 'informeel']);
const language = code => BY_CODE.get(code) || null;
// What the browser gets: no prompt names.
const publicLanguage = code => { const found = language(code); return found ? { code: found.code, name: found.name, ...(found.rtl ? { rtl: true } : {}) } : null; };

module.exports = { LANGUAGES, AUTO, TONES, language, publicLanguage };
