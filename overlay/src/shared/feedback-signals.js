// Herkent in het lopende gesprek of een antwoord waarschijnlijk niet goed ging (#442).
//
// Alleen eenvoudige regels op de tekst die al in de browser staat: een herhaalde of
// omgeformuleerde vraag, een correctie ("nee, ik bedoelde…"), een uiting van frustratie,
// of een antwoord waarin de assistent zelf zegt dat hij het niet weet. Er wordt niets
// verstuurd of bewaard; de uitkomst is alleen een voorstel dat de gebruiker ziet.
//
// Dit bestand heeft geen afhankelijkheden, zodat de tests het los kunnen draaien.

// Labels van LibreChat voor een duim omlaag (zie FEEDBACK_REASON_KEYS in LibreChat).
export const TAGS = Object.freeze({
  not_matched: "Sloot niet aan op mijn vraag",
  inaccurate: "Onjuist of onvolledig",
  not_helpful: "Hielp me niet verder",
  other: "Iets anders",
});

// Voorgestelde toelichting per soort signaal. Bewust zonder tekst uit het gesprek: de
// gebruiker vult zelf aan wat hij kwijt wil, en ziet alles voordat er iets weggaat.
export const SUGGESTIONS = Object.freeze({
  correction: { tag: "not_matched", text: "Het antwoord sloot niet aan op mijn vraag: de assistent begreep niet wat ik bedoelde." },
  repeat: { tag: "not_matched", text: "Ik moest mijn vraag opnieuw stellen, omdat het antwoord er niet op aansloot." },
  frustration: { tag: "not_helpful", text: "Dit antwoord hielp me niet verder." },
  uncertain: { tag: "not_helpful", text: "De assistent kon mijn vraag niet beantwoorden." },
});

export const MAX_TEXT = 1024; // grens van LibreChat voor de toelichting

