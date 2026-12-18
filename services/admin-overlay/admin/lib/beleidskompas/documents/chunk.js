"use strict";

/**
 * Cuts the text of a document into chunks: the pieces that are searched
 * and that an agent gets to read.
 *
 * chunkBlocks takes the blocks of extract.js and returns chunks:
 * `{ number, section, heading, text, location, page }`. A section is a
 * heading with the text below it, up to the next heading; text before the
 * first heading is a section without a heading. Sections are numbered from
 * 1, and `section` is the number of the section the chunk is part of, so
 * an agent can ask for the text around a chunk.
 *
 * Within a section every block of text is a chunk of its own, about a
 * paragraph. A block that is too long is cut, and a piece that is too short
 * is joined with the next piece of its section, or with the one before when
 * it ends the section. A chunk never holds text of two sections. `location`
 * and `page` say where the chunk starts.
 */

// About a paragraph. Text packed together into bigger chunks hides a short
// passage: its embedding is then about more than one thing. A block of a
// PDF is often a whole page of merged lines, so there a chunk is a few
// sentences up to this length.
const MAX_CHUNK_LENGTH = 600;

// A shorter piece says too little on its own, such as one line of a list.
const MIN_CHUNK_LENGTH = 150;

// Where a piece of text may be cut, the best place first: the end of a
// sentence, the end of a line (a list or a table has no sentences), a space.
const CUT_AFTER = [/[.!?]\s/g, /\n/g, /\s/g];

/** The place to cut `text` so the first part is at most `maxLength` long. */
function cutPlace(text, maxLength) {
  const start = text.slice(0, maxLength);
  for (const boundary of CUT_AFTER) {
    const ends = [...start.matchAll(boundary)].map((match) => match.index + match[0].length);
    if (ends.length) return ends[ends.length - 1];
  }
  return maxLength;
}

/** `text` in parts of at most `maxLength`. */
function splitText(text, maxLength) {
  const parts = [];
  let rest = text;
  while (rest.length > maxLength) {
    const place = cutPlace(rest, maxLength);
    parts.push(rest.slice(0, place).trimEnd());
    rest = rest.slice(place).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

function chunkBlocks(blocks, maxLength = MAX_CHUNK_LENGTH, minLength = MIN_CHUNK_LENGTH) {
  const chunks = [];
  let heading = "";
  let section = 0;
  let sectionStarts = true;
  let chunk = null;

  const endChunk = () => {
    if (!chunk) return;
    // A piece that is still too short ends its section: it joins the chunk
    // before it, when that chunk is of the same section.
    const previous = chunks[chunks.length - 1];
    if (chunk.text.length < minLength && previous?.section === chunk.section) previous.text += "\n" + chunk.text;
    else chunks.push({ number: chunks.length + 1, ...chunk });
    chunk = null;
  };

  for (const block of blocks) {
    if (block.heading) {
      endChunk();
      heading = block.text;
      sectionStarts = true;
      continue;
    }
    for (const part of splitText(block.text, maxLength)) {
      // A chunk that is still open is too short, so the part joins it.
      if (chunk) {
        chunk.text += "\n" + part;
      } else {
        // A heading without text below it gets no number.
        if (sectionStarts) section += 1;
        sectionStarts = false;
        chunk = { section, heading, text: part, location: block.location, page: block.page };
      }
      if (chunk.text.length >= minLength) endChunk();
    }
  }
  endChunk();

  return chunks;
}

module.exports = { MAX_CHUNK_LENGTH, chunkBlocks };
