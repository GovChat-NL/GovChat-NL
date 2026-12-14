# LibreChat v0.8.9 projects: deployment and production gate

## Scope

This is an opt-in deployment feature, not a LibreChat fork or an automatic production rollout.
It enables native project instructions and file search with real embeddings. The existing
orchestrator, SSO, custom endpoints, MIME delivery overrides and Tika text-only uploads must
remain unchanged. Do not rebuild or downgrade an already validated v0.8.9 native image merely
to enable projects. Production changes require a separate approved rollout.

Relevant files:

- [Opt-in Compose stack](../docker-compose.projects-rag.yml)
- [Private router configuration](../services/projects-rag-router/nginx.conf)
- [Tika fallback guard](../scripts/librechat-tika-upload-preload.js)
- [Project configuration renderer](../scripts/render-projects-config.py)
- [Secret variable template](../.env.projects.example)
- [Real RAG service acceptance probe](../scripts/validate-project-rag.cjs)
- [Configuration tests](../tests/test_projects_config.py)
- [Stack contract tests](../tests/test_projects_rag_contract.py)

## Architecture and isolation boundary

LibreChat's native RAG URL points to the private router, not directly to the text extractor.
The exact text-extraction route goes to the existing Tika adapter. All other routes, including
health, embedding, query, context and vector deletion, go to native LibreChat RAG.
The router forwards authentication unchanged and never emits request access logs.
It resolves upstream addresses dynamically after container recreation.

The RAG API and router have no published ports. PostgreSQL is on a dedicated internal network
and a separate named volume. Do not reuse the orchestrator's Qdrant collections: they are not
the native LibreChat RAG store. Do not enable the old base RAG profile at the same time.

Native RAG filters by token owner and explicit file identifiers **before ranking**. LibreChat
must authorize project membership and resolve the project's file allowlist server-side. This
supports separate knowledge banks even for two projects belonging to the same user. A user may
deliberately attach the same owned file to more than one project; this is not a separate copy
or a confidentiality boundary between that user's own files. Project scope must not be replaced
by a global collection query. The internal API accepts caller-asserted entity namespaces and is
therefore NOT safe to publish to untrusted clients. Signed short-lived service tokens are not
LibreChat browser login tokens; never create an application authentication bypass for tests.

Native project instructions are unconditional in the project workspace. The rename dialog only
edits name/description. Open the workspace and use its instructions section, save, reload and
start a conversation **inside that project**. Project resources require both startup RAG
availability and the user's file-search permission. Project files are resolved from native
project membership, not from the text-only message attachment path.

## Requirements

1. A validated LibreChat v0.8.9 native image, including its existing upload and orchestrator
   overlays. The selective guard fails closed if the installed upload source changes; rerun
   its installed-source tests when upgrading.
2. Docker Compose with include support; merge the project overlay after all existing overlays,
   especially the Tika overlay. Mount paths must resolve in the actual deployment directory.
3. The same JWT signing secret as LibreChat, provided through the deployment secret store.
   No keys, rendered environment/config dumps, user documents or session data in Git or PRs.
4. A working embedding deployment and key. The native API uses **RAG_OPENAI_BASEURL**, not the
   base stack's older OPENAI_API_BASE variable. The gateway URL must include its v1 prefix.
   The example uses an OpenAI-compatible gateway; Azure can sit behind the existing LiteLLM
   route. Validate network reachability and the credential's embedding permission.
5. A dedicated generated PostgreSQL password; no default/example password. Persist the named
   projects vector volume and the existing upload storage. Include both, and MongoDB, in backup
   and retention plans. Stored vectors and metadata are sensitive data.
6. Choose a stable embedding model/deployment. Record dimension, region, data processing terms,
   quota, retention policy and model version. A model/dimension change requires a new collection
   and controlled reindexing, not silently reusing old vectors. Do not change existing LiteLLM
   routes or master keys during this feature rollout.
7. Capacity budget: new limits total approximately 2.1 GiB memory, 1.75 CPUs, plus vector storage.
   One embedding consumer, batch size 16 and queue size 1 limit ingestion pressure. These are
   ceilings, not reservations. Monitor memory, disk, upload latency and provider rate limits.