export function normalize(text) {
  return String(text || "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

// Een "nee" aan het begin is alleen een correctie als de assistent niets vroeg en de
// gebruiker niet gewoon beleefd afsluit ("nee, dank je", "nee hoor, dat is alles").
const LEADING_NO = /^(nee|neen|nope|no)\b/;
const POLITE_NO = /^(nee|neen|nope|no)[,.! ]*(hoor[,.! ]*)?(dank|bedankt|thanks|thank you|prima|top|dat is (alles|goed|prima|duidelijk|genoeg)|dat hoeft niet|hoeft niet|laat maar|verder niets|verder geen)/;
// De assistent stelde een vraag als er aan het eind van het antwoord een vraagteken staat,
// ook als er nog een korte zin achter komt ("Wil je dat ik …? Laat het maar weten.").
const ASKED_WINDOW = 200;
const CORRECTION = [
  /\b(dat|dit|het) (bedoel|vroeg) ik (niet|helemaal niet|juist niet)\b/,
  /^(nee,? )?(ik bedoel(de)?|wat ik bedoel(de)?)\b/,
  /\bwat ik eigenlijk (bedoel(de)?|vroeg|wil(de)? weten)\b/,
  /\b(niet|geen antwoord op) (wat ik (bedoel(de)?|vroeg|vraag)|mijn vraag)\b/,
  /\b(je|u|jij) (begrijpt|snapt|begreep|snapte) (me|mij|mijn vraag|het|de vraag) niet\b/,
  /\b(dat|dit|het) klopt (niet|helemaal niet|echt niet)\b/,
  /\b(dat|dit|het antwoord|je antwoord|uw antwoord) is (onjuist|fout|verkeerd|incorrect|niet juist|niet correct|niet waar)\b/,
  /\b(je|u|jij) (hebt|heeft) (het )?(mis|fout)\b/,
  /\b(lees|kijk) (eens )?(mijn|de) vraag (nog eens|nogmaals|opnieuw|goed|beter)\b/,
  /\bdaar vroeg ik (niet|helemaal niet) (om|naar)\b/,
  /\b(that'?s|this is|it'?s) (not what i (meant|asked|mean)|wrong|incorrect)\b/,
  /\byou (misunderstood|don'?t understand)\b/,
];
const FRUSTRATION = [
  /\b(waardeloos|nutteloos|belachelijk|irritant|frustrerend|hopeloos|kansloos|onzin|klopt geen hout|slecht antwoord|wat een onzin)\b/,
  /\b(nog steeds|alweer|weer) (niet|fout|verkeerd|geen antwoord|hetzelfde)\b/,
  /[?!]{3,}/,
  /(^|\s)(serieus\?|kom op\b|pff+\b|zucht\b)/,
  /\b(useless|ridiculous|annoying|still wrong)\b/,
];
const REPEAT_MARKER = /^(nogmaals|nog een keer|nog een keertje|ik herhaal|ik vroeg|mijn vraag was)\b/;
const UNCERTAIN = [
  /\bik weet (het )?niet\b/,
  /\bik (kan|kon) (daar |hierover |er )?(geen|niets|niks) (informatie|antwoord|gegevens|bronnen|over )?.{0,30}(vinden|geven)\b/,
  /\bik heb (hierover |daarover |daar )?geen (informatie|toegang|gegevens)\b/,
  /\b(dat|die vraag|deze vraag) kan ik (helaas )?niet beantwoorden\b/,
  /\bik ben (er )?niet zeker\b/,
  /\bi (don'?t know|could ?n'?t find)\b/,
];

// Kleine woorden tellen niet mee bij het vergelijken van twee vragen.
const STOPWORDS = new Set("de het een en of in op aan van voor met over bij naar uit om te tot als dat die dit deze is zijn was waren wordt worden kan kun kunt mag moet wil wat wie waar hoe welke welk waarom wanneer ik je jij u we wij mij me mijn ons onze er niet nog ook dan wel maar zo".split(" "));
function words(text) {
  return new Set(normalize(text).replace(/[^a-z0-9 ]+/g, " ").split(" ").filter(word => word.length > 1 && !STOPWORDS.has(word)));
}
export function similarity(a, b) {
  const left = words(a), right = words(b);
  if (left.size < 3 || right.size < 3) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

// De tekst van een bericht, ook als LibreChat hem in onderdelen opslaat (agents).
export function messageText(message) {
  if (!message) return "";
  if (typeof message.text === "string" && message.text.trim()) return message.text;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter(part => part && part.type === "text")
    .map(part => (typeof part.text === "string" ? part.text : part.text?.value || ""))
    .join("\n");
}

// Wat de gebruiker na een antwoord schreef: een correctie, frustratie of dezelfde vraag opnieuw.
export function classifyFollowUp(followUp, previousQuestion, answer) {
  const text = normalize(followUp);
  if (!text) return null;
  const assistantAsked = normalize(answer).slice(-ASKED_WINDOW).includes("?");
  if (CORRECTION.some(rule => rule.test(text))) return "correction";
  if (!assistantAsked && LEADING_NO.test(text) && !POLITE_NO.test(text)) return "correction";
  if (REPEAT_MARKER.test(text)) return "repeat";
  if (previousQuestion && similarity(previousQuestion, followUp) >= 0.6) return "repeat";
  if (FRUSTRATION.some(rule => rule.test(text))) return "frustration";
  return null;
}

export function admitsNotKnowing(answer) {
  const text = normalize(answer);
  return Boolean(text) && UNCERTAIN.some(rule => rule.test(text));
}

const usable = message => message && message.messageId && !message.error && !message.unfinished;
const rated = message => Boolean(message?.feedback?.rating);

// Zoekt in een gesprek (oudste eerst, zoals in beeld) het antwoord waarvoor een
// feedbacksuggestie past. Geeft { messageId, kind, tag, text } of null.
export function detectSignal(thread) {
  const messages = (Array.isArray(thread) ? thread : []).filter(usable);
  if (messages.length < 2) return null;
  const last = messages[messages.length - 1];
  // De laatste vraag van de gebruiker, het antwoord daarvoor en de vraag daarvoor.
  const questionIndex = messages.map(m => m.isCreatedByUser === true).lastIndexOf(true);
  if (questionIndex >= 1) {
    const answer = messages[questionIndex - 1];
    if (answer.isCreatedByUser !== true && !rated(answer)) {
      const before = messages.slice(0, questionIndex - 1).reverse().find(m => m.isCreatedByUser === true);
      const kind = classifyFollowUp(messageText(messages[questionIndex]), before ? messageText(before) : "", messageText(answer));
      if (kind) return { messageId: answer.messageId, kind, ...SUGGESTIONS[kind] };
    }
  }
  // Het laatste antwoord zegt zelf dat de assistent het niet weet.
  if (last.isCreatedByUser !== true && !rated(last) && admitsNotKnowing(messageText(last))) {
    return { messageId: last.messageId, kind: "uncertain", ...SUGGESTIONS.uncertain };
  }
  return null;
}

// Wat de browser uit het gepubliceerde bestand accepteert.
export function validSettings(value) {
  if (!value || value.version !== 1 || value.enabled !== true) return { enabled: false, maxPerConversation: 0 };
  const max = Number(value.maxPerConversation);
  return { enabled: true, maxPerConversation: Number.isInteger(max) && max >= 1 && max <= 5 ? max : 1 };
}

// Mag er in dit gesprek nog een suggestie komen? `state` komt uit localStorage.
export function mayShow(state, conversationId, messageId, maxPerConversation) {
  const entry = state?.[conversationId];
  if (!entry) return maxPerConversation >= 1;
  if (entry.dismissed) return false;
  if (Array.isArray(entry.messages) && entry.messages.includes(messageId)) return false;
  return (entry.shown || 0) < maxPerConversation;
}

// Wat LibreChat als waardering opslaat (PUT /api/messages/:gesprek/:bericht/feedback).
export function feedbackBody(tag, text) {
  const key = Object.prototype.hasOwnProperty.call(TAGS, tag) ? tag : "other";
  const comment = String(text || "").trim().slice(0, MAX_TEXT);
  return { feedback: { rating: "thumbsDown", tag: key, ...(comment ? { text: comment } : {}) } };
}
