"""Runner isolation/command tests; subprocess and Docker execution are mocked."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from scripts import run_regressions as runner
from scripts.librechat_release import ReleaseError, ROOT


class RunnerTests(unittest.TestCase):
    def test_ci_installs_pinned_yaml_before_public_suite(self):
        import yaml
        workflow = yaml.safe_load((ROOT / '.github/workflows/librechat-regression.yml').read_text())
        commands = [step.get('run', '') for step in workflow['jobs']['regression']['steps']]
        install = 'python3 -m pip install --disable-pip-version-check -r scripts/requirements-regression.txt'
        self.assertIn(install, commands)
        self.assertLess(commands.index(install), commands.index('python3 scripts/run_regressions.py'))
        self.assertEqual((ROOT / 'scripts/requirements-regression.txt').read_text().splitlines()[-1],
                         'PyYAML==6.0.3')
        self.assertTrue(runner.public_path('.github/workflows/librechat-regression.yml'))
        self.assertFalse(runner.public_path('.github/workflows/private.yml'))

    def test_project_native_fixtures_run_once_in_isolated_public_image(self):
        expected = ['tests/document-processing/project-context.test.cjs',
                    'tests/document-processing/tika-upload-guard.test.cjs',
                    'tests/document-processing/upload-handler.test.cjs']
        self.assertEqual(runner.node_tests(ROOT, runner.PROJECT_NATIVE_TEST_PATTERNS)[3:], expected)
        with patch.object(runner, 'run') as run, patch.object(runner.subprocess, 'run'):
            runner.execute_suite(ROOT)
        commands = [call.args[0] for call in run.call_args_list]
        image = runner.PROJECT_NATIVE_IMAGE
        self.assertEqual(image, 'registry.librechat.ai/librechat-ai/librechat:v0.8.9')
        for name in expected:
            # Once per opt-in release; the v0.9.0-rc1 lane has its own test below.
            selected = [command for command in commands if name in command
                        and runner.V090RC1_NATIVE_IMAGE not in command]
            self.assertEqual(len(selected), 1, name)
            self.assertIn(image, selected[0])
            self.assertEqual(selected[0][selected[0].index('--network') + 1], 'none')
            self.assertNotIn('--env-file', selected[0])
            self.assertIn('LOG_TO_FILE=false', selected[0])
            self.assertIn('USE_REDIS=false', selected[0])
            self.assertIn('--test-force-exit', selected[0])
        with patch.object(runner, 'run') as run:
            runner.execute_suite(ROOT, offline=True)
        self.assertFalse(any(name in call.args[0] for call in run.call_args_list for name in expected))

    def test_library_synthetic_suites_are_selected_without_runtime_harness(self):
        args = runner.node_tests(ROOT, runner.LIBRARY_ADMIN_TEST_PATTERNS)
        self.assertEqual(len(args[3:]), 7)
        for name in ['tests/document-library-admin-routes.test.cjs',
                     'tests/document-library-admin-server.test.cjs',
                     'tests/document-library-admin-ui.test.cjs',
                     'tests/document-library-invocation-guard.test.cjs',
                     'tests/orchestrator/document-library-integration.test.cjs',
                     'tests/orchestrator/document-library-ingestion.test.cjs']:
            self.assertIn(name, args)
        self.assertFalse(any('document-library-runtime/' in name or 'run-n8n' in name for name in args))
        source = (ROOT / 'scripts/run_regressions.py').read_text()
        self.assertIn('"tests/document_library"', source[:source.index('    if offline:')])
        for name in ['docker-compose.document-library.yml', 'docker-compose.document-library-watch.yml',
                     '.env.document-library.example', 'docs/document-library-user-guide.md',
                     'UPGRADE.md', 'docs/configurable-manual.md',
                     'docs/deployment-configuration.md', 'docs/document-library-validation.md']:
            self.assertTrue(runner.public_path(name), name)
        self.assertFalse(runner.public_path('.env.document-library'))

    def test_merged_feature_examples_do_not_admit_private_environment_files(self):
        for name in ['.env.example', '.env.document-library.example',
                     '.env.settings-visibility.example', 'docs/manual-content.json']:
            self.assertTrue(runner.public_path(name), name)
        for name in ['.env', '.env.document-library', '.env.settings-visibility',
                     '.env.private.example', 'services/document-library/.env.example']:
            self.assertFalse(runner.public_path(name), name)

    def test_obv_python_history_runs_in_both_modes(self):
        self.assertIn("test_openbesluitvorming_nightly.py", runner.AGENT_PYTHON_TESTS)
        for offline in (False, True):
            with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run"):
                runner.execute_suite(ROOT, offline=offline)
            for name in runner.AGENT_PYTHON_TESTS:
                selected = [call for call in run.call_args_list
                            if list(map(str, call.args[0]))[-5:] == ["-s", "tests/agents", "-p", name, "-v"]]
                self.assertEqual(len(selected), 1, name)
                # Host-side, stdlib only: the ingest modules come from the source tree.
                self.assertEqual(selected[0].args[2]["PYTHONPATH"], "services/openbesluitvorming-ingest")
                self.assertNotIn("docker", list(map(str, selected[0].args[0])))

    @staticmethod
    def _test_files():
        # The snapshot has no git index, so walk the public source roots instead.
        found = set()
        for top in ("tests", "agents", "overlay", "services", "scripts", "n8n", "bridge", "security"):
            for path in (ROOT / top).rglob("*"):
                name = path.name
                if "node_modules" in path.parts or not path.is_file():
                    continue
                if (name.endswith((".test.js", ".test.cjs", ".test.mjs"))
                        or name.startswith("test_") and name.endswith(".py")):
                    found.add(path.relative_to(ROOT).as_posix())
        return found

    @staticmethod
    def _executed_test_files(calls):
        executed = set()
        for call in calls:
            args = list(map(str, call.args[0]))
            if "discover" in args:
                # unittest discovery is not recursive here: no test directory is a package.
                directory, pattern = args[args.index("-s") + 1], args[args.index("-p") + 1] if "-p" in args else "test*.py"
                executed.update(path.relative_to(ROOT).as_posix() for path in (ROOT / directory).glob(pattern))
            else:
                executed.update(arg for arg in args
                                if arg.endswith((".test.js", ".test.cjs", ".test.mjs")) and (ROOT / arg).is_file())
        return executed

    def test_every_test_file_runs_in_the_suite_or_is_listed_with_a_reason(self):
        self.assertFalse(any((ROOT / path).is_dir() and (ROOT / path / "__init__.py").exists()
                             for path in ("tests", "tests/agents", "tests/document_library")),
                         "a test package changes unittest discovery; update _executed_test_files")
        with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run"):
            runner.execute_suite(ROOT)
        executed = self._executed_test_files(run.call_args_list)
        listed = set(runner.NOT_IN_SUITE)
        missing = sorted(self._test_files() - executed - listed)
        self.assertEqual(missing, [], "test files that no CI step runs; add them to a pattern in "
                         "scripts/run_regressions.py (or, with a reason, to NOT_IN_SUITE)")
        self.assertEqual(sorted(listed & executed), [], "listed as not in the suite but executed")
        # The snapshot omits non-public directories, so only assert existence from a checkout.
        if (ROOT / ".github").is_dir():
            self.assertEqual(sorted(name for name in listed if not (ROOT / name).is_file()), [],
                             "stale NOT_IN_SUITE entries")
        self.assertTrue(all(reason.strip() for reason in runner.NOT_IN_SUITE.values()))

    def test_lanes_run_in_order_one_after_another_by_default(self):
        seen = []
        runner.run_lanes([[lambda: seen.append("a1"), lambda: seen.append("a2")], [], [lambda: seen.append("b1")]])
        self.assertEqual(seen, ["a1", "a2", "b1"])

    def test_parallel_lanes_keep_order_within_a_lane_and_finish_before_raising(self):
        seen, lock = [], runner.threading.Lock()

        def note(value):
            with lock:
                seen.append(value)

        def fail():
            raise runner.subprocess.CalledProcessError(1, ["lane"])

        lanes = [[fail, lambda: note("never")], [lambda: note("b1"), lambda: note("b2")], [lambda: note("c1")]]
        with self.assertRaises(runner.subprocess.CalledProcessError):
            runner.run_lanes(lanes, jobs=3)
        # A failing step stops its own lane only; the other lanes still report.
        self.assertEqual(sorted(seen), ["b1", "b2", "c1"])
        self.assertLess(seen.index("b1"), seen.index("b2"))
        self.assertFalse(runner._CAPTURE.is_set())

    def test_parallel_commands_print_their_output_in_one_piece_and_still_fail(self):
        import contextlib
        import io
        with tempfile.TemporaryDirectory() as directory:
            output = io.StringIO()
            script = "import sys; print('line-one'); print('line-two', file=sys.stderr); sys.exit(int(sys.argv[1]))"
            lanes = [[runner.functools.partial(runner.run, [runner.sys.executable, "-c", script, code], directory)]
                     for code in ("0", "3", "0")]
            with contextlib.redirect_stdout(output), self.assertRaises(runner.subprocess.CalledProcessError):
                runner.run_lanes(lanes, jobs=3)
            blocks = [block for block in output.getvalue().split("+ ") if block]
            self.assertEqual(len(blocks), 3)
            for block in blocks:
                self.assertIn("line-one\n", block)
                self.assertIn("line-two\n", block)
            self.assertEqual(sum("exit 3]" in block for block in blocks), 1)

    def test_pull_retries_a_rate_limited_registry_and_then_gives_up(self):
        error = runner.subprocess.CalledProcessError(1, ["docker", "pull"])
        with patch.object(runner, "run", side_effect=[error, None]) as run, patch.object(runner.time, "sleep") as sleep:
            runner.pull("example:1", ROOT)
        self.assertEqual([call.args[0] for call in run.call_args_list], [["docker", "pull", "example:1"]] * 2)
        sleep.assert_called_once_with(runner.PULL_BACKOFF_SECONDS)
        with patch.object(runner, "run", side_effect=error) as run, patch.object(runner.time, "sleep"), \
                self.assertRaises(runner.subprocess.CalledProcessError):
            runner.pull("example:1", ROOT)
        self.assertEqual(run.call_count, runner.PULL_ATTEMPTS)

    def test_parallel_suite_runs_exactly_the_same_commands_as_the_sequential_suite(self):
        def commands(jobs):
            with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run"), \
                    patch.object(runner.uuid, "uuid4", return_value=Mock(hex="fixed")):
                runner.execute_suite(ROOT, jobs=jobs)
            return sorted(repr((call.args, call.kwargs)) for call in run.call_args_list)
        self.assertEqual(commands(4), commands(1))
        with patch.object(runner, "execute_suite") as execute, patch.object(runner, "snapshot"):
            runner.main(["--jobs", "3"])
        self.assertEqual(execute.call_args.args[1:], (False, 3))

    def test_offline_mode_runs_the_same_host_side_python_suites(self):
        with patch.object(runner, "run") as run:
            runner.execute_suite(ROOT, offline=True)
        executed = self._executed_test_files(run.call_args_list)
        for name in runner.AGENT_PYTHON_TESTS:
            self.assertIn("tests/agents/" + name, executed)

    def test_source_suite_includes_policy_and_start_page_regressions(self):
        args = runner.node_tests(ROOT, runner.SOURCE_TEST_PATTERNS)
        self.assertIn("agents/beleidskompas/logic.test.js", args)
        self.assertIn("overlay/src/apps/beleidskompas/tests/store.test.js", args)
        self.assertIn("tests/overlay/start-page.test.js", args)
        self.assertIn("tests/native-chat-footer.test.js", args)
        self.assertIn("--test-concurrency=2", args)

    def test_bridge_suite_is_partitioned_without_losing_or_duplicating_tests(self):
        all_tests = runner.node_tests(ROOT, runner.SOURCE_TEST_PATTERNS)[3:]
        bridge_tests = runner.node_tests(ROOT, runner.BRIDGE_TEST_PATTERNS)[3:]
        librechat_tests = runner.node_tests(ROOT, runner.SOURCE_TEST_PATTERNS, exclude=bridge_tests)[3:]
        self.assertEqual(bridge_tests, ["tests/n8n-bridge-manual-context.test.js", "tests/n8n-bridge-tool-events.test.js",
                                        "tests/project-context.test.js"])
        self.assertFalse(set(librechat_tests) & set(bridge_tests))
        self.assertEqual(sorted(librechat_tests + bridge_tests), all_tests)

    def test_manual_native_suite_is_partitioned_without_losing_or_duplicating_tests(self):
        all_tests = runner.node_tests(ROOT, ["tests/manual/*.test.js"])[3:]
        native_tests = runner.node_tests(ROOT, runner.MANUAL_NATIVE_TEST_PATTERNS)[3:]
        admin_tests = runner.node_tests(ROOT, ["tests/manual/*.test.js"], exclude=native_tests)[3:]
        self.assertIn("tests/manual/invocation-authority.test.js", native_tests)
        self.assertFalse(set(admin_tests) & set(native_tests))
        self.assertEqual(sorted(admin_tests + native_tests), all_tests)

    def test_bridge_build_uses_fixed_public_revision_and_locked_dependencies(self):
        self.assertRegex(runner.BRIDGE_REVISION, r"^[0-9a-f]{40}$")
        self.assertEqual(runner.BRIDGE_CONTEXT,
                         "https://github.com/GovChat-NL/n8n-openai-bridge.git#" + runner.BRIDGE_REVISION)
        self.assertIn("COPY package.json package-lock.json ./", runner.BRIDGE_DOCKERFILE)
        self.assertIn("npm ci --omit=dev", runner.BRIDGE_DOCKERFILE)
        self.assertIn("COPY src/ ./src/", runner.BRIDGE_DOCKERFILE)
        self.assertIn("USER node", runner.BRIDGE_DOCKERFILE)
        self.assertNotIn(".env", runner.BRIDGE_DOCKERFILE)
        self.assertNotIn("COPY . ", runner.BRIDGE_DOCKERFILE)

    def test_public_snapshot_contains_tracked_statistics_builder_dependencies(self):
        names = ("docker-compose.manual-native-build.yml",
                 "scripts/openbesluitvorming-statistics-workflow.js",
                 "scripts/openbesluitvorming-tool-inputs.js",
                 "scripts/openbesluitvorming-search-dataset.js",
                 "scripts/openbesluitvorming-document-lookup.js",
                 "scripts/openbesluitvorming-search-performance.js",
                 "scripts/openbesluitvorming-filter-description.js",
                 "scripts/workflow-function-source.js")
        # The suite itself runs in an intentionally empty git repository. Supply
        # tracked metadata explicitly, as in the other snapshot unit tests.
        tracked = ("\0".join(("docker-compose.yml", *names)) + "\0").encode()
        with tempfile.TemporaryDirectory() as directory, patch.object(runner, "run"), patch.object(runner.subprocess, "check_output", return_value=tracked):
            destination = Path(directory)
            runner.snapshot(destination)
            for name in names:
                with self.subTest(name=name):
                    self.assertEqual((destination / name).read_bytes(), (ROOT / name).read_bytes())
                    self.assertNotIn(name, runner.NEW_FILES, "Helpers must come from tracked public source")

    def test_public_snapshot_contains_tracked_internal_deployment_templates(self):
        names = ("docker-compose.topdesk-company-graph.yml", "docker-compose.mcp-registry-file.yml")
        tracked = ("\0".join(("docker-compose.yml", *names)) + "\0").encode()
        with tempfile.TemporaryDirectory() as directory, patch.object(runner, "run"), patch.object(runner.subprocess, "check_output", return_value=tracked):
            destination = Path(directory)
            runner.snapshot(destination)
            for name in names:
                with self.subTest(name=name):
                    self.assertEqual((destination / name).read_bytes(), (ROOT / name).read_bytes())
                    self.assertNotIn(name, runner.NEW_FILES, "Templates must come from tracked public source")
            self.assertFalse(runner.public_path("docker-compose.internal.local.yml"))
            self.assertFalse(runner.public_path("security/private/obo-secret"))

    def test_public_snapshot_contains_reviewed_manual_source_without_private_docs(self):
        name = "docs/manual-content.json"
        tracked = ("docker-compose.yml\0" + name + "\0docs/private-contacts.json\0").encode()
        with tempfile.TemporaryDirectory() as directory, patch.object(runner, "run"), patch.object(runner.subprocess, "check_output", return_value=tracked):
            destination = Path(directory)
            runner.snapshot(destination)
            self.assertEqual((destination / name).read_bytes(), (ROOT / name).read_bytes())
            self.assertFalse((destination / "docs/private-contacts.json").exists())
        self.assertFalse(runner.public_path("docs/deployment-manual.json"))

    def test_obv_search_regressions_run_in_public_source_and_actual_n8n(self):
        source_tests = runner.node_tests(ROOT, runner.SOURCE_TEST_PATTERNS)
        self.assertIn("tests/agents/openbesluitvorming-document-lookup.test.js", source_tests)
        with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run"):
            runner.execute_suite(ROOT)
        commands = [call.args[0] for call in run.call_args_list]
        runtime = [command for command in commands if "tests/orchestrator/obv-tool-parameters.test.js" in command]
        self.assertEqual(len(runtime), 1)
        self.assertIn("docker.n8n.io/n8nio/n8n:2.25.7", runtime[0])
        self.assertEqual(runtime[0][runtime[0].index("--network") + 1], "none")
        self.assertNotIn("--env-file", runtime[0])

    def test_environment_drops_secrets_and_integration_settings(self):
        with patch.dict(os.environ, {"OPENID_CLIENT_SECRET": "sentinel", "NODE_OPTIONS": "bad",
                         "NODE_PATH": "/private", "GOVCHAT_DOCKER_TESTS": "1", "COMPOSE_FILE": ".env",
                         "PUBLIC_BASE_URL": "https://private.example", "DOCKER_HOST": "tcp://private.example"}):
            env = runner.clean_env()
        self.assertEqual(set(env), {"PATH", "LANG", "CI", "PYTHONDONTWRITEBYTECODE", "GOVCHAT_DOCKER_TESTS"})
        self.assertEqual(env["GOVCHAT_DOCKER_TESTS"], "0")

    def test_public_path_allowlist_excludes_private_and_local_paths(self):
        for name in (".env", ".env.production", "runtime/config.json", "overlay/data/token.json",
                     "services/admin-overlay/data/config.json", "overlay/publish/policy.json",
                     "overlay/private/config.json", "docker-compose.upgrade-test.local.yml",
                     "nginx/ingress.local.conf", "tests/node_modules/package.json", "../scripts/a.js",
                     "/scripts/a.js", "scripts/.env", "scripts/__pycache__/a.pyc"):
            with self.subTest(name=name):
                self.assertFalse(runner.public_path(name))
        for name in (".env.example", "docker-compose.yml", "scripts/librechat_release.py", "overlay/defaults/apps.json"):
            self.assertTrue(runner.public_path(name))

    def test_snapshot_copies_only_public_tracked_files_and_committed_override(self):
        with tempfile.TemporaryDirectory() as directory:
            root, dest = Path(directory) / "repo", Path(directory) / "snapshot"
            root.mkdir()
            dest.mkdir()
            compose = (ROOT / "docker-compose.yml").read_bytes()
            (root / "docker-compose.yml").write_bytes(compose)
            (root / ".env").write_text("PRIVATE_SENTINEL")
            (root / ".env.example").write_text("PUBLIC_FIXTURE")
            (root / "docker-compose.override.yml").write_text("LOCAL_SENTINEL")
            (root / "scripts").mkdir()
            (root / "scripts/untracked.js").write_text("UNTRACKED_SENTINEL")
            tracked = b"docker-compose.yml\0.env\0.env.example\0docker-compose.override.yml\0"
            with patch.object(runner, "NEW_FILES", set()), patch.object(runner, "run"), patch.object(runner.subprocess, "check_output", side_effect=[tracked, b"services: {}\n"]):
                runner.snapshot(dest, root)
            self.assertEqual((dest / "docker-compose.yml").read_bytes(), compose)
            self.assertEqual((dest / "docker-compose.override.yml").read_text(), "services: {}\n")
            self.assertFalse((dest / ".env").exists())
            self.assertFalse((dest / "scripts/untracked.js").exists())

    def test_snapshot_refuses_symlinks_and_missing_tracked_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root, dest = Path(directory) / "repo", Path(directory) / "snapshot"
            root.mkdir()
            dest.mkdir()
            (root / "scripts").mkdir()
            (root / "scripts/link.js").symlink_to("/nonexistent-private-file")
            for name in ("scripts/link.js", "scripts/missing.js"):
                with patch.object(runner, "NEW_FILES", set()), patch.object(runner.subprocess, "check_output", return_value=(name + "\0").encode()), self.assertRaises(ReleaseError):
                    runner.snapshot(dest, root)

    def test_n8n_pin_and_exact_overlay_mounts_derive_from_compose(self):
        text = (ROOT / "docker-compose.yml").read_text()
        image, mounts = runner.n8n_spec(text)
        self.assertEqual(image, "docker.n8n.io/n8nio/n8n:2.25.7")
        self.assertEqual(len(mounts), 4)
        self.assertIn(("scripts/n8n-orchestrator-tool-policy.js", "/opt/govchat/n8n-orchestrator-tool-policy.js"), mounts)
        for invalid in (text.replace("${N8N_VERSION:-2.25.7}", "latest"),
                        text.replace("./scripts/n8n-toolCalculator.patched.js:", "./scripts/missing.js:"),
                        text.replace("/opt/govchat/n8n-orchestrator-tool-policy.js:ro", "/tmp/policy.js:ro")):
            with self.assertRaises(ReleaseError):
                runner.n8n_spec(invalid)

    def test_container_commands_have_no_network_secrets_or_writable_source(self):
        args = runner.container_args(Path("/tmp/public-snapshot"), "example:image", ["node", "--test", "tests/a.test.js"])
        self.assertEqual(args[args.index("--network") + 1], "none")
        self.assertIn("type=bind,source=/tmp/public-snapshot,target=/repo,readonly", args)
        self.assertIn("CI=true", args)
        self.assertIn("NODE_PATH=/app/node_modules", args)
        self.assertNotIn("--env-file", args)
        self.assertNotIn("--publish", args)
        self.assertNotIn("--privileged", args)
        self.assertNotIn("/var/run/docker.sock", " ".join(args))

    def test_native_patch_group_uses_public_image_source_and_keeps_both_admin_groups(self):
        with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run"):
            runner.execute_suite(ROOT)
        commands = [call.args[0] for call in run.call_args_list]
        native = [command for command in commands if "GOVCHAT_TEST_LIBRECHAT_ROOT=/app" in command
                  and runner.PROJECT_NATIVE_IMAGE not in command
                  and runner.V090RC1_NATIVE_IMAGE not in command]
        self.assertEqual(len(native), 1)
        self.assertIn("MANUAL_NATIVE_SOURCE_ROOT=/app", native[0])
        self.assertIn("tests/manual/native-patch.test.js", native[0])
        self.assertIn("tests/manual/entrypoints-native.test.js", native[0])
        self.assertIn("tests/manual/invocation-authority.test.js", native[0])
        for command in commands:
            if "tests/manual/workflow.test.js" in command:
                self.assertNotIn("tests/manual/invocation-authority.test.js", command)
        self.assertEqual(native[0][native[0].index("--network") + 1], "none")
        self.assertTrue(any("tests/manual/workflow.test.js" in command and
                            "tests/versimpelaar/core.test.js" in command for command in commands))

    def test_opt_in_v089_route_reruns_release_aware_contracts_in_v089_image(self):
        with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run"):
            runner.execute_suite(ROOT)
        commands = [call.args[0] for call in run.call_args_list]
        v089 = [command for command in commands if "MANUAL_NATIVE_RELEASE=v0.8.9" in command]
        self.assertEqual(len(v089), 1)
        command = v089[0]
        self.assertIn(runner.PROJECT_NATIVE_IMAGE, command)
        self.assertIn("GOVCHAT_SETTINGS_CATALOG=/repo/scripts/settings-catalog.v0.8.9.json", command)
        self.assertIn("GOVCHAT_TEST_LIBRECHAT_ROOT=/app", command)
        self.assertEqual(command[command.index("--network") + 1], "none")
        for name in ["tests/manual/native-patch.test.js", "tests/manual/entrypoints-native.test.js",
                     "tests/settings-visibility.test.js", "tests/settings-visibility-runtime.test.js",
                     "tests/settings-catalog-generator.test.js"]:
            self.assertIn(name, command)
        # The default suite stays on the pinned v0.8.8 image without a release override.
        default = [c for c in commands if "tests/settings-visibility.test.js" in c and c is not command]
        self.assertTrue(default)
        for c in default:
            self.assertNotIn("MANUAL_NATIVE_RELEASE=v0.8.9", c)

    def test_opt_in_v090rc1_route_reruns_release_aware_contracts_in_its_own_image(self):
        with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run"):
            runner.execute_suite(ROOT)
        commands = [call.args[0] for call in run.call_args_list]
        self.assertIn(["docker", "pull", runner.V090RC1_NATIVE_IMAGE], commands)
        rc = [command for command in commands if "MANUAL_NATIVE_RELEASE=v0.9.0-rc1" in command]
        self.assertEqual(len(rc), 1)
        command = rc[0]
        self.assertIn(runner.V090RC1_NATIVE_IMAGE, command)
        self.assertIn("GOVCHAT_TEST_LIBRECHAT_ROOT=/app", command)
        self.assertEqual(command[command.index("--network") + 1], "none")
        for name in ["tests/manual/native-patch.test.js", "tests/manual/entrypoints-native.test.js",
                     "tests/librechat-tool-event-overlay.test.js"]:
            self.assertIn(name, command)
        # Settings visibility runs with the catalog reviewed for this release; the tests
        # written for the v0.8.8 and v0.8.9 settings screens stay with their own lanes.
        self.assertIn("tests/settings-visibility-v0.9.0-rc1.test.js", command)
        self.assertIn("tests/settings-catalog-generator.test.js", command)
        self.assertNotIn("tests/settings-visibility.test.js", command)
        self.assertIn("GOVCHAT_SETTINGS_CATALOG=/repo/scripts/settings-catalog.v0.9.0-rc1.json", command)
        projects = [c for c in commands if runner.V090RC1_NATIVE_IMAGE in c
                    and "tests/document-processing/project-context.test.cjs" in c]
        self.assertEqual(len(projects), 1)

    def test_docker_commands_use_temporary_empty_client_configuration(self):
        without_login = {k: v for k, v in os.environ.items() if k not in ("DOCKERHUB_USERNAME", "DOCKERHUB_TOKEN")}
        with tempfile.TemporaryDirectory() as directory, patch.object(runner.subprocess, "run") as execute, \
                patch.dict(os.environ, without_login, clear=True):
            runner.run(["docker", "image", "inspect", "example:image"], Path(directory))
            config = Path(directory) / ".regression-docker-config"
            self.assertTrue(config.is_dir())
            self.assertEqual(list(config.iterdir()), [])
            self.assertEqual(config.stat().st_mode & 0o777, 0o700)
            self.assertEqual(execute.call_args.kwargs["env"]["DOCKER_CONFIG"], str(config))

    def test_docker_hub_login_stays_outside_the_mounted_source(self):
        # CI sets a read-only Docker Hub token against the anonymous pull limit. The
        # snapshot is mounted into containers and used as build context, so the login
        # must live elsewhere, hold only Docker Hub and be readable by the owner only.
        import base64
        import json
        credentials = {"DOCKERHUB_USERNAME": "voorbeeld", "DOCKERHUB_TOKEN": "dckr_pat_verzonnen"}
        with tempfile.TemporaryDirectory() as directory, patch.object(runner.subprocess, "run") as execute, \
                patch.dict(os.environ, credentials), patch.object(runner, "_DOCKER_HUB_CONFIG", None):
            runner.run(["docker", "pull", "example:image"], Path(directory))
            config = Path(execute.call_args.kwargs["env"]["DOCKER_CONFIG"])
            try:
                self.assertFalse(config.is_relative_to(Path(directory)))
                self.assertFalse((Path(directory) / ".regression-docker-config").exists())
                self.assertEqual(config.stat().st_mode & 0o777, 0o700)
                self.assertEqual((config / "config.json").stat().st_mode & 0o777, 0o600)
                auths = json.loads((config / "config.json").read_text())["auths"]
                self.assertEqual(list(auths), ["https://index.docker.io/v1/"])
                self.assertEqual(base64.b64decode(auths["https://index.docker.io/v1/"]["auth"]).decode(),
                                 "voorbeeld:dckr_pat_verzonnen")
                self.assertNotIn("DOCKERHUB_TOKEN", execute.call_args.kwargs["env"])
                # Every docker command in one run shares the same login directory.
                runner.run(["docker", "image", "inspect", "example:image"], Path(directory))
                self.assertEqual(execute.call_args.kwargs["env"]["DOCKER_CONFIG"], str(config))
            finally:
                runner.shutil.rmtree(config, ignore_errors=True)

    def test_offline_never_runs_builds_or_pulls_containers(self):
        with patch.object(runner, "run") as run:
            runner.execute_suite(ROOT, offline=True)
        for call in run.call_args_list:
            args = list(map(str, call.args[0]))
            self.assertNotEqual(args[0], "docker")
            self.assertNotIn("run-image-loader-test.js", " ".join(args))

    def test_source_discovery_includes_commonjs_overlay_contracts_not_live_helpers(self):
        command = runner.node_tests(ROOT, runner.SOURCE_TEST_PATTERNS)
        self.assertIn("tests/overlay/launcher.test.cjs", command)
        self.assertNotIn("tests/overlay/versimpelaar-live-ui.cjs", command)
        self.assertNotIn("tests/overlay/versimpelaar-live-launcher.cjs", command)
        self.assertNotIn("tests/overlay/launcher-smoke.cjs", command)

    def test_full_suite_commands_use_unique_admin_image_and_isolated_python(self):
        with patch.object(runner, "run") as run, patch.object(runner.subprocess, "run") as cleanup:
            runner.execute_suite(ROOT)
        commands = [call.args[0] for call in run.call_args_list]
        self.assertTrue(any(command[-1] == "tests/orchestrator/run-document-smoke.js" for command in commands))
        builds = [command for command in commands if command[:2] == ["docker", "build"]]
        self.assertEqual(len(builds), 3)
        admin_image = next(command[3] for command in builds if command[3].startswith('govchat-regression-admin:'))
        bridge_image = next(command[3] for command in builds if command[3].startswith('govchat-regression-bridge:'))
        worker_image = next(command[3] for command in builds if command[3].startswith('govchat-regression-worker:'))
        admin_build = next(call for call in run.call_args_list if call.args[0] == builds[0])
        self.assertIn('RUN apk add --no-cache python3', admin_build.kwargs['input_text'])
        self.assertEqual(builds[0][-1], 'services/admin-overlay/admin')
        self.assertTrue(admin_image.startswith("govchat-regression-admin:"))
        self.assertTrue(bridge_image.startswith("govchat-regression-bridge:"))
        expected_bridge = ["docker", "build", "--tag", bridge_image, "--file", "-", runner.BRIDGE_CONTEXT]
        self.assertIn(expected_bridge, builds)
        bridge_build = next(call for call in run.call_args_list if call.args[0] == expected_bridge)
        self.assertEqual(bridge_build.kwargs["input_text"], runner.BRIDGE_DOCKERFILE)
        self.assertEqual(cleanup.call_args.args[0], ["docker", "image", "rm", admin_image, bridge_image, worker_image])
        worker_runs = [command for command in commands if command[:2] == ['docker', 'run'] and worker_image in command]
        self.assertEqual(len(worker_runs), 1)
        self.assertIn('test_pdf_pages.py', worker_runs[0])
        self.assertEqual(worker_runs[0][worker_runs[0].index('--network') + 1], 'none')
        self.assertIn(f'type=bind,source={ROOT},target=/repo,readonly', worker_runs[0])
        self.assertNotIn('--env-file', worker_runs[0])
        library_runs = [command for command in commands if command[:2] == ['docker', 'run']
                        and 'tests/document-library-admin-ui.test.cjs' in command]
        self.assertEqual(len(library_runs), 1, "Library tests must survive the worker-suite integration")
        self.assertIn(admin_image, library_runs[0])
        for name in runner.node_tests(ROOT, runner.LIBRARY_ADMIN_TEST_PATTERNS)[3:]:
            self.assertIn(name, library_runs[0])
        topdesk_runs = [command for command in commands if command[:2] == ['docker', 'run']
                        and 'tests/agents/topdesk-ingest-observability.test.cjs' in command]
        self.assertEqual(len(topdesk_runs), 1, "Native TOPdesk observability must remain selected")
        self.assertIn('docker.n8n.io/n8nio/n8n:2.25.7', topdesk_runs[0])
        bridge_runs = [command for command in commands if command[:2] == ["docker", "run"] and bridge_image in command]
        self.assertEqual(len(bridge_runs), 2, "Bridge preflight and tests must both run")
        self.assertIn("/app/src/n8nClient.js", bridge_runs[0][-1])
        self.assertIn("patchSource", bridge_runs[0][-1])
        self.assertEqual(bridge_runs[1][-3:], ["tests/n8n-bridge-manual-context.test.js",
                                               "tests/n8n-bridge-tool-events.test.js", "tests/project-context.test.js"])
        for command in bridge_runs:
            self.assertEqual(command[command.index("--network") + 1], "none")
            self.assertIn(f"type=bind,source={ROOT},target=/repo,readonly", command)
            self.assertNotIn("--env-file", command)
        for command in commands:
            if command[:2] == ["docker", "run"] and "tests/n8n-bridge-tool-events.test.js" in command:
                self.assertIn(bridge_image, command)
        python_call = run.call_args_list[-1]
        self.assertEqual(python_call.args[2]["GOVCHAT_DOCKER_TESTS"], "1")
        for command in commands:
            self.assertNotIn("up", command)
            self.assertNotIn(".env", command)

    def test_build_failure_still_cleans_only_unique_test_image(self):
        for prefix in ("govchat-regression-admin:", "govchat-regression-bridge:", "govchat-regression-worker:"):
            with self.subTest(prefix=prefix):
                def fail_build(args, *unused, **kwargs):
                    if args[:2] == ["docker", "build"] and args[3].startswith(prefix):
                        raise runner.subprocess.CalledProcessError(1, args)
                with patch.object(runner, "run", side_effect=fail_build), patch.object(runner.subprocess, "run") as cleanup, self.assertRaises(runner.subprocess.CalledProcessError):
                    runner.execute_suite(ROOT)
                self.assertEqual(cleanup.call_args.args[0][:3], ["docker", "image", "rm"])
                self.assertTrue(cleanup.call_args.args[0][3].startswith("govchat-regression-admin:"))
                self.assertTrue(cleanup.call_args.args[0][4].startswith("govchat-regression-bridge:"))
                self.assertTrue(cleanup.call_args.args[0][5].startswith("govchat-regression-worker:"))

    def test_bridge_test_failure_is_fatal_and_cleans_test_images(self):
        def fail_test(args, *unused, **kwargs):
            if args[:2] == ["docker", "run"] and "tests/n8n-bridge-tool-events.test.js" in args:
                raise runner.subprocess.CalledProcessError(1, args)
        with patch.object(runner, "run", side_effect=fail_test), patch.object(runner.subprocess, "run") as cleanup, self.assertRaises(runner.subprocess.CalledProcessError):
            runner.execute_suite(ROOT)
        self.assertEqual(cleanup.call_args.args[0][:3], ["docker", "image", "rm"])
        self.assertEqual(len(cleanup.call_args.args[0]), 6)


if __name__ == "__main__":
    unittest.main()
