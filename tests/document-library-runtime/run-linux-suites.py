"""Independent offline Linux regressions; never manages another harness's resources."""
import json
import os
import re
import subprocess
import sys
import time
import tempfile
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TOKEN = "dl-final-" + uuid.uuid4().hex[:12]
OUT = Path(tempfile.gettempdir()) / (TOKEN + "-results")
OUT.mkdir()
RESULTS = []
VOLUMES = []
CONTAINERS = []
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def command(label, args, timeout=1200):
    start = time.monotonic()
    entry = {"label": label, "command": args}
    RESULTS.append(entry)
    print("START", label, flush=True)
    with (OUT / (label + ".log")).open("w", encoding="utf-8") as log:
        log.write(json.dumps(args) + "\n")
        log.flush()
        try:
            result = subprocess.run(args, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT,
                                    timeout=timeout, check=False)
            entry["exit_code"] = result.returncode
        except subprocess.TimeoutExpired:
            entry["exit_code"] = 124
            entry["blocker"] = "host timeout"
    entry["seconds"] = round(time.monotonic() - start, 2)
    text = (OUT / (label + ".log")).read_text(encoding="utf-8", errors="replace")
    for key in ("tests", "pass", "fail", "cancelled", "skipped", "todo"):
        matches = re.findall(r"^# " + key + r" (\d+)$", text, re.M)
        if matches:
            entry[key] = int(matches[-1])
    match = re.search(r"Ran (\d+) tests? in", text)
    if match:
        entry["tests"] = int(match[1])
        skipped = re.search(r"skipped=(\d+)", text)
        entry["skipped"] = int(skipped[1]) if skipped else 0
        errors = re.search(r"errors=(\d+)", text)
        failures = re.search(r"failures=(\d+)", text)
        entry["errors"] = int(errors[1]) if errors else 0
        entry["fail"] = int(failures[1]) if failures else 0
        entry["pass"] = entry["tests"] - entry["skipped"] - entry["fail"] - entry["errors"]
        if entry["exit_code"] == 0:
            entry["pass"] = entry["tests"] - entry["skipped"]
            entry["fail"] = 0
    (OUT / "summary.json").write_text(json.dumps(RESULTS, indent=2), encoding="utf-8")
    print("END", label, json.dumps(entry), flush=True)
    print(text[-1800:], flush=True)
    return entry["exit_code"]


def volume(suffix):
    name = TOKEN + "-" + suffix
    if command("create-" + suffix, ["docker", "volume", "create", name], 30):
        raise RuntimeError("Cannot create owned volume")
    VOLUMES.append(name)
    return name


def run(label, image, executable, args, mounts=(), env=(), source=True, extra=()):
    name = TOKEN + "-" + label
    CONTAINERS.append(name)
    cmd = ["docker", "run", "--rm", "--pull", "never", "--name", name,
           "--network", "none", "--user", "1000:1000", "--read-only",
           "--cpus", "1", "--memory", "768m", "--memory-swap", "768m",
           "--pids-limit", "128", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
           "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m,mode=1777", "--workdir", "/work",
           "--env", "PYTHONDONTWRITEBYTECODE=1", "--env", "HOME=/tmp"]
    if source:
        cmd += ["--mount", f"type=bind,source={ROOT},target=/work,readonly"]
        if (ROOT / ".env").exists():
            cmd += ["--mount", f"type=bind,source={OUT / 'synthetic.env'},target=/work/.env,readonly"]
    for mount in mounts:
        cmd += ["--mount", mount]
    for setting in env:
        cmd += ["--env", setting]
    cmd += list(extra) + ["--entrypoint", executable, image] + list(args)
    return command(label, cmd)


def node(label, image, files, **kwargs):
    return run(label, image, "node", ["--test", "--test-reporter=tap", "--test-concurrency=1", "--test-timeout=120000"] + files, **kwargs)


