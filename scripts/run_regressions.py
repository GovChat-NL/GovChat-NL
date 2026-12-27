#!/usr/bin/env python3
"""Run public regressions in a secret-free snapshot, never deployment Compose up."""

import argparse
import atexit
import base64
import concurrent.futures
import functools
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

if __package__:
    from .librechat_release import ROOT, ReleaseError, read_pins, service_block
else:
    from librechat_release import ROOT, ReleaseError, read_pins, service_block

# Only public, tracked source is copied. No ignored/untracked integration assets.
DIRECTORIES = {"agents", "branding", "custom-branding", "overlay", "scripts", "tests", "migraties",
               "services", "nginx", "litellm", "n8n", "bridge", "cron", "n8n-openai-bridge",
               # De Helm-chart; tests/test_helm_chart.py rendert hem.
               "charts"}
FILES = {"docker-compose.ingest-history.yml", ".env.example", "env-regels.json", ".gitignore", ".gitattributes", "librechat.yaml", "docker-compose.yml",
         "docker-compose.override.yml", "docker-compose.sso-only.yml", "docker-compose.management.yml",
         "docker-compose.admin-panel-build.yml", "docker-compose.manual-native-build.yml",
         "docs/manual-error-inventory.json", "docs/manual-content.json", "docker-compose.topdesk-company-graph.yml",
          "docker-compose.mcp-registry-file.yml", "README.md", "docs/versimpelaar.md", "docs/versimpelaar-api.md", "docs/vertaler.md",
         "docs/officiele-bekendmakingen.md"}
FILES.update({"docker-compose.document-library.yml", "docker-compose.document-library-watch.yml",
              ".env.document-library.example", "docs/document-library.md",
              "docs/document-library-user-guide.md", "docs/document-library-workflow-integration.md",
              "services/document-library/README.md", "UPGRADE.md", "docs/configurable-manual.md",
              "docs/deployment-configuration.md", "docs/document-library-validation.md",
              "docs/kennisbank-bronnen-in-chat.md", "docs/overheidscrawler-bronnen.md"})
FILES.add(".env.settings-visibility.example")
FILES.update({"VERSION", "CHANGELOG.md"})
FILES.add("docker-compose.librechat-v0.8.9.yml")
FILES.add("docker-compose.librechat-v0.9.0-rc1.yml")
FILES.update({"docker-compose.projects-rag.yml", ".env.projects.example",
              "docs/projects-rag-production-runbook.md"})
FILES.add(".github/workflows/librechat-regression.yml")
# De kern zonder orkestrator (docs/kern-en-profielen.md), gelezen door tests/test_kern_en_profielen.py.
FILES.add("librechat.kern.yaml")
# De demo zonder sleutels (docs/demo.md), gelezen door tests/demo.test.js en tests/test_demo.py.
DIRECTORIES.add("demo")
FILES.update({"Makefile", "docs/demo.md"})
FILES.update({".github/workflows/build.yml", ".github/workflows/images.yml", "docker-compose.tika-upload.yml"})
# Read by tests/test_build_workflow.py (signing, attestations, rescan, release check).
FILES.update({".github/workflows/images-scannen.yml", ".github/workflows/release.yml"})
# Permit this change set before the maintainer's first commit, not arbitrary untracked files.
NEW_FILES = {"scripts/librechat_release.py", "scripts/librechat-release-pin.js", "scripts/run_regressions.py",
             "tests/test_librechat_release.py", "tests/test_regression_runner.py", "tests/librechat-release-pin.test.js",
             "scripts/orchestrator-image-workflow.js", "tests/image-tool-identity.test.js",
             "tests/orchestrator/n8n-image-integration.test.js",
             "scripts/image-edit-workflow.js", "scripts/orchestrator-image-edit-workflow.js",
             "scripts/enable-image-to-image.js", "tests/image-edit-workflow.test.js",
             "tests/orchestrator/run-image-edit-smoke.js",
             "scripts/manual_catalog_content.py", "tests/test_manual_content_security.py",
             "tests/manual/content-security-review.test.js", "tests/manual/agent-review.test.js",
             "tests/manual/admin-session.test.js", "tests/manual/search-ranking.test.js",
             "services/admin-overlay/admin/lib/admin-session.js"}
NEW_FILES.update({"scripts/manual-request-authority.js", "scripts/librechat-manual-context-preload.js",
                   "scripts/bridge-manual-context-preload.js", "services/admin-overlay/admin/lib/manual-features.js",
                   "tests/manual/request-authority.test.js", "tests/manual/native-context.test.js",
                   "tests/manual/invocation-authority.test.js",
                    "tests/n8n-bridge-manual-context.test.js", "tests/orchestrator/n8n-manual-integration.test.js"})
