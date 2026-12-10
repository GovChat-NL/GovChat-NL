"""Networkless controller integration. No live grants, pins, journals or services.

The synthetic root dependency tests denial propagation, NOT grant verification.
The current broker has no OBV-only grant/revalidation contract to exercise.
"""
import concurrent.futures
import contextlib
import datetime as dt
import functools
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'services/openbesluitvorming-nightly'
sys.path[:0] = [str(SOURCE), str(ROOT / 'services/openbesluitvorming-ingest')]
import host_runtime as host
from worker import bounded_setting


def controller():
    spec = importlib.util.spec_from_file_location('synthetic_host_controller', SOURCE / 'controller.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Tests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.c = controller()
        self.ledger = self.c.Ledger(Path(self.temp.name) / 'jobs.sqlite')
        self.instant = dt.datetime.fromisoformat('2026-12-02T01:00:00+00:00')
        self.events = []
        self.root = MagicMock(return_value={'allowed': True})
        # Assert a REAL capacity-contract label, rather than accepting any label.
        self.capacity = MagicMock(side_effect=lambda label: self.assertEqual(label, 'preclaim'))
        self.guard = host.install(self.c.__dict__, root_call=self.root,
                                  boundary=self.capacity, emit=self.events.append)
        self.addCleanup(patch.stopall)
        patch('socket.socket', side_effect=AssertionError('network_forbidden')).start()

    def deny(self):
        self.root.side_effect = RuntimeError('PRIVATE_FAKE_EXCEPTION')

    def test_dependency_denial_after_adapter_restart_is_not_cached(self):
        self.guard.check('claim')
        self.deny()  # Synthetic upstream denial after an earlier positive result.
        again = controller()
        restarted = host.install(again.__dict__, root_call=self.root,
                                 boundary=self.capacity, emit=self.events.append)
        restarted.started()
        with self.assertRaises(host.AdmissionDenied):
            restarted.check('claim')
        self.assertEqual(self.events[0], {'event': 'obv_host_adapter_started', 'authorization_restored': False})
        self.assertEqual([call.args for call in self.root.call_args_list], [('gate',), ('gate',)])
        self.assertTrue(all(call.kwargs == {'scope': ''} for call in self.root.call_args_list))

    def test_upstream_exceptions_are_propagated_as_denials(self):
        # Generic dependency exceptions do not test authentic grants or pins.
        for fault in ('unavailable', 'denied'):
            with self.subTest(fault=fault):
                self.root.side_effect = RuntimeError(fault)
                with self.assertRaises(host.AdmissionDenied):
                    self.ledger.claim('openbesluitvorming', 'fixture', self.instant)
        self.assertEqual(self.ledger.snapshot(), [])
        self.capacity.assert_not_called()
        self.assertEqual(self.guard.snapshot()['denials']['claim'], 2)

    def test_nonboolean_or_missing_allow_fails_closed(self):
        for result in (None, {}, {'allowed': False}, {'allowed': 1}, {'allowed': 'true'}):
            with self.subTest(result=result):
                self.root.return_value = result
                with self.assertRaises(host.AdmissionDenied):
                    self.guard.check('claim')

    def test_current_capacity_denial_after_gate_blocks_claim(self):
        self.capacity.side_effect = RuntimeError('PRIVATE_CAPACITY')
        with self.assertRaises(host.AdmissionDenied):
            self.ledger.claim('openbesluitvorming', 'fixture', self.instant)
        self.assertEqual(self.ledger.snapshot(), [])

    def test_topdesk_routes_and_claims_are_not_modified(self):
        self.deny()
        self.assertTrue(self.ledger.claim('topdesk', 'fixture', self.instant)['claimed'])
        self.root.assert_not_called()
        for path in ('/claim/topdesk', '/start/topdesk', '/observe/topdesk', '/finish/topdesk'):
            request = self.request(path, authenticated=False)
            self.c.Handler.do_POST(request)
            self.assertEqual(request.replies[0][0], 401)
        self.root.assert_not_called()

    def request(self, path='/start/openbesluitvorming', authenticated=True):
        request = object.__new__(self.c.Handler)
        request.path = path
        request.authorized = lambda: authenticated
        request.replies = []
        request.reply = lambda code, body: request.replies.append((code, body))
        request.server = types.SimpleNamespace(ledger=self.ledger, state=self.temp.name)
        request.headers = MagicMock()
        request.headers.get_all.return_value = ['19']
        request.headers.get.return_value = None
        request.rfile = io.BytesIO(b'{"owner":"fixture"}')
        return request

    def test_authenticated_dispatch_denial_precedes_job_or_worker(self):
        self.deny()
        request = self.request()
        self.c.Handler.do_POST(request)
        self.assertEqual(request.replies, [(503, {'error': 'parent_mutation_admission_pending'})])
        self.assertTrue(request.close_connection)
        self.assertEqual(self.ledger.snapshot(), [])

    def test_unauthenticated_dispatch_does_not_probe_host(self):
        request = self.request(authenticated=False)
        self.c.Handler.do_POST(request)
        self.assertEqual(request.replies, [(401, {'error': 'unauthorized'})])
        self.root.assert_not_called()

    def worker(self, claim):
        worker = MagicMock()
        worker.catalog = None
        before = {'snapshot_complete': True, 'refresh_phase': 'complete', 'counts': {}}
        worker.execute.return_value = {'runs': [dict(before, complete=True)]}
        module = types.SimpleNamespace(Worker=MagicMock(return_value=worker),
                                       lock=lambda _: contextlib.nullcontext(), bounded_setting=bounded_setting)
        with patch.dict(sys.modules, {'worker': module}), patch.object(self.c, 'checkpoint', return_value=before), \
             patch('observation.begin'), patch('observation.finish', return_value=None), \
             contextlib.redirect_stdout(io.StringIO()):
            self.c.run_worker(self.ledger, claim, self.temp.name)
        return worker, module

    def test_actual_dispatch_to_worker_wiring_and_fixed_bounds(self):
        request = self.request()
        # The real Handler/ledger and thread arguments are used, no HTTP/socket.
        with patch.object(self.c, 'checkpoint'), patch.object(self.c, 'due', return_value=True), \
             patch.object(self.c.threading, 'Thread') as thread:
            self.c.Handler.do_POST(request)
        self.assertEqual(request.replies[0][0], 200)
        thread.return_value.start.assert_called_once()
        target = thread.call_args.kwargs['target']
        with patch.object(self.c, 'run_worker') as dispatched:
            target()
        ledger, claim, state = dispatched.call_args.args
        self.assertIs(ledger, self.ledger)
        self.assertEqual(state, self.temp.name)
        with patch.dict(os.environ, {'OBV_NIGHTLY_MAX_DOCUMENTS': '10000', 'OBV_NIGHTLY_MAX_PAGES': '2000',
                                     'OBV_NIGHTLY_PAGE_SIZE': '100', 'OBV_WORKERS': '4'}, clear=True):
            worker, _ = self.worker(claim)
        worker.execute.assert_called_once_with(self.c.RUN_ID, 1, 1, 100, True, 1,
                                               inventory_seconds=300, processing_seconds=1800)
        self.assertEqual(self.root.call_count, 5)  # dispatch, claim, start, refresh, execute

    def test_denial_between_claim_and_worker_does_not_construct_worker(self):
        claim = self.ledger.claim('openbesluitvorming', 'fixture', self.instant)
        self.deny()
        worker, module = self.worker(claim)
        module.Worker.assert_not_called()
        worker.execute.assert_not_called()
        self.assertEqual(self.ledger.snapshot()[0]['status'], 'error')

    def test_invalid_host_bounds_deny_before_worker_or_refresh(self):
        for day, (name, value) in enumerate((('OBV_NIGHTLY_PAGE_SIZE', '101'),
                                            ('OBV_NIGHTLY_MAX_PAGES', '0'),
                                            ('OBV_NIGHTLY_MAX_DOCUMENTS', '-1'),
                                            ('OBV_WORKERS', '5'),
                                            ('OBV_NIGHTLY_INVENTORY_SECONDS', 'invalid'))):
            with self.subTest(name=name):
                claim = self.ledger.claim('openbesluitvorming', 'fixture', self.instant + dt.timedelta(days=day))
                with patch.dict(os.environ, {name: value}, clear=True):
                    worker, module = self.worker(claim)
                module.Worker.assert_not_called()
                worker.refresh.assert_not_called()
                worker.execute.assert_not_called()

    def test_denial_before_refresh_or_execute_stops_new_work_and_closes_db(self):
        for phase in ('refresh', 'execute'):
            with self.subTest(phase=phase):
                self.root.side_effect = None
                day = self.instant + dt.timedelta(days=1 if phase == 'execute' else 0)
                claim = self.ledger.claim('openbesluitvorming', 'fixture', day)
                self.root.side_effect = [{'allowed': True}] * (1 if phase == 'refresh' else 2) + [RuntimeError('revoked')]
                worker, _ = self.worker(claim)
                worker.execute.assert_not_called()
                self.assertEqual(worker.refresh.call_count, 0 if phase == 'refresh' else 1)
                worker.db.close.assert_called_once()

    def test_concurrent_claims_preserve_existing_atomic_ledger_uniqueness(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda owner: self.ledger.claim('openbesluitvorming', str(owner), self.instant), range(8)))
        self.assertEqual(sum(result['claimed'] for result in results), 1)
        self.deny()
        with self.assertRaises(host.AdmissionDenied):
            self.ledger.claim('openbesluitvorming', 'late', self.instant)
        self.assertEqual(len(self.ledger.snapshot()), 1)

    def test_bounded_private_safe_observability_under_races_and_sink_failure(self):
        self.deny()
        def rejected(_):
            with self.assertRaises(host.AdmissionDenied):
                self.guard.check('claim')
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(rejected, range(32)))
        self.assertEqual(len(self.events), 1)
        self.assertEqual(self.guard.snapshot()['denials']['claim'], 32)
        self.assertNotIn('PRIVATE', json.dumps(self.events))
        self.guard._denials['claim'] = host.MAX_COUNT
        rejected(0)
        self.assertEqual(self.guard.snapshot()['denials']['claim'], host.MAX_COUNT)
        broken = host.Guard(self.root, self.capacity, MagicMock(side_effect=RuntimeError('sink')))
        with self.assertRaises(host.AdmissionDenied):
            broken.check('claim')

    def test_adapter_does_not_mint_permits_or_write_outcomes_receipts(self):
        # Existing durable unknown/no-replay and after-denial receipts remain
        # broker responsibilities: no sent/admit/outcome/receipt action here.
        for phase in host.BOUNDARIES:
            self.guard.check(phase)
        self.assertEqual({call.args[0] for call in self.root.call_args_list}, {'gate'})
        with self.assertRaises(RuntimeError):
            host.install(self.c.__dict__, root_call=self.root, boundary=self.capacity)

    def test_image_contains_host_adapter(self):
        self.assertIn('openbesluitvorming-nightly/host_runtime.py /app/host_runtime.py',
                      (SOURCE / 'Dockerfile').read_text())

    def test_preexisting_runtime_guards_are_not_replaced_or_bypassed(self):
        module = controller()
        prior_post = MagicMock(side_effect=lambda request: request.reply(503, {'error': 'existing_host_denial'}))
        prior_claim = MagicMock(side_effect=RuntimeError('existing_host_denial'))
        prior_main = MagicMock()
        module.Handler.do_POST, module.Ledger.claim, module.main = prior_post, prior_claim, prior_main
        host.install(module.__dict__, root_call=self.root, boundary=self.capacity, emit=self.events.append)
        request = self.request()
        module.Handler.do_POST(request)
        self.assertEqual(request.replies, [(503, {'error': 'existing_host_denial'})])
        with self.assertRaises(RuntimeError):
            module.Ledger.claim(self.ledger, 'openbesluitvorming', 'fixture', self.instant)
        module.main()
        prior_post.assert_called_once_with(request)
        prior_claim.assert_called_once()
        prior_main.assert_called_once()

    def test_real_worker_inventory_and_processing_remain_bounded(self):
        from test_openbesluitvorming_ingest import obv, FakeHttp, Encoder
        import sqlite3
        http = FakeHttp()
        records = [{'entity_id': 'meeting:synthetic:' + str(i).zfill(3), 'entity_type': 'Meeting',
                    'source_key': obv.SOURCE, 'op': 'upsert', 'payload': {'name': 'Synthetic meeting'}}
                   for i in range(100)]
        http.snapshot = ('\n'.join(json.dumps(record) for record in records).encode(),
                         {'X-Has-More': 'true', 'X-Next-Cursor': records[-1]['entity_id'],
                          'X-Changes-Cursor': 'synthetic'})
        worker = obv.Worker(self.temp.name, http, Encoder())
        worker.fresh(self.c.RUN_ID, self.c.COLLECTION)
        worker.catalog.close()
        worker.db.close()
        claim = self.ledger.claim('openbesluitvorming', 'fixture', self.instant)
        module = types.SimpleNamespace(Worker=lambda state: obv.Worker(state, http, Encoder()),
                                       lock=obv.lock, bounded_setting=obv.bounded_setting)
        with patch.dict(sys.modules, {'worker': module}), contextlib.redirect_stdout(io.StringIO()):
            self.c.run_worker(self.ledger, claim, self.temp.name)
        # One inventory page with has-more must not masquerade as a doc update.
        summary = json.loads(self.ledger.snapshot()[0]['summary'])
        self.assertEqual(summary['session']['processed'], 0)
        self.assertEqual(summary['session']['performance']['workers'], 1)
        self.assertEqual(self.ledger.snapshot()[0]['status'], 'incomplete')
        with sqlite3.connect(Path(self.temp.name) / 'ingest.sqlite') as db:
            self.assertEqual(db.execute('SELECT pages FROM runs').fetchone()[0], 1)
        requests = [url for url, _, _ in http.calls if '/export/snapshot?' in url]
        self.assertEqual(len(requests), 1)
        self.assertIn('limit=100', requests[0])

    def test_real_worker_with_pending_documents_processes_at_most_one(self):
        from test_openbesluitvorming_ingest import obv, FakeHttp, Encoder
        http = FakeHttp()
        worker = obv.Worker(self.temp.name, http, Encoder())
        worker.fresh(self.c.RUN_ID, self.c.COLLECTION)
        worker.page(worker.run_info(self.c.RUN_ID), 100)
        with worker.db:
            worker.db.execute('UPDATE runs SET snapshot_complete=1')
        worker.catalog.close()
        worker.db.close()
        claim = self.ledger.claim('openbesluitvorming', 'fixture', self.instant)
        module = types.SimpleNamespace(Worker=lambda state: obv.Worker(state, http, Encoder()),
                                       lock=obv.lock, bounded_setting=obv.bounded_setting)
        # Resume existing apply phase, not a fresh inventory generation.
        before = self.c.checkpoint(self.temp.name)
        before['refresh_phase'] = 'inventory'
        with patch.dict(sys.modules, {'worker': module}), patch.object(self.c, 'checkpoint', return_value=before), \
             contextlib.redirect_stdout(io.StringIO()):
            self.c.run_worker(self.ledger, claim, self.temp.name)
        summary = json.loads(self.ledger.snapshot()[0]['summary'])
        self.assertEqual(summary['session']['processed'], 1)
        self.assertEqual(summary['session']['performance']['workers'], 1)
        self.assertEqual(summary['session']['performance']['peak_inflight'], 1)


