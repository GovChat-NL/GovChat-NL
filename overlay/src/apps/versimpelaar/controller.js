import { errorMessage } from "./api.js";
export const isActive = job => ["queued", "running"].includes(job?.status);

// Memory-only document state. Independent watch generations reject late polls.
// Mutations are never retried automatically: an uncertain response may already
// have created a server record. Disposal aborts browser work, not server jobs.
// The Vertaler app reuses this controller with its own API and error texts.
export function createController(api, onChange, { setTimer = setTimeout, clearTimer = clearTimeout, interval = 1500, errorMessage: describeError = errorMessage } = {}) {
  const life = new AbortController();
  let disposed = false, generation = 0, watch, timer, listGeneration = 0;
  const state = { config: null, jobs: [], history: [], uploads: [], job: null, upload: null, pending: "", error: "", listError: "", pollError: false, listsLoaded: false };
  const emit = () => { if (!disposed) onChange(state); };
  function stopWatch() {
    generation++; watch?.abort(); watch = null;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }
  async function refresh() {
    const version = ++listGeneration;
    try {
      const [jobs, history, uploads] = await Promise.all([api.jobs(life.signal), api.history(life.signal), api.uploads(life.signal)]);
      if (disposed || version !== listGeneration) return;
      Object.assign(state, { jobs: jobs.jobs, history: history.history, uploads: uploads.uploads, listError: "", listsLoaded: true });
    } catch (error) {
      if (disposed || version !== listGeneration) return;
      state.listError = describeError(error); state.listsLoaded = true;
    }
    emit();
  }
  function watchJob() {
    stopWatch(); state.pollError = false;
    if (!isActive(state.job) || disposed) return;
    const version = generation, id = state.job.id;
    watch = new AbortController();
    const signal = watch.signal;
    async function poll() {
      timer = undefined;
      try {
        const { job } = await api.job(id, signal);
        if (disposed || version !== generation) return;
        state.job = job; state.error = ""; emit();
        if (isActive(job)) timer = setTimer(poll, interval);
        else { stopWatch(); void refresh(); }
      } catch (error) {
        if (disposed || version !== generation) return;
        state.pollError = true; state.error = describeError(error); emit();
      }
    }
    timer = setTimer(poll, interval);
  }
  async function operation(label, action, apply) {
    if (disposed || state.pending) return false;
    state.pending = label; state.error = ""; emit();
    try {
      const result = await action(life.signal);
      if (disposed) return false;
      apply?.(result); return true;
    } catch (error) {
      if (!disposed) { state.error = describeError(error); void refresh(); }
      return false;
    } finally {
      if (!disposed) { state.pending = ""; emit(); }
    }
  }
  return {
    state,
    async boot() {
      const ok = await operation("config", signal => api.config(signal), config => { state.config = config; });
      if (ok) await refresh();
    },
    refresh,
    async start(body) {
      if (isActive(state.job)) return false;
      const ok = await operation("start", signal => api.start(body, signal), ({ job }) => {
        stopWatch(); state.job = job; state.upload = null; watchJob();
      });
      if (ok) void refresh(); return ok;
    },
    async open(id, completed = true) {
      if (state.pending || disposed) return false;
      stopWatch();
      const ok = await operation("open", signal => completed ? api.entry(id, signal) : api.job(id, signal), data => {
        state.job = data.entry || data.job; state.upload = null; state.pollError = false;
      });
      watchJob(); return ok;
    },
    upload: file => operation("upload", signal => api.upload(file, signal), ({ upload }) => {
      stopWatch(); state.job = null; state.pollError = false; state.upload = upload; void refresh();
    }),
    async cancel() {
      if (state.pending || !isActive(state.job)) return false;
      const id = state.job.id; stopWatch();
      const ok = await operation("cancel", signal => api.cancel(id, signal), ({ job }) => { state.job = job; });
      watchJob(); void refresh(); return ok;
    },
    async rename(id, title) {
      const ok = await operation("rename", signal => api.rename(id, title, signal), ({ entry }) => {
        if (state.job?.id === id) state.job = entry;
      });
      if (ok) await refresh(); return ok;
    },
    async remove(kind, id) {
      if (state.pending || disposed) return false;
      const selected = kind !== "uploads" && state.job?.id === id;
      if (selected) stopWatch();
      const ok = await operation("delete", signal => api.remove(kind, id, signal), () => {
        if (selected) { state.job = null; state.pollError = false; }
        if (kind === "uploads" && state.upload?.id === id) state.upload = null;
      });
      if (!ok && selected) watchJob();
      if (ok) await refresh(); return ok;
    },
    resume() { if (!state.pending) { state.error = ""; watchJob(); emit(); } },
    reset() {
      if (state.pending) return false;
      stopWatch(); Object.assign(state, { job: null, upload: null, error: "", pollError: false }); emit(); return true;
    },
    dispose() { disposed = true; stopWatch(); life.abort(); listGeneration++; },
  };
}