NEW_FILES.add("tests/document_library/test_full_read.py")
NEW_FILES.update({"docker-compose.projects-rag.yml", ".env.projects.example",
                  "docs/projects-rag-production-runbook.md", "scripts/render-projects-config.py",
                  "scripts/requirements-regression.txt",
                  "scripts/validate-project-rag.cjs", "services/projects-rag-router/nginx.conf",
                  "tests/test_projects_config.py", "tests/test_projects_rag_contract.py",
                  "tests/document-processing/project-context.test.cjs"})
NEW_FILES.update({"scripts/apply-settings-visibility.js", "scripts/settings-visibility.js",
                  "scripts/settings-catalog.json", "scripts/build-settings-catalog.cjs",
                  "tests/settings-visibility.test.js", "tests/settings-visibility-runtime.test.js",
                  ".env.settings-visibility.example"})
# Opt-in LibreChat v0.8.9 route: its own native contracts and settings catalog.
NEW_FILES.update({"scripts/settings-catalog.v0.8.9.json", "scripts/settings-release.v0.8.9.json",
                  "scripts/build-settings-catalog.v0.8.9.cjs", "tests/settings-catalog-generator.test.js",
                  "tests/native-policy-fixture.cjs", "overlay/native/ChatForm.manual-composer.v0.8.9.patch",
                  "tests/manual/v0.8.9/native-submit-harness.cjs", "tests/manual/v0.8.9/native-autosave-harness.cjs"})
# Opt-in LibreChat v0.9.0-rc1 route: its own native contracts and settings catalog.
NEW_FILES.update({"overlay/native/ChatForm.manual-composer.v0.9.0-rc1.patch",
                  "tests/manual/v0.9.0-rc1/native-submit-harness.cjs",
                  "scripts/settings-catalog.v0.9.0-rc1.json", "scripts/settings-release.v0.9.0-rc1.json",
                  "scripts/build-settings-catalog.v0.9.0-rc1.cjs",
                  "tests/settings-visibility-v0.9.0-rc1.test.js"})
FILES.update({"docs/settings-visibility-catalog.md", "docs/settings-visibility-catalog-v0.8.9.md",
              "docs/settings-visibility-catalog-v0.9.0-rc1.md"})
# tests/orchestrator/utility-tool-chaining.test.js checks that the setting is documented.
FILES.update({"docs/orchestrator-tools-combineren.md", "docs/orchestrator-utility-tools.md"})
FILES.update({"docs/anonimiseren.md", "docker-compose.anonimiseren.yml"})
# tests/alt-teksten/settings.test.js checks that every variable is documented.
FILES.update({"docs/alt-teksten.md", "services/admin-overlay/README.md", "env-regels.json", ".env.example", "docker-compose.yml"})
# The transfer tests check the server runbook that the utility ships in a bundle.
FILES.add("docs/openbesluitvorming-transfer.md")
# Checked by tests/overlay/app-registration.test.cjs.
FILES.update({"CONTRIBUTING.md", "docs/apps/aansluiten.md", "docs/transcriptie.md"})
# Checked by tests/test_check_instellingen.py: the overview of the admin screens, the
# documents it names, and the generated v0.8.9 visibility catalog.
FILES.add("docs/beheerpaneel-instellingen.json")
FILES.update(document for screen in json.loads((ROOT / "docs/beheerpaneel-instellingen.json").read_text(encoding="utf-8"))["schermen"]
             for document in screen["documenten"])
# Checked by tests/test_uitrolrepository_voorbeeld.py.
FILES.update({"docs/voorbeelden/uitrolrepository/" + name for name in (
    "README.md", "govchat-versie", "instellingen.env", "docker-compose.local.yml", "toepassen.py",
    ".github/CODEOWNERS", ".github/pull_request_template.md", "toetsen/README.md")})
# Checked by tests/test_governance.py: the governance documents, the files they link
# to and the paths that MAINTAINERS.md assigns to maintainers.
FILES.update({"GOVERNANCE.md", "MAINTAINERS.md", "AGENTS.md", "CODE_OF_CONDUCT.md", "SECURITY.md", "LICENSE",
              "REUSE.toml", "docs/releases.md", "docs/OVERRIDES.md", "docs/TRANSLATIONS.md",
              ".github/CODEOWNERS", ".github/ISSUE_TEMPLATE/4-rfc.yml"})
