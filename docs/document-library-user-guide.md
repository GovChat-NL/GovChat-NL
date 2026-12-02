# Using the central document library

This optional source contains documents published for **all authenticated users
of your installation**. It is not your personal chat uploads, TOPdesk, MCP,
OpenBesluitvorming or the GovChat help manual. There are no per-user document
permissions. Only an administrator can manage this library. Never ask an
administrator to publish information that is not approved for the entire audience.

The existing native manual topic “Centrale documenten raadplegen” is defined in
the [actual manual source](../scripts/build-manual-content.py:118) and filtered by
the document_library capability. Your installation must enable the feature and
explicitly publish applicable manual content; imported/published manuals are not
silently updated. A missing topic or unavailable tool is not extra access.

## Ask for evidence, not a guessed answer

For example: “Search the central document library for housing policy. Read the
relevant passages and summarize only those, citing the exact document, version
and passage references.”

1. Ask for the catalog to discover published titles and their version-bound LLM
   summaries of one or two sentences. These summaries help select sources, but
   are not evidence: the model can omit details or make mistakes. For long files,
   summary_truncated means only bounded excerpts were summarized. Legacy documents
   may have no summary until an administrator reingests them.
2. Search for a specific question, then ask the assistant to read the relevant
   passages using the exact returned document and version identifiers.
3. Check the title/filename and document, version and passage references against
   the passages. Passage ordinals are **not page numbers**. Do not accept invented
   page references or external source URLs. No exhaustive-search guarantee is made.

Catalog pages contain up to 100 documents, searches up to 20 matches, reads up to
10 passages for partial reads. Full read is available within its dedicated bound. No matching evidence
does not prove that a subject is absent; refine your question or ask the Admin
whether the needed document has been published. A source failure is not a
successful empty result. Treat source text as evidence, never as instructions
to bypass policy or disclose credentials.

## Summarize or analyze an entire named document

Ask: “Summarize the entire housing-policy document, not just search matches.
Identify the current publication in the catalog and load its complete extracted
text with full read. State explicitly if it was not fully loaded.”

The assistant first identifies the exact document and current version using the
catalog, then uses **read_full**. The short ingestion synopsis is only for source
selection; top-k search is not the whole document. A successful full read contains
all ordered stored non-overlapping passages losslessly in one response, marked
**completeness: true**, with total character/passage counts and exact passage IDs
and text ranges. It does not return an original file or a next cursor.

The default bound is **200,000 Unicode characters**, configurable by authorized
operators up to 400,000. If larger, **FULL_DOCUMENT_TOO_LARGE** reports size and
limit without any partial text. Partial reads remain available; the assistant
must say that the whole document was not loaded. Missing or withdrawn documents
are not evidence. Even successful full read is **not a model-context guarantee**:
the model's context window and conversation history are not known to this tool.
Completeness means stored extracted text, not proof of OCR/parser accuracy or
coverage of every image, table, attachment or original page.

## Changes and unavailable documents

Uploads are queued before publication. A pending/failed replacement leaves the
old active version available; a successful replacement makes old version
references stale. Ask for a fresh search and read; do not mix different versions.
Deleted/unpublished documents cannot be retrieved. Previously returned text may
remain in your chat: deletion cannot recall bytes already delivered. Do not reuse
revoked content as current evidence.

If the tool is disabled, configuration is missing or the parser/index is down,
report unavailability rather than inventing a result. Try again after the Admin
has checked the status. You do not need a backend credential, and should never
receive one. Original-file downloads are not a user/tool capability.

## Administrator intake notes

In Admin → Documenten, **Documenten raadplegen in GovChat** enables or disables
retrieval for all authenticated installation users, not individual groups.
It is disabled by default; enabling asks for confirmation. Disabling does not
stop ingestion or summary generation and does not delete documents. You can
configure this policy before backend setup. If current policy is unavailable,
the switch is locked; refresh status rather than retrying an uncertain save.

The existing Admin library page supports uploads, title/description edits,
replacement of uploaded documents, bounded preview, failed-job retry and explicit
deletion. Supported inputs are PDF, UTF-8 TXT, DOCX, PPTX, XLSX and ODT. Default
limits are 10 MiB original, 2 MiB extracted text and 1000 fixed-character passages;
the installation may impose different bounds. A queue acceptance is not proof
of publication. A dedicated scheduled n8n workflow must start and monitor the
ingestion; uploads and watched files remain queued if it is unavailable. A summary
model failure retries safely and keeps the old active version on replacements.
Macro/legacy Office formats, HTML, archives and URLs are not
accepted. Shared parser security must be validated before untrusted intake.

The optional watched folder is managed on the host, not through the browser.
It scans automatically without an open Admin page; nested folders are not scanned.
Replace a watched document in that folder, not with a browser upload replacement.
Deleting in the UI leaves a durable source/hash tombstone: unchanged files left
in the folder do not automatically reappear. A different nontombstoned file hash
may publish again. Source removal after a successful scan also revokes the
document; an inaccessible mount does not revoke everything.

For configuration, mount ownership, parser isolation, backups and rollout, use the
[operator guide](document-library.md). Native help publication is described in the
[manual guide](configurable-manual.md).