def main():
    (OUT / "synthetic.env").write_text("# No real credentials; private .env masked.\n", encoding="utf-8")
    manual = "govchat-manual-pr-check:local"
    native = "docker.n8n.io/n8nio/n8n:2.25.7"
    python = "python:3.14.11-slim"
    feature = ["tests/document-library-admin-" + name + ".test.cjs" for name in ("routes", "server", "ui")]
    feature += ["tests/orchestrator/document-library-integration.test.cjs", "tests/orchestrator/document-library-ingestion.test.cjs"]
    broad = sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / "tests/manual").glob("*.test.js"))
    broad += sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / "tests/orchestrator").glob("*.test.js")
                    if not p.name.startswith("n8n-") and p.name != "obv-tool-parameters.test.js")
    broad += ["tests/agents/" + name + ".test.js" for name in (
        "internal-bootstrap-migration", "internal-orchestrator-workflow", "mcp-hub-minimal",
        "topdesk-orchestrator", "openbesluitvorming-statistics-workflow", "pr13-bootstrap-integration",
        "orchestrator-chronology", "workflow-function-source", "openbesluitvorming-search")]
    broad += ["tests/" + name for name in ("document-context.test.js", "image-edit-workflow.test.js",
        "image-tool-identity.test.js", "mcp-company-expression.test.cjs", "topdesk-company-graph.test.cjs",
        "topdesk-bridge-runtime.test.cjs", "n8n-bridge-manual-context.test.js")]
    native_files = ["tests/orchestrator/" + name for name in ("n8n-manual-integration.test.js",
        "n8n-utility-integration.test.js", "n8n-image-integration.test.js", "obv-tool-parameters.test.js")]
    native_files += ["tests/topdesk-n8n-runtime.test.cjs", "tests/versimpelaar/n8n-runtime.test.js"]
    (OUT / "suite-files.json").write_text(json.dumps({"feature": feature, "broad": broad,
                                                      "native": native_files}, indent=2), encoding="utf-8")
    command("image-metadata", ["docker", "image", "inspect", "--format",
                               "{{.Id}} {{json .RepoDigests}}", python, manual, native,
                               "n8nio/runners:2.25.7", "docker:27-cli"], 30)
    run("backend", python, "python", ["-B", "-m", "unittest", "discover", "-s", "tests/document_library", "-v"])
    deps = volume("deps")
    # Docker's volume copy-up imports existing image files without a root process.
    if run("prepare-deps", manual, "node", ["-e", "console.log(process.version); require('express');"],
           mounts=[f"type=volume,source={deps},target=/app/node_modules"], source=False,
           env=["NODE_PATH=/app/node_modules"]):
        raise RuntimeError("Dependency volume preparation failed")
    admin_deps = volume("admin-deps")
    if run("prepare-admin-deps", "govchat-overlay-admin:local", "node",
           ["-e", "require('cookie-parser'); require('@js-temporal/polyfill'); require('sharp'); console.log('Admin deps ready')"],
           mounts=[f"type=volume,source={admin_deps},target=/app/node_modules"], source=False,
           env=["NODE_PATH=/app/node_modules"]):
        raise RuntimeError("Admin dependency volume preparation failed")
    dep_mounts = [f"type=volume,source={admin_deps},target=/work/services/admin-overlay/admin/node_modules,readonly",
                  f"type=volume,source={deps},target=/deps/general,readonly"]
    dep_env = ["NODE_PATH=/work/services/admin-overlay/admin/node_modules:/deps/general"]
    node("feature-five", manual, feature, mounts=dep_mounts, env=dep_env)
    node("invocation-guard", manual, ["tests/document-library-invocation-guard.test.cjs"], mounts=dep_mounts, env=dep_env)
    if sys.argv[1:] != ["--focused"]:
        node("broad", manual, broad, mounts=dep_mounts, env=dep_env)
    run("workflow-validation", manual, "node", ["tests/agents/validate-workflows.js"], mounts=dep_mounts, env=dep_env)
    base = "/usr/local/lib/node_modules/n8n/node_modules/.pnpm"
    # Discover the precise native package location, without running an n8n service.
    run("native-location", native, "node", ["-e", "const fs=require('fs'); const b='" + base + "'; console.log('PACKAGE='+fs.readdirSync(b).find(n=>n.startsWith('@n8n+n8n-nodes-langchain@')))"])
    text = (OUT / "native-location.log").read_text(encoding="utf-8")
    pkg = re.search(r"^PACKAGE=(.+)$", text, re.M).group(1)
    dist = base + "/" + pkg + "/node_modules/@n8n/n8n-nodes-langchain/dist"
    patches = [("n8n-toolCalculator.patched.js", dist + "/nodes/tools/ToolCalculator/ToolCalculator.node.js"),
               ("n8n-createAgentSequence.patched.js", dist + "/nodes/agents/Agent/agents/ToolsAgent/V3/helpers/createAgentSequence.js")]
    mounts = dep_mounts + [f"type=bind,source={ROOT / 'scripts' / filename},target={target},readonly" for filename, target in patches]
    shell = "cp /work/scripts/n8n-orchestrator-tool-policy.js /opt/govchat/ && exec node --test --test-reporter=tap --test-concurrency=1 --test-timeout=120000 " + " ".join(native_files)
    run("native-binding", native, "/bin/sh", ["-c", shell], mounts=mounts,
        env=dep_env,
        extra=["--tmpfs", "/opt/govchat:rw,nosuid,nodev,size=1m,uid=1000,gid=1000,mode=0755"])
    run("native-library-guard", native, "/bin/sh", ["-c",
        "cp /work/scripts/n8n-orchestrator-tool-policy.js /opt/govchat/ && exec node --test --test-concurrency=1 tests/orchestrator/run-n8n-library-guard.cjs"],
        mounts=mounts, env=dep_env,
        extra=["--tmpfs", "/opt/govchat:rw,nosuid,nodev,size=1m,uid=1000,gid=1000,mode=0755"])
    run("mcp-runner-sandbox", "n8nio/runners:2.25.7", "node",
        ["--disallow-code-generation-from-strings", "--disable-proto=delete", "--test", "--test-reporter=tap", "--test-concurrency=1",
         "--test-timeout=120000", "tests/mcp-registry-runner.test.cjs"])
    cli, plugins = volume("cli"), volume("plugins")
    if run("prepare-cli", "docker:27-cli", "/bin/sh", ["-c", "docker --version; docker compose version"], source=False,
           mounts=[f"type=volume,source={cli},target=/usr/local/bin", f"type=volume,source={plugins},target=/usr/local/libexec/docker/cli-plugins"]):
        raise RuntimeError("Docker config-only CLI preparation failed")
    cli_mounts = [f"type=volume,source={cli},target=/cli/bin,readonly", f"type=volume,source={plugins},target=/usr/local/libexec/docker/cli-plugins,readonly"]
    cli_env = ["PATH=/cli/bin:/usr/local/bin:/usr/bin:/bin"]
    run("config-docs", python, "python", ["-B", "tests/test_document_library_configuration.py", "-v"], mounts=cli_mounts, env=cli_env)
    # The guarded related suite also needs Linux Git check-ignore. Reuse the
    # config-only CLI/Git seed, never a host daemon socket or worktree Git pointer.
    supplemental()