DIRECTORIES.add("security")
# Manifests van de functionaliteiten (docs/functionaliteiten.md).
DIRECTORIES.add("functionaliteiten")
# De toets in elke functionaliteit telt de vragen in docs/toetsvragen.md.
FILES.add("docs/toetsvragen.md")
# Checked by tests/test_compliance_docs.py: the compliance pack, the overview that lists it
# and every file the pack links to, so its links stay checkable without opening all of docs/.
COMPLIANCE_DIR = ROOT / "docs" / "compliance"
FILES.add("docs/README.md")
for _doc in sorted(COMPLIANCE_DIR.glob("*.md")):
    FILES.add(_doc.relative_to(ROOT).as_posix())
    for _target in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", _doc.read_text(encoding="utf-8")):
        _resolved = (_doc.parent / _target).resolve()
        if not re.match(r"[a-z]+:", _target) and _resolved.is_relative_to(ROOT.resolve()):
            FILES.add(_resolved.relative_to(ROOT.resolve()).as_posix())
SOURCE_TEST_PATTERNS = ["tests/*.test.js", "tests/branding/*.test.js", "tests/agents/*.test.js",
                        "agents/beleidskompas/*.test.js",
                        "overlay/src/apps/beleidskompas/tests/*.test.js", "tests/overlay/*.test.js",
                        "tests/overlay/*.test.cjs",
                        "overlay/src/apps/transcriptie/tests/*.test.js"]
# These contracts need the actual external bridge client, not LibreChat's /app.
BRIDGE_TEST_PATTERNS = ["tests/n8n-bridge-tool-events.test.js", "tests/n8n-bridge-manual-context.test.js",
                        "tests/project-context.test.js"]
# Native SDK/source contracts require LibreChat's dependencies, not the admin image.
MANUAL_NATIVE_TEST_PATTERNS = ["tests/manual/native-patch.test.js", "tests/manual/entrypoints-native.test.js",
                               "tests/manual/invocation-authority.test.js"]
PROJECT_NATIVE_TEST_PATTERNS = ["tests/document-processing/project-context.test.cjs",
                                "tests/document-processing/tika-upload-guard.test.cjs",
                                "tests/document-processing/upload-handler.test.cjs"]
# Opt-in projects require v0.8.9; retain the existing v0.8.8 public baseline suite.
PROJECT_NATIVE_IMAGE = "registry.librechat.ai/librechat-ai/librechat:v0.8.9"
# Release-aware contracts that run a second time for the opt-in v0.8.9 build route.
V089_NATIVE_TEST_PATTERNS = ["tests/manual/native-patch.test.js", "tests/manual/entrypoints-native.test.js",
                             "tests/native-chat-footer.test.js", "tests/branding/link-preview-image.test.js",
                             "tests/settings-visibility.test.js", "tests/settings-visibility-runtime.test.js",
                             "tests/settings-catalog-generator.test.js"]
V089_ENV = ["MANUAL_NATIVE_RELEASE=v0.8.9", "GOVCHAT_SETTINGS_CATALOG=/repo/scripts/settings-catalog.v0.8.9.json"]
# Opt-in v0.9.0-rc1 route: the same release-aware contracts in its own image, with the
# settings catalog reviewed for this release.
V090RC1_NATIVE_IMAGE = "registry.librechat.ai/librechat-ai/librechat:v0.9.0-rc1"
V090RC1_NATIVE_TEST_PATTERNS = ["tests/manual/native-patch.test.js", "tests/manual/entrypoints-native.test.js",
                                "tests/native-chat-footer.test.js", "tests/branding/link-preview-image.test.js",
                                "tests/librechat-tool-event-overlay.test.js",
                                "tests/settings-visibility-v0.9.0-rc1.test.js",
                                "tests/settings-catalog-generator.test.js"]
V090RC1_ENV = ["MANUAL_NATIVE_RELEASE=v0.9.0-rc1",
               "GOVCHAT_SETTINGS_CATALOG=/repo/scripts/settings-catalog.v0.9.0-rc1.json"]
LIBRARY_ADMIN_TEST_PATTERNS = ["tests/document-library-*.test.cjs",
                               "tests/orchestrator/document-library-*.test.cjs"]
