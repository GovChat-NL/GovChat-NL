# Knowledge-base pagination contract

The knowledge-item collection is not the incident API. Its offset parameter is
`start`, its page bound is `page_size`, and its response is an object with an
`item` array and optional `prev`/`next` continuation links. A `page_start` offset
does not implement this operation's contract.

The source specification is the official
[Knowledge Base explorer](https://developers.topdesk.com/explorer/?page=knowledge-base#/Knowledge%20Items/getKnowledgeItems)
and its [published operation schema](https://developers.topdesk.com/swagger/knowledge-base_after_explorer_migration.json).
The schema retrieved for review has SHA-256
`575797b3f3512fe9128440f7ab8134b73624350a6fbc91497b17acfc3ce2ec46`.
Both published migration schemas agree on these request/response conventions.

The producer derives requests from its configured, trusted origin and scope. It
validates continuation offsets, page-size/scope fields and raw identity progress;
it never follows an arbitrary URL from a source response. Repeated pages,
overlaps, malformed continuation, scope changes and exhausted page bounds fail
closed before inventory records are admitted to writes. The official operation
uses the same list envelope for HTTP 200 and 206; status alone is not proof of
completeness. The validated optional next link determines continuation.
Final-page length alone is not used as an exhaustion signal.

The attachment operation for one knowledge item is different: it returns one
complete JSON array with HTTP 200 and does not declare collection pagination
parameters. The producer makes one bounded list request per parent, retains
parent lineage and rejects errors, unexpected envelopes and oversized lists.
Empty successful attachment arrays are valid evidence for that known parent;
failed enumeration is not an empty success.

These rules prove processing coverage only within the configured source and
permission scope. They do not establish an independent whole-corpus snapshot,
historical insert/update/delete classifications, or transactional consistency
between a remote write and the local evidence journal.

An operator may explicitly request a bounded subset with the boolean
`allow_partial_inventory` input. It is disabled by default and is not enabled by
the nightly wrapper. Only valid, progressing pages at the declared page bound
are admitted; malformed or repeated pages still fail closed. Subset inventory
emits unknown coverage, never complete coverage. This supports limited live
validation without disguising a page-budget stop as a complete source scan.
