# Manual browser tests

See [developer verification](../../docs/manual-development.md) for dependencies, portable commands and scope limitations.

The existing browser fixtures use synthetic API/auth responses and public generic manual content. Marker fixtures are not equivalent to an actual compiled native client. Optional native-client scenarios require an explicitly supplied pinned client build; no application deployment is performed by the fixture runner.

[browser-ux.py](browser-ux.py) tests overlay geometry, stable local navigation, nine plain tool rows, collapse state and missing-adapter draft preservation against an explicitly chosen disposable shell. Manual API data is overridden and native adapter discovery is blocked. TEST_EMAIL and TEST_PASSWORD come only from external environment configuration; do not store account files or record private responses. Loopback is the safe default restriction and chat sends/outbound origins are blocked.

The [native source checker](native-source-check.py) executes actual patched hook/submission/autosave source through isolated mocks. These contract tests are separate from browser fixtures and do not prove a live model response or a production authentication chain.

Existing [fixture evidence](evidence/README.md) must be interpreted according to the generating fixture's scope, not as acceptance of later source changes. Never include real accounts, conversations, cookies, organization contact data or deployment snapshots in browser artifacts.