# Stdlib-only synthetic suites for the OpenBesluitvorming ingest and the TOPdesk
# controller. They run on the host in both modes; unittest discovery does not
# recurse into the non-package tests/agents directory, so each file is named.
AGENT_PYTHON_TESTS = ["test_ingest_history.py", "test_openbesluitvorming_ingest.py",
                      "test_openbesluitvorming_inventory_progress.py", "test_openbesluitvorming_nightly.py",
                      "test_openbesluitvorming_observation.py", "test_openbesluitvorming_preview_links.py",
                      "test_openbesluitvorming_qdrant_auth.py", "test_openbesluitvorming_refresh.py",
                      "test_openbesluitvorming_statistics.py", "test_openbesluitvorming_statistics_live.py",
                      "test_openbesluitvorming_transfer.py", "test_openbesluitvorming_verify_counts.py", "test_topdesk_controller.py"]
# Every test file must either run in this suite or be listed here with the reason.
# tests/test_regression_runner.py fails on a test file that is in neither, so a
# new test directory cannot silently stay outside CI. Do not park a failing test
# here to get green: an entry is a visible, reviewed statement that CI does not
# cover that file yet.
NOT_IN_SUITE = {
    # Run by another workflow.
    "tests/mcp-registry-runner.test.cjs": "draait in mcp-registry-regression.yml (runner-image)",
    "tests/mcp-company-expression.test.cjs": "draait in mcp-registry-regression.yml (n8n-image)",
    "tests/orchestrator/llm-eval/llm-eval.test.js": "draait in kwaliteit.yml",
    "tests/anonimiseren/test_detection_service.py":
        "draait in kwaliteit.yml (job anonimiseren); vereist de Python-pakketten van services/anonimiseren",
    "tests/anonimiseren/test_detection_corpus.py":
        "draait in kwaliteit.yml (job anonimiseren); vereist de Python-pakketten van services/anonimiseren",
    "tests/anonimiseren/test_final_check.py":
        "draait in kwaliteit.yml (job anonimiseren); vereist de Python-pakketten van services/anonimiseren",
    "tests/e2e/e2e-unit.test.js": "draait in e2e.yml",
    "tests/e2e/gebruikersronde-browser.test.js": "draait in e2e.yml (keten met nepmodel), heeft Playwright met Chromium nodig",
    # Need a harness with mounts, services or images that this suite does not provide yet.
    "tests/document-processing/test_adapter.py": "draait in kwaliteit.yml (job documentextractor)",
    "tests/document-processing/test_macro_excel.py": "draait in kwaliteit.yml (job documentextractor)",
    "tests/document-processing/test_deployment.py": "draait in kwaliteit.yml (job documentextractor)",
    "tests/document-processing/test_cloud_ocr.py": "draait in kwaliteit.yml (job documentextractor)",
    "tests/document-processing/test_figures.py": "draait in kwaliteit.yml (job documentextractor)",
    "tests/document-processing/client-extraction.test.cjs": "vereist de Tika-uploadstack (tests/document-processing/compose.yml)",
    "tests/document-processing/fallback-quality.test.cjs": "vereist gemounte before/candidate-configuratie in de LibreChat-image",
    "tests/document-processing/live-config.test.cjs": "vereist gemounte before/candidate-configuratie in de LibreChat-image",
    "services/tika-decoder/test_decoder.py": "vereist de afhankelijkheden van de tika-decoder-image (Pillow)",
    "tests/librechat-entra.test.cjs": "vereist de repository op /workspace in de LibreChat-image",
    "tests/topdesk-bridge-runtime.test.cjs": "start de bridge als proces; vereist de bridge-image met security/",
    "tests/topdesk-company-graph.test.cjs": "vereist de bridge-image met security/ in de snapshot",
}
BRIDGE_REVISION = "8aef82cf1cad904408b0b5fb86b51b401ba65d6d"
BRIDGE_CONTEXT = "https://github.com/GovChat-NL/n8n-openai-bridge.git#" + BRIDGE_REVISION
# Use only public source and locked dependencies; never copy a local bridge
# checkout, configuration, tokens or the deployment image into the regression.
BRIDGE_DOCKERFILE = """FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src/ ./src/
USER node
"""


def clean_env():
    # Do not inherit integration URLs/tokens, NODE_OPTIONS, Compose or test overrides.
    return {"PATH": os.environ.get("PATH", ""), "LANG": "C.UTF-8", "CI": "true",
            "PYTHONDONTWRITEBYTECODE": "1", "GOVCHAT_DOCKER_TESTS": "0"}


