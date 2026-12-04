"use strict";

/**
 * The references an agent writes in a report or an answer.
 *
 * An agent that takes something from a chunk writes the id of the chunk
 * behind it, with the piece of the chunk it took. The agent says it in its
 * own words and copies the piece of the chunk word for word:
 *
 *   Een opgave die over gemeentegrenzen heen gaat, is een provinciaal belang
 *   [412: "Er is sprake van een provinciaal belang als een opgave gemeentegrenzen overschrijdt."]
 *
 * readReferences finds these references in a text. findQuote finds the
 * quote of a reference in the text of the chunk.
 */

// A reference: [ the id of the chunk : "the quote" ]. The quote may hold
// double quotes itself, so it runs to the first quote mark that is followed
// by the closing bracket. A model sometimes writes curly quote marks.
//
// The quote never runs past the start of a next reference, like [87:. A
// reference that does not end in a quote mark and a bracket would otherwise
// take the text up to the end of the next reference as its quote.
const REFERENCE = /\[(\d+):\s*["“„]((?:(?!\[\d+:)[\s\S])*?)["”]\s*\]/g;

/** The references in `text`, in the order they stand in. Each has the id
 *  of the chunk, the quote, and where the reference starts and ends in
 *  `text`. */
function readReferences(text) {
  return [...String(text || "").matchAll(REFERENCE)].map((match) => ({
    chunkId: match[1],
    quote: match[2],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** `text` with every run of spaces and line breaks as one space, and for
 *  every character of the result its place in `text`. */
function collapseWhitespace(text) {
  let collapsed = "";
  const places = [];

  for (let place = 0; place < text.length; place += 1) {
    const isSpace = /\s/.test(text[place]);
    if (isSpace && collapsed.endsWith(" ")) continue;
    collapsed += isSpace ? " " : text[place];
    places.push(place);
  }
  return { collapsed, places };
}

/**
 * Where `quote` stands in `chunkText`: `{ start, end }`, so that
 * chunkText.slice(start, end) is the quote as the chunk has it. Null when
 * the chunk does not hold the quote.
 *
 * Spaces and line breaks do not count. The text of a PDF has a line break
 * at the end of every line on the page, and a model that copies a sentence
 * writes a space there.
 */
function findQuote(chunkText, quote) {
  const chunk = collapseWhitespace(String(chunkText || ""));
  const wanted = collapseWhitespace(String(quote || "")).collapsed.trim();
  if (!wanted) return null;

  const found = chunk.collapsed.indexOf(wanted);
  if (found === -1) return null;

  return { start: chunk.places[found], end: chunk.places[found + wanted.length - 1] + 1 };
}

module.exports = { readReferences, findQuote };