8. Keep minimal UI disabled: it intentionally disables file search. Explicit project config
   supports only the three native limits; do not invent project-files enable flags, an interface
   projects flag, or a PROJECTS role permission in this build.
9. Restrict operational logs. Native RAG error logging can contain queries or filenames; treat
   its logs as private, apply retention and never paste full exceptions into public issues.

Reviewed dev image digests (re-review rather than assuming latest has identical code):

- Native RAG: registry.librechat.ai/danny-avila/librechat-rag-api-dev-lite@sha256:31944d50e1e4dc5ad8ff38efcfadc022bac8e3dbd108c802db646a534f5236e9
- Vector DB: pgvector/pgvector@sha256:a132765ec351c65111b5b675928a3a0515a466a40f97277329db8b8209ad8bc9
- Router: nginx@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236

The RAG image's scope, middleware and document-route hashes matched reviewed upstream commit
97633ad3c837c8ee1a2b3cd3e2281ea09d78b5c4. This is runtime identity evidence, not a full supply-chain audit.

## Staged rollout

1. Record branch, commit, actual web image ID, active config mount source, effective service
   identities and all runtime overlays. Inspect effective Compose only in memory and emit
   whitelisted fields. Back up the wrapper, actual mounted YAML, guard, role file-search/citation
   fields, MongoDB, uploads and any existing vector data to a restricted directory. Verify backup
   completion and test restore in an isolated environment. Do not clear role documents.
2. Populate the deployment secret store using the template. Add the project overlay last.
   Confirm the effective Compose preserves **every unrelated service** and the current web image.
   Do not use a blanket down/up, remove orphans, or rebuild all images.
3. Start only the new vector DB, native RAG API and router, with existing Tika left running.
   Wait for their healthchecks. Health alone does not prove embeddings or retrieval.
4. Run the real RAG service probe from inside the existing LibreChat container, using its supported
   short-lived service-token helper. It creates three tiny synthetic documents, tests real
   embedding/retrieval, same-owner file isolation, foreign-owner isolation and deletion rejection,
   then deletes the vectors and confirms their absence. It creates no MongoDB project/user/file
   records and is explicitly NOT a browser end-to-end test. Run only one probe at a time.
5. Render the **actual final configuration source** with the project renderer, after existing
   document-processing/custom-model generators. It enables native file search and citations and
   preserves existing limits, endpoints, MIME routing and other UI settings. Never overwrite a
   secret-bearing config with a sample YAML. Keep regenerated output restricted and validate it
   against the running build's actual config schema without printing values. Wire this final
   renderer into future regeneration; editing an inactive repository YAML is insufficient.
6. Replace the mounted final file and recreate **only LibreChat**, without dependencies or image
   rebuild. Explicit file-search/citation config causes native startup role synchronization;
   verify the intended USER and ADMIN fields become true and other permissions do not change.
   Reconnect the existing proxy if it retained a stale upstream IP. Do not change SSO settings.
   Reload the browser (or sign in again) to refresh cached startup/permission data.
7. Verify app/proxy responses, SSO redirect and orchestrator model presence. Exercise real PDF and
   Office Tika uploads through the native handler, including failure guards and multi-turn context.
8. With an authorized ordinary-user SSO session, create two disposable projects. Save different
   instructions, reload, upload distinct marked documents, start chats in each project and prove
   guidance use plus retrieval. Ask for the other project's marker and test a second user's access.
   Inspect the provider/tool trace in restricted storage to distinguish actual retrieval from
   hallucination or full-text injection. Never label an unauthenticated config response or a
   mocked handler test as browser acceptance.
9. Delete disposable chats, files and projects through supported endpoints/UI. Verify Mongo records,
   upload objects and vectors are gone. Document any remaining synthetic IDs privately and clean
   them before declaring acceptance. Existing user projects/documents must not be altered.

## Migration and operational caveats

No bulk rewrite of existing projects is required. Existing instructions remain unchanged;
empty projects stay empty. Reupload/attach documents using native project resources to index them;
enabling file search does not magically embed legacy text-only attachments or existing Qdrant data.
Audit existing agent capability overrides separately; an omitted list has native defaults.