# Set while lanes run side by side: a command's output is then captured and
# printed in one piece when it finishes, so parallel logs stay readable.
_CAPTURE = threading.Event()
_PRINT_LOCK = threading.Lock()
PULL_ATTEMPTS = 3
PULL_BACKOFF_SECONDS = 20


_DOCKER_HUB_CONFIG = None
_DOCKER_HUB_LOCK = threading.Lock()


def docker_config(cwd):
    """Isolated Docker client configuration, never ~/.docker.

    Without DOCKERHUB_USERNAME and DOCKERHUB_TOKEN this is an empty directory and
    pulls are anonymous. With both (a read-only token in CI) it holds only that
    Docker Hub login, so pulls count against the account instead of the much lower
    anonymous rate limit. That login lives in a private directory outside the
    source snapshot, which is mounted into containers and used as build context.
    """
    global _DOCKER_HUB_CONFIG
    username = os.environ.get("DOCKERHUB_USERNAME", "")
    token = os.environ.get("DOCKERHUB_TOKEN", "")
    if not (username and token):
        config = Path(cwd) / ".regression-docker-config"
        config.mkdir(mode=0o700, exist_ok=True)
        return config
    with _DOCKER_HUB_LOCK:
        if _DOCKER_HUB_CONFIG is None:
            directory = Path(tempfile.mkdtemp(prefix="govchat-regression-docker-"))
            atexit.register(shutil.rmtree, directory, True)
            auth = base64.b64encode(f"{username}:{token}".encode()).decode()
            descriptor = os.open(directory / "config.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                json.dump({"auths": {"https://index.docker.io/v1/": {"auth": auth}}}, handle)
            _DOCKER_HUB_CONFIG = directory
        return _DOCKER_HUB_CONFIG


def run(args, cwd, env=None, input_text=None):
    command = "+ " + " ".join(map(str, args))
    environment = env or clean_env()
    if str(args[0]) == "docker":
        environment = {**environment, "DOCKER_CONFIG": str(docker_config(cwd))}
    if not _CAPTURE.is_set():
        print(command, flush=True)
        subprocess.run(list(map(str, args)), cwd=cwd, env=environment, check=True,
                       input=input_text, text=True)
        return
    started = time.monotonic()
    result = subprocess.run(list(map(str, args)), cwd=cwd, env=environment, check=False,
                            input=input_text, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    with _PRINT_LOCK:
        print(f"{command}\n{result.stdout or ''}[{time.monotonic() - started:.0f}s, exit {result.returncode}]", flush=True)
    result.check_returncode()


def pull(image, cwd):
    # Registries rate-limit anonymous pulls; a short wait usually clears it.
    for attempt in range(1, PULL_ATTEMPTS + 1):
        try:
            return run(["docker", "pull", image], cwd)
        except subprocess.CalledProcessError:
            if attempt == PULL_ATTEMPTS:
                raise
            time.sleep(PULL_BACKOFF_SECONDS * attempt)


def run_lanes(lanes, jobs=1):
    """Run every lane's steps in order; with jobs > 1 the lanes run side by side.

    Each lane is self-contained (it builds what it needs first), so lanes never
    depend on each other. All lanes finish before the first failure is raised.
    """
    lanes = [lane for lane in lanes if lane]
    if jobs <= 1 or len(lanes) <= 1:
        for lane in lanes:
            for step in lane:
                step()
        return

    def work(lane):
        for step in lane:
            step()

    _CAPTURE.set()
    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
            futures = [pool.submit(work, lane) for lane in lanes]
            errors = [future.exception() for future in futures]
    finally:
        _CAPTURE.clear()
    for error in errors:
        if error:
            raise error


# Openbare voorbeelden zonder waarden; scripts/check-instellingen.py leest ze allemaal.
PUBLIC_ENV_EXAMPLES = {".env.example", ".env.document-library.example", ".env.settings-visibility.example",
                       ".env.projects.example", ".env.tika-upload.example"}


def public_path(name):
    path = Path(name)
    return (not path.is_absolute() and ".." not in path.parts
            and (name in FILES or path.parts[0] in DIRECTORIES)
            and not any(part in {"node_modules", "runtime", "data", "private", "publish", ".git", "__pycache__"}
                        or part == ".env" or part.startswith(".env.") and name not in PUBLIC_ENV_EXAMPLES
                        or ".local." in part for part in path.parts))


def snapshot(destination, root=ROOT):
    # TemporaryDirectory defaults to 0700. The sanitized public source mount
    # must be traversable by the official images' non-root users.
    destination.chmod(0o755)
    tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=root, env=clean_env()).decode().split("\0")
    for name in sorted(set(filter(None, tracked)) | NEW_FILES):
        if not public_path(name):
            continue
        source = root / name
        # Reject symlinks (including parent directories) rather than follow them.
        if any((root / Path(*Path(name).parts[:i])).is_symlink() for i in range(1, len(Path(name).parts) + 1)):
            raise ReleaseError(f"Refusing source symlink: {name}")
        if not source.is_file():
            raise ReleaseError(f"Missing public source: {name}")
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if name == "docker-compose.override.yml":
            # This public override is a regression fixture, never a local override.
            target.write_bytes(subprocess.check_output(["git", "show", "HEAD:" + name], cwd=root, env=clean_env()))
        else:
            shutil.copy2(source, target)
    # Existing publication safety tests need a repository for git check-ignore.
    # No stage, commit, push or access to the original repository metadata.
    run(["git", "init", "--quiet", destination], destination)
    read_pins((destination / "docker-compose.yml").read_text())


def n8n_spec(text):
    block = service_block(text, "n8n").group(1)
    images = re.findall(r"^    image: docker\.n8n\.io/n8nio/n8n:\$\{N8N_VERSION:-(\d+\.\d+\.\d+)\}[ \t]*$", block, re.M)
    if len(images) != 1:
        raise ReleaseError("Expected one pinned n8n default")
    sources = {"scripts/n8n-orchestrator-tool-policy.js", "scripts/n8n-toolCalculator.patched.js",
               "scripts/n8n-createAgentSequence.patched.js", "scripts/n8n-processEventStream.patched.js"}
    mounts = re.findall(r"^      - \./(scripts/[^:\s]+):(/[^:\s]+):ro[ \t]*$", block, re.M)
    mounts = [(source, target) for source, target in mounts if source in sources]
    if len(mounts) != 4 or {source for source, _ in mounts} != sources or len({target for _, target in mounts}) != 4:
        raise ReleaseError("Expected all three n8n overlays and /opt/govchat policy mount")
    if not all(target.startswith("/usr/local/lib/node_modules/n8n/") if "patched" in source
               else target == "/opt/govchat/n8n-orchestrator-tool-policy.js" for source, target in mounts):
        raise ReleaseError("Unexpected n8n overlay destination")
    return f"docker.n8n.io/n8nio/n8n:{images[0]}", mounts


def node_tests(source, patterns, exclude=()):
    files = sorted({path.relative_to(source).as_posix() for pattern in patterns for path in source.glob(pattern)})
    files = [name for name in files if name not in exclude]
    if not files:
        raise ReleaseError("No tests matched")
    return ["node", "--test", "--test-concurrency=2", *files]


def container_args(source, image, command, mounts=(), image_storage=False, native_source=False, project_native=False,
                   extra_env=()):
    args = ["docker", "run", "--rm", "--pull", "never", "--network", "none",
            "--security-opt", "no-new-privileges:true", "--cap-drop", "ALL",
            "--env", "CI=true", "--env", "NODE_PATH=/app/node_modules",
            "--mount", f"type=bind,source={source},target=/repo,readonly", "--workdir", "/repo"]
    for name, target in mounts:
        args += ["--mount", f"type=bind,source={source / name},target={target},readonly"]
    if image_storage:
        args += ["--tmpfs", "/shared-images:uid=1000,gid=1000,mode=0700"]
    if native_source:
        args += ["--env", "GOVCHAT_TEST_LIBRECHAT_ROOT=/app", "--env", "MANUAL_NATIVE_SOURCE_ROOT=/app"]
    for value in extra_env:
        args += ["--env", value]
    if project_native:
        # Disposable process only: imported log/cache services must not write source
        # or contact Redis. Force exit after assertions, not before test completion.
        args += ["--env", "LOG_TO_FILE=false", "--env", "LIBRECHAT_LOG_DIR=/tmp/librechat-test-logs",
                 "--env", "USE_REDIS=false"]
        command = [command[0], "--test-force-exit", *command[1:]]
    return [*args, "--entrypoint", "node", image, *command[1:]]


def execute_suite(source, offline=False, jobs=1):
    text = (source / "docker-compose.yml").read_text()
    image, tag = read_pins(text)
    step = functools.partial
    run([sys.executable, "scripts/build-manual-content.py", "--check"], source)
    run([sys.executable, "scripts/manual-error-inventory.py"], source)
    # unittest's root discovery does not recurse into the non-package agents
    # directory. Add the stdlib/fixture-only history suite in both modes without
    # changing the scope of unrelated legacy agent suites.
    agent_env = {**clean_env(), "PYTHONPATH": "services/openbesluitvorming-ingest"}
    host_python = [step(run, [sys.executable, "-m", "unittest", "discover", "-s", "tests/agents", "-p", name, "-v"],
                        source, agent_env) for name in AGENT_PYTHON_TESTS]
    # Stdlib-only synthetic backend suite, not the opt-in Docker runtime harness.
    host_python.append(step(run, [sys.executable, "-m", "unittest", "discover", "-s", "tests/document_library", "-v"], source))
    if offline:
        run_lanes([host_python])
        run(node_tests(source, ["tests/librechat-release-pin.test.js"]), source)
        run(["node", "tests/translations/run-tests.js"], source)
        run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py", "-v"], source)
        print("OFFLINE ONLY: tooling, translation fixtures and Python tests; public image suite, admin, n8n and proxy integration not validated.")
        return
    n8n_image, mounts = n8n_spec(text)
    nginx_image = "nginx:1.28-alpine"  # same isolated proxy-test default
    admin_image = "govchat-regression-admin:" + uuid.uuid4().hex
    bridge_image = "govchat-regression-bridge:" + uuid.uuid4().hex
    worker_image = "govchat-regression-worker:" + uuid.uuid4().hex
    # The pulls dominate the wall time when they run one after another.
    run_lanes([host_python] + [[step(pull, pinned, source)]
                               for pinned in (image, n8n_image, nginx_image, PROJECT_NATIVE_IMAGE, V090RC1_NATIVE_IMAGE)], jobs)
    try:
        # Synthetic ingestion tests spawn Python/stub processes, not Docker or
        # production services. Extend only this disposable dependency image.
        admin_recipe = (source / "services/admin-overlay/admin/Dockerfile").read_text()
        # Fail rather than let upstream contract tests silently skip in a wrong image.
        preflight = ("const fs=require('node:fs'); const assert=require('node:assert/strict');"
                     f"assert.equal(JSON.parse(fs.readFileSync('/app/package.json')).version,{tag!r});"
                     "for(const p of ['/app/api/package.json','/app/client/src/components/Chat/Footer.tsx'])"
                     "assert.ok(fs.existsSync(p),p);")
        bridge_tests = node_tests(source, BRIDGE_TEST_PATTERNS)
        bridge_preflight = ("const fs=require('node:fs'); const assert=require('node:assert/strict');"
                            "assert.equal(JSON.parse(fs.readFileSync('/app/package.json')).name,'n8n-openai-bridge');"
                            "assert.equal(typeof require('/app/src/n8nClient.js'),'function');"
                            "require('/repo/scripts/n8n-bridge-tool-events.js').patchSource(fs.readFileSync('/app/src/n8nClient.js','utf8'));")
        native_manual_tests = node_tests(source, MANUAL_NATIVE_TEST_PATTERNS)
        docker_env = {**clean_env(), "DOCKER_CONFIG": str(docker_config(source))}
        # Lanes are independent: each builds the image it needs before using it.
        worker_lane = [
            step(run, ["docker", "build", "--tag", worker_image, "--file",
                       "services/openbesluitvorming-ingest/Dockerfile", "services"], source),
            step(run, ["docker", "run", "--rm", "--pull", "never", "--network", "none",
                       "--security-opt", "no-new-privileges:true", "--cap-drop", "ALL",
                       "--mount", f"type=bind,source={source},target=/repo,readonly",
                       "--workdir", "/repo", "--entrypoint", "python", worker_image,
                       "-m", "unittest", "discover", "-s", "tests/agents", "-p", "test_pdf_pages.py", "-v"], source),
            # This test starts its own digest-pinned, network-less n8n container, so it
            # runs on the host with only the temporary empty Docker client configuration.
            step(run, ["node", "--test", "tests/agents/topdesk-ingest-native.test.cjs"], source, docker_env),
        ]
        librechat_lane = [
            step(run, container_args(source, image, ["node", "-e", preflight]), source),
            step(run, container_args(source, image, node_tests(source, SOURCE_TEST_PATTERNS, exclude=bridge_tests[3:])), source),
            *[step(run, container_args(source, image, ["node", script]), source)
              for script in ("tests/translations/run-tests.js", "tests/translations/run-image-loader-test.js")],
            step(run, container_args(source, image, native_manual_tests, native_source=True), source),
        ]
        admin_bridge_lane = [
            step(run, ["docker", "build", "--tag", admin_image, "--file", "-", "services/admin-overlay/admin"], source,
                 input_text=admin_recipe + "\nUSER root\nRUN apk add --no-cache python3\nUSER node\n"),
            step(run, container_args(source, admin_image, node_tests(source, ["tests/orchestrator/name*.test.js", "tests/orchestrator/model*.test.js", "tests/orchestrator/prompt*.test.js", "tests/orchestrator/utility*.test.js", "tests/office/*.test.js", "tests/manual/*.test.js", "tests/versimpelaar/*.test.js", "tests/vertaler/*.test.js", "tests/status/*.test.js", "tests/announcement/*.test.js", "tests/app-access/*.test.js", "tests/admin/*.test.js", "tests/anonimiseren/*.test.js", "tests/alt-teksten/*.test.js"], exclude=native_manual_tests[3:])), source),
            step(run, container_args(source, admin_image, node_tests(source, ["tests/transcriptie/*.test.js"])), source),
            step(run, container_args(source, admin_image, node_tests(source, LIBRARY_ADMIN_TEST_PATTERNS)), source),
            step(run, ["docker", "build", "--tag", bridge_image, "--file", "-", BRIDGE_CONTEXT], source,
                 input_text=BRIDGE_DOCKERFILE),
            step(run, container_args(source, bridge_image, ["node", "-e", bridge_preflight]), source),
            step(run, container_args(source, bridge_image, bridge_tests), source),
        ]
        v089_lane = [
            step(run, container_args(source, PROJECT_NATIVE_IMAGE, node_tests(source, V089_NATIVE_TEST_PATTERNS),
                                     native_source=True, extra_env=V089_ENV), source),
            step(run, container_args(source, PROJECT_NATIVE_IMAGE, node_tests(source, PROJECT_NATIVE_TEST_PATTERNS),
                                     project_native=True), source),
        ]
        v090rc1_lane = [
            step(run, container_args(source, V090RC1_NATIVE_IMAGE, node_tests(source, V090RC1_NATIVE_TEST_PATTERNS),
                                     native_source=True, extra_env=V090RC1_ENV), source),
            step(run, container_args(source, V090RC1_NATIVE_IMAGE, node_tests(source, PROJECT_NATIVE_TEST_PATTERNS),
                                     project_native=True), source),
        ]
        n8n_lane = [
            step(run, container_args(source, n8n_image,
                                     ["node", "--test", "tests/agents/topdesk-ingest-observability.test.cjs"]), source),
            step(run, container_args(source, n8n_image, ["node", "--test", "tests/versimpelaar/n8n-runtime.test.js"]), source),
            step(run, container_args(source, n8n_image, ["node", "--test", "tests/orchestrator/n8n-utility-integration.test.js",
                                                         "tests/orchestrator/n8n-image-integration.test.js", "tests/orchestrator/n8n-manual-integration.test.js",
                                                         "tests/orchestrator/tool-description-overrides.test.js", "tests/orchestrator/obv-tool-parameters.test.js",
                                                         "tests/topdesk-n8n-runtime.test.cjs"], mounts), source),
            step(run, container_args(source, n8n_image, ["node", "tests/orchestrator/run-document-smoke.js"]), source),
            step(run, container_args(source, n8n_image, ["node", "tests/orchestrator/run-image-edit-smoke.js"], image_storage=True), source),
        ]
        python_lane = [
            step(run, [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py", "-v"], source,
                 {**docker_env, "GOVCHAT_DOCKER_TESTS": "1"}),
        ]
        run_lanes([admin_bridge_lane, worker_lane, librechat_lane, v089_lane, v090rc1_lane, n8n_lane, python_lane], jobs)
    finally:
        # Remove only unique regression images, never deployment images/containers.
        subprocess.run(["docker", "image", "rm", admin_image, bridge_image, worker_image], cwd=source,
                       env={**clean_env(), "DOCKER_CONFIG": str(docker_config(source))}, check=False)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="No container run/build/pull; image/admin/n8n/proxy tests excluded")
    parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1),
                        help="Independent test lanes to run side by side (1 = one after another)")
    args = parser.parse_args(argv)
    try:
        with tempfile.TemporaryDirectory(prefix="govchat-regression-") as directory:
            source = Path(directory)
            snapshot(source)
            execute_suite(source, args.offline, max(1, args.jobs))
    except (ReleaseError, subprocess.CalledProcessError, OSError) as exc:
        parser.exit(1, f"Regression failed: {exc}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
