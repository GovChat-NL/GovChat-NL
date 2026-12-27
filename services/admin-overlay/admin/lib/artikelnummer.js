"use strict";

// Artikelnummers herkennen zoals mensen ze schrijven. De Awb schrijft 6:7, de Woo 5.1 en een APV 2:10 of
// 2.10; wie "artikel 6.7 Awb" of "artikel 5:1 Woo, eerste lid" vraagt, bedoelt hetzelfde artikel.

// Alles vanaf een lid, onderdeel of sub hoort niet bij het artikelnummer: het hele artikel wordt opgehaald.
const TAIL = /\(|\b(?:lid|leden|onder|onderdeel|sub|aanhef|eerste|tweede|derde|vierde|vijfde|zesde|zevende|achtste|negende|tiende)\b/u;
// Een artikelnummer is kort; wat langer is, is geen artikelnummer en hoeft niet verder bekeken te worden.
const MAX_LENGTH = 80;

function normalArticle(value) {
  let text = String(value).slice(0, MAX_LENGTH).toLocaleLowerCase("nl").replace(/^(?:artikel|art\.?)/, "");
  const tail = text.search(TAIL);
  if (tail >= 0) text = text.slice(0, tail);
  text = text.split(/\s/).join("");
  while (text.endsWith(".") || text.endsWith(",")) text = text.slice(0, -1);
  return text;
}
const loose = (value) => normalArticle(value).replace(/:/g, ".");

// Eerst de schrijfwijze van de regeling zelf. Past die niet, dan telt een punt als een dubbele punt, maar
// alleen als er zo precies één artikel overblijft.
function findArticle(articles, wanted) {
  const exact = articles.find((item) => normalArticle(item.number) === wanted);
  if (exact) return exact;
  const near = articles.filter((item) => loose(item.number) === loose(wanted));
  return near.length === 1 ? near[0] : null;
}

module.exports = { normalArticle, findArticle };
