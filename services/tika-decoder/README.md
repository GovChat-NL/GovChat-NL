# Generic, pinned Tika JPEG2000 decoder image

This is an opt-in image build, not a deployment change. The
[`Dockerfile`](Dockerfile:1) reuses the existing generic
[`tika-config.json`](../tika/tika-config.json:1) and Dutch OCR asset without editing
either. Only this directory is owned by this change. No deployment configuration,
environment files, main checkout, error inventory, live documents, state, jobs or
private files are inputs to validation. No commits, pushes or live operations occur.

## Pins and classpath

- Public base: Apache Tika 4.3.0 full, release tag 4.3.0-full, OCI index digest
  `sha256:e1355a6497d8250d76e62ec7e71eb9e48f3c6a713b2130a5ca1dd85c61a30aff`
  (confirmed on Docker Hub on 2026-12-16; the image still puts `/tika-extras/*`
  on the classpath). The notes below about the child digest describe the earlier
  3.2.3 validation.
  The Linux/amd64 child digest is
  `sha256:affa793863b1b3e4aa40e47594b6a6f61b8b1a52a873b86ebe6b5fb9c89d2a2b`.
- Added public artifact: [JAI ImageIO JPEG2000 1.4.0 from Maven Central](https://repo.maven.apache.org/maven2/com/github/jai-imageio/jai-imageio-jpeg2000/1.4.0/jai-imageio-jpeg2000-1.4.0.jar),
  489,144 bytes, SHA-256
  `07fb6e3a3040122b846c5e52520033175c3251e2ec8830df82f87cb21f388bb1`.
  Its Maven Central SHA-1 also matched the downloaded bytes. The SHA-256 is
  computed from public artifact bytes and committed here, not an upstream signature
  or independently authenticated publisher attestation. Build fails on mismatch.
  The build downloads it from Google's official Maven Central mirror
  (`maven-central.storage-download.googleapis.com`, EU copy as second choice)
  and falls back to `repo1.maven.org` and `repo.maven.apache.org`, because Maven
  Central itself rate-limits CI runners (429, and sometimes 404). Every host must
  serve the same bytes: the fixed SHA-256 above is checked after download.
- The plugin's declared runtime dependency, JAI ImageIO Core 1.4.0, is already
  inside the pinned Tika server bundle. Its embedded Maven metadata and required
  common classes were inspected. No duplicate Core dependency is installed.
- The plugin goes into the inherited launcher's extension classpath directory,
  `/tika-extras`, as a root-owned, world-readable JAR (0644; directory 0755).
  The upstream launcher uses the Tika server JAR plus `/tika-extras/*` and remains
  unchanged. The default forked Tika worker successfully used the plugin in the
  isolated end-to-end test; no replacement entrypoint or worker flags are needed.
- Downloads happen at build time only, over HTTPS with bounded retries/timeouts.
  No package upgrades, parser patches, runtime downloads or overrideable pin args.
  The final runtime user remains 35002:35002.

## Policy unchanged

The configuration is copied directly from the existing generic Tika context:
automatic PDF OCR, no inline-image extraction, Dutch plus English, 240,000 ms task
timeout, 1,000 ms minimum timeout and task pulse. Its SHA-256 was identical on the
host and inside both validation targets:
`0e63dfbf137da306492f85969de5d3d34e10129b3e50ac125f72b3344301c375`.

This image introduces no worker, OCR, heap, concurrency or timeout overrides.
Existing external bounded deployment settings must remain unchanged when an
authorized rollout adopts the image. The image recipe does not alter those settings.
The test container's 1 GiB memory, two CPUs and 256 PID ceiling are validation-only
resource bounds, not changes to the image or any deployment.

## Build and use

Run these commands from the designated worktree root. The build context is **only
the existing generic Tika asset directory**, never the repository root:

```sh
docker build --target baseline -f services/tika-decoder/Dockerfile \
  -t tika-decoder-baseline:synthetic-20261203 services/tika
docker build --target decoder -f services/tika-decoder/Dockerfile \
  -t tika-decoder:synthetic-20261203 services/tika
```

The final target is the decoder target even without the target option. It starts
the inherited Tika server with the existing configuration by default. This change
does not connect it to any existing service, publish it, or select it in deployment
configuration. The local image ID in the evidence is not a registry distribution
digest. Rebuilding pins all public binary inputs, but byte-identical derived image
IDs are not promised across builders because build/layer timestamps can differ.

## Synthetic validation

[`synthetic_pdf.py`](synthetic_pdf.py:1) uses Pillow/OpenJPEG to create a lossless
JPEG2000 codestream, verifies its pixels round-trip, and embeds it as the sole
image in a valid single-page PDF. There are no PDF fonts or text objects. The
marker is drawn into pixels and is not present as plaintext in the PDF.

On a host with virtual-environment support:

```sh
python3 -m venv services/tika-decoder/.validation/venv
services/tika-decoder/.validation/venv/bin/python -m pip install \
  --index-url https://pypi.org/simple -r services/tika-decoder/requirements-test.txt
services/tika-decoder/.validation/venv/bin/python -m unittest discover \
  -s services/tika-decoder -p 'test_*.py' -v
services/tika-decoder/.validation/venv/bin/python services/tika-decoder/validate_image.py \
  --baseline tika-decoder-baseline:synthetic-20261203 \
  --decoder tika-decoder:synthetic-20261203
```

Pillow must support JPEG2000; otherwise generation fails rather than silently
substituting another encoding. [`requirements-test.txt`](requirements-test.txt:1)
pins Pillow 12.0.0. On the validation host, virtual-environment support was absent,
so the public CPython 3.14 Linux/amd64 wheel was extracted into the ignored scratch
directory and verified against the PyPI SHA-256 recorded in
[`validation-evidence.json`](validation-evidence.json:1). No system packages were
installed. The legacy Docker builder was used because Buildx was unavailable.

[`test_decoder.py`](test_decoder.py:1) tests pins/policy inheritance, fixture
structure, and rejection of empty, unrelated or failed-status extractions.
[`validate_image.py`](validate_image.py:1) creates only its own disposable containers,
with network disabled, no mounts and no published ports. It checks the runtime
user, artifact hash, identical policy and launcher, sends synthetic bytes via
standard input to an in-container loopback HTTP client, and removes both containers
in cleanup. It sends no OCR/timeout override headers. The test requires HTTP 200
**and** the expected OCR marker, plus a baseline decoder diagnostic without the
marker; whitespace-only HTTP 200 is explicitly not success.

## Observed evidence and limits

The [compact evidence](validation-evidence.json:1) records the 2026-12-03
Linux/amd64 run:

- Both targets built; Dutch data and JPEG2000 SHA-256 checks passed.
- Three local unit tests passed.
- Synthetic PDF: 150,910 bytes, SHA-256
  `512d8fd11a0ca6b95ebcb068f0abc0ea9eb308f7618a6c77b514bfa39532e652`.
- Baseline: HTTP 200 but whitespace-only output; PDFBox reported that it could
  not read the JPEG2000 image because JAI ImageIO Tools were not installed.
- Decoder: HTTP 200, extracted “SYNTHETIC IMAGE ONLY” and
  “DECODER VALIDATION 314159”; no missing-JPEG2000 diagnostic.
- Both logs had local hostname-resolution warnings under network-disabled
  isolation. Tika still started and served loopback requests. These were not
  papered over by changing the image or production configuration.

This proves synthetic JPX rendering and subsequent OCR in the default forked
Tika worker on Linux/amd64. It does not prove extraction for every JPEG2000 variant,
encrypted/malformed/large PDF, real document, other CPU architecture, concurrency
or production resource envelope. No live documents were read or retried. Error
inventory review/regeneration is explicitly left to the parent. License/security
approval and any deployment adoption remain separate reviews.

## Third-party licensing

The unmodified plugin retains its embedded license at the JAR's metadata license
entry. The [upstream project](https://github.com/jai-imageio/jai-imageio-jpeg2000)
and [published POM](https://repo.maven.apache.org/maven2/com/github/jai-imageio/jai-imageio-jpeg2000/1.4.0/jai-imageio-jpeg2000-1.4.0.pom)
identify JJ2000 and BSD 3-clause with a nuclear-use disclaimer; the JJ2000 terms
also discuss patent rights. Do not describe this decoder as Apache-2.0-licensed
merely because the base image is Apache Tika. Preserve the embedded notices and
obtain the appropriate license/security review before distribution or adoption.
Existing Dutch OCR licensing remains in the generic Tika asset directory.