class CompatibilityTests(unittest.TestCase):
    def assert_rejected_without_mutation(self, worker):
        module = controller()
        module.run_worker = worker
        before = (module.Ledger.claim, module.Handler.do_POST, module.run_worker, module.main)
        root, capacity, emit = MagicMock(), MagicMock(), MagicMock()
        with self.assertRaisesRegex(RuntimeError, '^host_worker_interface_incompatible$'):
            host.install(module.__dict__, root_call=root, boundary=capacity, emit=emit)
        self.assertEqual(before, (module.Ledger.claim, module.Handler.do_POST, module.run_worker, module.main))
        self.assertNotIn('_obv_host_guard', module.__dict__)
        root.assert_not_called()
        capacity.assert_not_called()
        emit.assert_not_called()

    def test_legacy_three_argument_interface_rejected(self):
        def legacy(ledger, claim, state):
            raise AssertionError('worker_must_not_execute')
        self.assert_rejected_without_mutation(legacy)

    def test_unknown_kwargs_and_callable_rejected(self):
        def unknown(ledger, claim, state, **kwargs):
            raise AssertionError('worker_must_not_execute')
        self.assert_rejected_without_mutation(unknown)
        self.assert_rejected_without_mutation(MagicMock())

    def test_markers_and_advertised_signature_cannot_hide_legacy_code(self):
        import inspect
        def legacy(ledger, claim, state):
            pass
        legacy.__signature__ = inspect.signature(controller().run_worker)
        legacy.host_bounded = True
        legacy.before_work = True
        self.assert_rejected_without_mutation(legacy)

    def test_forwarding_wrapper_cannot_hide_incompatible_underlying_worker(self):
        def legacy(ledger, claim, state):
            pass
        @functools.wraps(legacy)
        def wrapper(ledger, claim, state, *, before_work=None, host_bounded=False):
            return legacy(ledger, claim, state)
        self.assert_rejected_without_mutation(wrapper)

    def test_missing_hook_required_extra_argument_and_cycle_rejected(self):
        def missing(ledger, claim, state, *, before_work=None):
            pass
        def extra(ledger, claim, state, required, *, before_work=None, host_bounded=False):
            pass
        valid = controller().run_worker
        valid.__wrapped__ = valid
        for worker in (missing, extra, valid):
            self.assert_rejected_without_mutation(worker)

    def test_explicit_compatible_wrappers_accepted(self):
        original = controller().run_worker
        @functools.wraps(original)
        def wrapper(ledger, claim, state, *, before_work=None, host_bounded=False):
            return original(ledger, claim, state, before_work=before_work, host_bounded=host_bounded)
        host.validate_worker(wrapper)


class DispatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.c = controller()  # Standalone, no adapter dependency.
        self.ledger = self.c.Ledger(Path(self.temp.name) / 'jobs.sqlite')
        self.instant = dt.datetime.fromisoformat('2026-12-02T01:00:00+00:00')
        self.claim = self.ledger.claim('openbesluitvorming', 'fixture', self.instant)

    def assert_dispatch_error(self):
        row = self.ledger.snapshot()[0]
        self.assertEqual(row['status'], 'error')
        self.assertIsNotNone(row['ended_at'])
        self.assertEqual(json.loads(row['summary']),
                         {'complete': False, 'error_code': 'worker_dispatch_not_started'})
        self.assertFalse(self.ledger.claim('openbesluitvorming', 'other', self.instant)['claimed'])

    def test_thread_construction_failure_accounts_claim(self):
        with patch.object(self.c.threading, 'Thread', side_effect=RuntimeError('PRIVATE')), \
             patch.object(self.c, 'run_worker') as worker:
            self.assertFalse(self.c.dispatch_worker(self.ledger, self.claim, self.temp.name))
        worker.assert_not_called()
        self.assert_dispatch_error()

    def test_thread_start_failure_cancels_late_target_and_releases_barrier(self):
        with patch.object(self.c.threading, 'Thread') as thread, patch.object(self.c, 'run_worker') as worker:
            thread.return_value.start.side_effect = RuntimeError('PRIVATE')
            self.assertFalse(self.c.dispatch_worker(self.ledger, self.claim, self.temp.name))
            # A start exception can occur after OS thread creation. Late entry
            # must return without work, not deadlock or overwrite error status.
            thread.call_args.kwargs['target']()
            thread.call_args.kwargs['target']()
        worker.assert_not_called()
        self.assert_dispatch_error()

    def test_already_entered_worker_retains_claim_on_start_exception(self):
        with patch.object(self.c.threading, 'Thread') as thread, patch.object(self.c, 'run_worker') as worker:
            def started_then_failed():
                thread.call_args.kwargs['target']()
                raise RuntimeError('PRIVATE')
            thread.return_value.start.side_effect = started_then_failed
            self.assertFalse(self.c.dispatch_worker(self.ledger, self.claim, self.temp.name))
        worker.assert_called_once_with(self.ledger, self.claim, self.temp.name)
        self.assertEqual(self.ledger.snapshot()[0]['status'], 'running')

    def test_finished_worker_is_not_overwritten_on_start_exception(self):
        with patch.object(self.c.threading, 'Thread') as thread, patch.object(self.c, 'run_worker') as worker:
            worker.side_effect = lambda *_: self.ledger.finish('openbesluitvorming', self.claim['day'], 'fixture', 'incomplete', {'complete': False})
            def started_then_failed():
                thread.call_args.kwargs['target']()
                raise RuntimeError('PRIVATE')
            thread.return_value.start.side_effect = started_then_failed
            self.assertFalse(self.c.dispatch_worker(self.ledger, self.claim, self.temp.name))
        self.assertEqual(self.ledger.snapshot()[0]['status'], 'incomplete')

    def test_other_owner_observed_and_terminal_claims_untouched(self):
        self.assertFalse(self.ledger.fail_dispatch(dict(self.claim, source='topdesk')))
        self.assertFalse(self.ledger.fail_dispatch(dict(self.claim, claimed=False)))
        self.assertFalse(self.ledger.fail_dispatch(dict(self.claim, owner='other')))
        self.ledger.observe(self.claim, 'synthetic-observation')
        self.assertFalse(self.ledger.fail_dispatch(self.claim))
        self.ledger.finish('openbesluitvorming', self.claim['day'], 'fixture', 'incomplete')
        self.assertFalse(self.ledger.fail_dispatch(self.claim))
        self.assertEqual(self.ledger.snapshot()[0]['status'], 'incomplete')

    def test_real_thread_entered_before_start_exception_is_preserved(self):
        real_thread = threading.Thread
        entered, release = threading.Event(), threading.Event()
        threads = []
        def work(*_):
            entered.set()
            if not release.wait(2):
                return
            self.ledger.finish('openbesluitvorming', self.claim['day'], 'fixture', 'incomplete')
        class StartThenRaise(real_thread):
            def start(thread):
                threads.append(thread)
                super().start()
                if not entered.wait(2):
                    raise AssertionError('worker_entry_timeout')
                raise RuntimeError('synthetic_start_failure')
        try:
            with patch.object(self.c.threading, 'Thread', StartThenRaise), patch.object(self.c, 'run_worker', side_effect=work):
                self.assertFalse(self.c.dispatch_worker(self.ledger, self.claim, self.temp.name))
                self.assertTrue(entered.is_set())
                self.assertEqual(self.ledger.snapshot()[0]['status'], 'running')
        finally:
            release.set()
            for thread in threads:
                thread.join(2)
                self.assertFalse(thread.is_alive())
        self.assertEqual(self.ledger.snapshot()[0]['status'], 'incomplete')

    def test_real_thread_late_entry_after_start_failure_is_cancelled(self):
        real_thread = threading.Thread
        release = threading.Event()
        threads = []
        class LateThenRaise(real_thread):
            def run(thread):
                if release.wait(2):
                    super().run()
            def start(thread):
                threads.append(thread)
                super().start()
                raise RuntimeError('synthetic_start_failure')
        with patch.object(self.c.threading, 'Thread', LateThenRaise), patch.object(self.c, 'run_worker') as worker:
            try:
                self.assertFalse(self.c.dispatch_worker(self.ledger, self.claim, self.temp.name))
                self.assert_dispatch_error()
            finally:
                release.set()
                for thread in threads:
                    thread.join(2)
                    self.assertFalse(thread.is_alive())
            worker.assert_not_called()

    def test_observation_and_dispatch_accounting_race_is_atomic(self):
        barrier = threading.Barrier(2)
        def observe():
            barrier.wait(timeout=2)
            try:
                self.ledger.observe(self.claim, 'synthetic-observation')
                return True
            except ValueError:
                return False
        def fail():
            barrier.wait(timeout=2)
            return self.ledger.fail_dispatch(self.claim)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            observation, accounting = pool.submit(observe), pool.submit(fail)
            observed, failed = observation.result(3), accounting.result(3)
        self.assertNotEqual(observed, failed)
        row = self.ledger.snapshot()[0]
        self.assertEqual(row['status'], 'running' if observed else 'error')
        self.assertEqual(row['observation_id'], 'synthetic-observation' if observed else None)

    def test_accounting_failure_conservatively_retains_claim(self):
        with patch.object(self.c.threading, 'Thread', side_effect=RuntimeError('PRIVATE')), \
             patch.object(self.ledger, 'fail_dispatch', side_effect=RuntimeError('PRIVATE')):
            self.assertFalse(self.c.dispatch_worker(self.ledger, self.claim, self.temp.name))
        self.assertEqual(self.ledger.snapshot()[0]['status'], 'running')

    def test_concurrent_accounting_only_one_update_and_db_lock_released(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.ledger.fail_dispatch(self.claim), range(8)))
        self.assertEqual(results.count(True), 1)
        self.assert_dispatch_error()
        next_claim = self.ledger.claim('openbesluitvorming', 'other', self.instant + dt.timedelta(days=1))
        self.assertTrue(next_claim['claimed'])

    def test_handler_returns_503_not_fake_success_and_duplicate_does_not_dispatch(self):
        request = object.__new__(self.c.Handler)
        request.path = '/start/openbesluitvorming'
        request.authorized = lambda: True
        request.server = types.SimpleNamespace(ledger=self.ledger, state=self.temp.name)
        request.headers = MagicMock()
        request.headers.get_all.return_value = ['19']
        request.headers.get.return_value = None
        replies = []
        request.reply = lambda code, body: replies.append((code, body))
        # Use the next scheduled day, leaving the existing claim terminal.
        self.ledger.finish('openbesluitvorming', self.claim['day'], 'fixture', 'incomplete')
        real_claim = self.ledger.claim
        with patch.object(self.c, 'checkpoint'), \
             patch.object(self.ledger, 'claim', side_effect=lambda source, owner, _: real_claim(source, owner, self.instant + dt.timedelta(days=1))), \
             patch.object(self.c.threading, 'Thread', side_effect=ValueError('PRIVATE')) as thread:
            request.rfile = io.BytesIO(b'{"owner":"fixture"}')
            self.c.Handler.do_POST(request)
            self.assertEqual(replies, [(503, {'error': 'controller_unavailable'})])
            request.rfile = io.BytesIO(b'{"owner":"fixture"}')
            self.c.Handler.do_POST(request)
        thread.assert_called_once()
        self.assertEqual(replies[-1][0], 200)
        self.assertFalse(replies[-1][1]['claimed'])
        self.assertEqual(replies[-1][1]['status'], 'error')


if __name__ == '__main__':
    unittest.main()