def supplemental():
    (OUT / "synthetic.env").write_text("# No private settings\n", encoding="utf-8")
    node("mcp-native-expression", "docker.n8n.io/n8nio/n8n:2.25.7", ["tests/mcp-company-expression.test.cjs"])
    cli, plugins, bins, libs = [volume(name) for name in ("related-cli", "related-plugins", "git-bins", "git-libs")]
    seeds = [(cli, "/usr/local/bin"), (plugins, "/usr/local/libexec/docker/cli-plugins"),
             (bins, "/usr/bin"), (libs, "/usr/lib")]
    if run("prepare-cli-git", "docker:27-cli", "/bin/sh", ["-c", "git --version; docker compose version"], source=False,
           mounts=[f"type=volume,source={name},target={target}" for name, target in seeds]):
        raise RuntimeError("Local Git seed failed")
    mounts = [f"type=volume,source={cli},target=/cli/bin,readonly",
              f"type=volume,source={plugins},target=/usr/local/libexec/docker/cli-plugins,readonly",
              f"type=volume,source={bins},target=/tools/bin,readonly",
              f"type=volume,source={libs},target=/tools/lib,readonly"]
    # Empty temporary Git metadata: check-ignore reads the mounted .gitignore,
    # never the host worktree's external .git pointer or any private .env content.
    shell = "set -eu; mkdir /tmp/git-bin; export LD_LIBRARY_PATH=/tools/lib; /tools/bin/git init --bare --template= /tmp/git-meta; ln -s /tools/bin/git /tmp/git-bin/git; export GIT_DIR=/tmp/git-meta GIT_WORK_TREE=/work; exec /usr/bin/python -B tests/test_document_library_configuration.py --related"
    run("related-config-with-git", "govchat-manual-pr-check:local", "/bin/sh", ["-c", shell], mounts=mounts,
        env=["PATH=/tmp/git-bin:/cli/bin:/usr/local/bin:/usr/bin:/bin"])


try:
    if sys.argv[1:] == ["--supplemental"]:
        supplemental()
    else:
        main()
except Exception as error:
    (OUT / "blocker.txt").write_text(str(error), encoding="utf-8")
    print("BLOCKER", repr(error), flush=True)
finally:
    for name in CONTAINERS:
        # Exact owned names only; never inspect or remove other active containers.
        found = subprocess.run(["docker", "ps", "-a", "-q", "--filter", "name=^/" + name + "$"],
                               capture_output=True, text=True, timeout=30, check=True).stdout.strip()
        if found:
            command("cleanup-" + name, ["docker", "rm", "-f", name], 30)
    for name in VOLUMES:
        command("cleanup-" + name, ["docker", "volume", "rm", name], 30)
    print("ARTIFACTS", OUT, flush=True)
sys.exit(1 if (OUT / "blocker.txt").exists() or any(
    entry["exit_code"] != 0 for entry in RESULTS) else 0)
