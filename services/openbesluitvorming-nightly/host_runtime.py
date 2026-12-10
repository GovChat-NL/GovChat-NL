"""Additive OBV host guard, not a grant issuer or a broker authorization path.

Install after the existing runtime_controller.install(globals()). Dependencies
are the existing authenticated root_client.call and capacity_guard.boundary.
No credentials, deployment paths, identity pins or production state live here.
"""
import functools
import inspect
import json
import threading
import types

SOURCE = 'openbesluitvorming'
BOUNDARIES = ('dispatch', 'claim', 'worker_start', 'refresh', 'execute')
MAX_COUNT = 2**31 - 1


class AdmissionDenied(RuntimeError):
    """Deliberately excludes the upstream exception and its potentially private data."""


class Guard:
    def __init__(self, root_call, boundary, emit):
        self._root_call, self._boundary, self._emit = root_call, boundary, emit
        self._lock = threading.Lock()
        self._denials = dict.fromkeys(BOUNDARIES, 0)

    def started(self):
        self._publish({'event': 'obv_host_adapter_started', 'authorization_restored': False})

    def _publish(self, event):
        # Observability cannot turn an allowed/denied admission into a different
        # decision. Only fixed-schema events are passed to the sink.
        try:
            self._emit(event)
        except Exception:
            pass

    def snapshot(self):
        with self._lock:
            return {'source': SOURCE, 'denials': dict(self._denials)}

    def check(self, phase):
        if phase not in BOUNDARIES:
            raise AdmissionDenied('invalid_boundary')
        try:
            # Exact existing contract. An OBV label is NOT an authorization
            # scope: never substitute it for the broker's global empty scope.
            # No positive admission is cached across requests or restarts.
            result = self._root_call('gate', scope='')
            if not isinstance(result, dict) or result.get('allowed') is not True:
                raise AdmissionDenied('admission_denied')
            # The existing capacity contract has no prebatch boundary. Reuse
            # its non-mutation preclaim check; do not mint a mutation receipt.
            self._boundary('preclaim')
        except Exception:
            with self._lock:
                first = self._denials[phase] == 0
                self._denials[phase] = min(MAX_COUNT, self._denials[phase] + 1)
            # At most one denial log per fixed boundary per process. No owner,
            # request ID, URL, cursor, document ID, token or exception details.
            if first:
                self._publish({'event': 'obv_host_admission_denied', 'source': SOURCE,
                               'boundary': phase, 'reason': 'host_admission_unavailable'})
            raise AdmissionDenied('host_admission_unavailable') from None


def validate_worker(worker):
    """Check executable interfaces, not markers, __signature__ or **kwargs.

    Every Python wrapper must explicitly accept hooks. Calling compatibility
    alone does not establish host behavior or authorization.
    """
    seen = set()
    while True:
        if not inspect.isfunction(worker) or id(worker) in seen:
            raise RuntimeError('host_worker_interface_incompatible')
        seen.add(id(worker))
        probe = types.FunctionType(worker.__code__, worker.__globals__,
                                   argdefs=worker.__defaults__, closure=worker.__closure__)
        probe.__kwdefaults__ = worker.__kwdefaults__
        signature = inspect.signature(probe, follow_wrapped=False)
        for name in ('before_work', 'host_bounded'):
            parameter = signature.parameters.get(name)
            if parameter is None or parameter.kind not in (
                    inspect.Parameter.KEYWORD_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD):
                raise RuntimeError('host_worker_interface_incompatible')
        try:
            signature.bind(None, None, None, before_work=None, host_bounded=True)
        except TypeError:
            raise RuntimeError('host_worker_interface_incompatible') from None
        if not hasattr(worker, '__wrapped__'):
            return
        worker = worker.__wrapped__


def install(ns, *, root_call, boundary, emit=None):
    """Wire the actual controller; retain all previously installed host guards.

    This is defense in depth on the EXISTING global admission path. It cannot
    resume a disarmed broker and is not sufficient for OBV-only authorization.
    """
    if ns.get('_obv_host_guard') is not None:
        raise RuntimeError('host_guard_already_installed')
    ledger, handler = ns['Ledger'], ns['Handler']
    original_claim, original_post = ledger.claim, handler.do_POST
    original_worker, original_main = ns['run_worker'], ns['main']
    # Reject legacy/unknown workers before wrappers, gate calls or claims.
    validate_worker(original_worker)
    if not callable(root_call) or not callable(boundary):
        raise TypeError('host_dependencies_required')
    if emit is None:
        emit = lambda event: print(json.dumps(event, separators=(',', ':')), flush=True)
    guard = Guard(root_call, boundary, emit)

    @functools.wraps(original_claim)
    def claim(self, source, owner, instant):
        if source == SOURCE:
            guard.check('claim')
        return original_claim(self, source, owner, instant)

    @functools.wraps(original_post)
    def post(self):
        # TOPdesk and unauthenticated handling stay entirely with the existing
        # host/runtime handler. This wrapper grants no additional capability.
        if self.path == '/start/openbesluitvorming' and self.authorized():
            try:
                guard.check('dispatch')
            except AdmissionDenied:
                self.close_connection = True
                return self.reply(503, {'error': 'parent_mutation_admission_pending'})
        return original_post(self)

    @functools.wraps(original_worker)
    def run_worker(ledger, claim, state):
        return original_worker(ledger, claim, state, before_work=guard.check, host_bounded=True)

    @functools.wraps(original_main)
    def main():
        # No authorize, bind, recovery, bootstrap or replay action here.
        guard.started()
        return original_main()

    ledger.claim, handler.do_POST = claim, post
    ns['run_worker'], ns['main'], ns['_obv_host_guard'] = run_worker, main, guard
    return guard
