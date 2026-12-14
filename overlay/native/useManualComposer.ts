import { useEffect, useRef } from 'react';
import { useWatch } from 'react-hook-form';
import { useAuthContext } from '~/hooks';
import { useChatFormContext } from '~/Providers';
import type { RefObject } from 'react';

// Install in the primary native ChatForm, after composerReserved/disableInputs
// are computed. It delegates one explicit send to the existing native handler;
// it never changes form values, attachments, routing or native storage.
export function useManualComposer({ index, conversationId, textAreaRef, enabled, blocked, contextKey, submitQuestion }: {
  index: number; conversationId: string; textAreaRef: RefObject<HTMLTextAreaElement>;
  enabled: boolean; blocked: boolean; contextKey: unknown;
  submitQuestion: (text: string) => false | void;
}) {
  const { user, isAuthenticated } = useAuthContext();
  const methods = useChatFormContext();
  const draft = useWatch({ control: methods.control, name: 'text' });
  const userId = user?.id;
  const live = useRef({ userId, isAuthenticated, conversationId, enabled, blocked, draft, contextKey, submitQuestion });
  const epoch = useRef(0);
  const scope = useRef(Symbol('native-manual-composer'));
  const next = { userId, isAuthenticated, conversationId, enabled, blocked, draft, contextKey, submitQuestion };
  if (Object.keys(next).some(key => next[key as keyof typeof next] !== live.current[key as keyof typeof next])) epoch.current++;
  live.current = next;
  useEffect(() => {
    if (index !== 0) return;
    let mounted = true, sending = false;
    const read = () => {
      const state = live.current;
      if (!mounted || !state.userId || !state.isAuthenticated || !state.enabled || state.blocked ||
          document.documentElement.getAttribute('data-govchat-manual-enabled') !== 'true' ||
          !textAreaRef.current?.isConnected || textAreaRef.current.disabled) return null;
      return { userId: state.userId, scope: scope.current, epoch: epoch.current, draft: methods.getValues('text') || '',
        revision: document.documentElement.getAttribute('data-govchat-manual-revision') };
    };
    const adapter = {
      read,
      send(expected: NonNullable<ReturnType<typeof read>>, prompt: string) {
        const current = read();
        if (sending || !current || current.userId !== expected.userId || current.scope !== expected.scope ||
            current.epoch !== expected.epoch || current.draft !== expected.draft || current.revision !== expected.revision ||
            typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2600) return false;
        // Claim this snapshot BEFORE entering native code. Even a throw/unknown
        // network outcome invalidates it; never auto-retry the same request.
        sending = true; epoch.current++;
        try { return live.current.submitQuestion(prompt) !== false; }
        finally { sending = false; }
      },
      commit(expected: NonNullable<ReturnType<typeof read>>, prompt: string, mode: string) {
        const current = read();
        if (!current || current.userId !== expected.userId || current.scope !== expected.scope ||
            current.epoch !== expected.epoch || current.draft !== expected.draft || current.revision !== expected.revision ||
            typeof prompt !== 'string' ||
             !prompt || prompt.length > 2600 || !['append', 'prepare'].includes(mode) || (current.draft && mode !== 'append')) return false;
        epoch.current++;
        methods.setValue('text', mode === 'append' && current.draft ? `${current.draft}\n\n${prompt}` : prompt,
          { shouldDirty: true, shouldValidate: true });
        return true;
      },
      focus() { textAreaRef.current?.focus({ preventScroll: true }); },
    };
    const provide = (event: Event) => {
      const accept = (event as CustomEvent).detail?.accept;
      if (read() && typeof accept === 'function') accept(adapter);
    };
    window.addEventListener('govchat:manual-composer', provide);
    return () => { mounted = false; epoch.current++; window.removeEventListener('govchat:manual-composer', provide); };
  }, [index, methods, textAreaRef]);
}