The router's health reflects native RAG. Native text extraction checks health before extraction,
so an RAG outage can make Tika-routed plain uploads fail closed too. This is intentional fail-closed
behaviour, not proof that Tika itself is unavailable. Do not disable the guard to mask an outage.
The rollback below restores the text-only upload origin without sacrificing existing uploads.

The route size ceiling is 20 MiB, while existing endpoint file limits may be smaller. Keep native
project limits, extractor input limits and proxy limits consistent. Tika handles ordinary chat
text extraction; native RAG uses its own loaders for embedding project documents. Validate each
required format (including scanned/OCR documents) before promising project support for it.

## Rollback

1. Stop new uploads and record any user writes since rollout. Retain all vectors/uploads.
2. Restore the backed-up actual YAML and Compose wrapper/guard mounts. Verify the original
   text-only Tika RAG origin, runtime overlays and exact validated web image are restored.
3. Recreate only LibreChat, then reload the proxy if needed. Confirm SSO, orchestrator and Tika.
4. Restore only the backed-up file-search/citation role fields if reversing permission changes;
   native permission persistence means removing YAML keys alone will not turn them off.
   Do not restore the entire Mongo archive over new user writes merely to reverse two fields.
5. Stop only the three project RAG services. Keep the named vector volume, uploads and Mongo
   data; never use volume-removing teardown. Full data restore is a separately approved operation
   using a consistent Mongo/upload/vector snapshot and an isolated restore test.

Production sign-off remains conditional on completed authenticated browser acceptance, format
coverage, backup-restore rehearsal and operator approval. A working service probe is necessary
but not sufficient evidence for those gates.

## Repeatable checks

Run the renderer after the existing configuration-generation chain; its two positional arguments
are the deployment's existing final YAML and a restricted candidate output. Validate the candidate
against the actual installed config schema before replacing the mounted file. The renderer never
prints configuration values. The four new Python checks are discovered by the ordinary regression
runner, which now includes the project stack files in its secret-free snapshot.

Install the pinned host test dependencies from scripts/requirements-regression.txt before invoking
the runner (including offline mode). The public CI workflow installs these into its Python 3.12
environment; PyYAML is required by the renderer and Compose/config contract tests. A preconfigured
developer host is not evidence that a clean CI environment has those dependencies.

The installed-source native checks cover the upload guard, extraction fallback, project context,
instruction save/reload and revision/length validation. Their storage dependencies are fixtures;
all three project/upload test files run in the pinned public LibreChat v0.8.9 image in the full CI suite,
with networking disabled and a read-only public source snapshot (not in offline mode).
The existing v0.8.8 baseline suite and deployment pins are unchanged. Logging/Redis are disabled
only for the disposable project fixture process. They do not impersonate an authenticated browser
and cannot certify browser acceptance. For the
live upload-handler variant, use the existing synthetic fixture manifest and set its fixture-dir
option. Disable Redis only in the disposable test process and use the test runner's force-exit
option so imported caches do not keep the harness alive. Never disable Redis in the web service.

The RAG acceptance probe can additionally take a synthetic fixture directory through
PROJECTS_RAG_FIXTURES_DIR. It verifies the manifest's synthetic-only marker, embeds digital PDF
and DOCX alongside three tiny text documents, retrieves them and deletes all five vector records.
Copy fixtures only into a disposable container temp directory and remove that directory afterward.
Scanned-document OCR for native RAG is not certified by this PDF/DOCX test; the separate Tika
message-upload test does cover scans and damaged PDF text layers.

## n8n endpoint acceptance boundary

Native project helper/handler tests and successful vector retrieval do not establish that a custom
n8n endpoint receives project instructions or project file context. Verify the actual selected
endpoint's outgoing request and n8n input with synthetic markers using an authorized user session.
Distinguish saved project instructions, attached resources, retrieved excerpts, and provider-visible
messages. Until that trace is verified, project guidance/files reaching n8n remain unverified;
do not describe the deployment as accepted end to end or bypass SSO to obtain that evidence.
