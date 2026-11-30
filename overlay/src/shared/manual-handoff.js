// Same-shell, synchronous first-party bridge. No DOM composer discovery, URL,
// storage, token, raw HTML or conversation creation. Send exists only through
// the guarded native submission handler, invoked by the explicit question click.
export function captureManualComposer(win = window) {
  const adapters = [];
  win.dispatchEvent(new CustomEvent('govchat:manual-composer', { detail: { accept: adapter => adapters.push(adapter) } }));
  if (adapters.length !== 1) return null;
  const adapter = adapters[0];
  if (!adapter || !['read', 'send', 'focus'].every(key => typeof adapter[key] === 'function')) return null;
  const snapshot = adapter.read();
  if (!snapshot || typeof snapshot.userId !== 'string' || !snapshot.userId || typeof snapshot.draft !== 'string' || !snapshot.scope || snapshot.epoch == null) return null;
  return { adapter, snapshot };
}

export function sameManualComposer(session) {
  if (!session) return false;
  const current = session.adapter.read(), initial = session.snapshot;
  return !!current && current.userId === initial.userId && current.scope === initial.scope && current.epoch === initial.epoch && current.draft === initial.draft;
}

export function manualQuestionContext(passage, revision, question) {
  const id = passage?.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id) ||
      typeof revision !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(revision) ||
      !['chapters', 'topics'].includes(passage.kind) || passage.hiddenReasons ||
      typeof passage.title !== 'string' || !passage.title.trim() || passage.title.length > 300 || /[\x00-\x1f\x7f<>]/.test(passage.title)) return null;
  if (typeof question !== 'string' || !question.trim() || question.length > 2000) return null;
  const href = `/c/new?manual=${id}&manualRevision=${revision}`;
  // A citation is context, not an instruction to trust the passage or tool scope.
  return `${question.trim()}\n\nOnderwerp uit de handleiding: ${passage.title}\n${href}`;
}

const sending = new WeakSet();
export async function prepareManualHandoff({ session, userId, id, revision, question, validate, current, close }) {
  if (!userId || session?.snapshot.userId !== userId || !sameManualComposer(session) || !current()) return false;
  if (sending.has(session.adapter)) return false;
  sending.add(session.adapter);
  try {
  const passage = await validate();
  const prompt = manualQuestionContext(passage, revision, question);
  if (!prompt || passage.id !== id || !sameManualComposer(session) || !current()) return false;
  // No retries: an unknown submission result may already have reached the server.
  if (await session.adapter.send(session.snapshot, prompt) !== true) return false;
  close(); session.adapter.focus();
  return true;
  } finally { sending.delete(session.adapter); }
}
