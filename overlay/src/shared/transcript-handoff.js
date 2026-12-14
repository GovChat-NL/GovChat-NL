// Hands a transcript (or notulen) from the transcription app to a new chat.
// The text is too long for a URL, so the app puts it in sessionStorage
// (same tab, same origin) and opens /c/new; the overlay then fills the chat
// box with it. Nothing is sent: the user reads, adds a question and sends.
export const HANDOFF_KEY = "gc-tr-chat-handoff";
const MAX_AGE_MS = 2 * 60 * 1000;

export function storeTranscriptHandoff(text) {
  sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ text: String(text || ""), at: Date.now() }));
}

function takeHandoff() {
  let item = null;
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    sessionStorage.removeItem(HANDOFF_KEY);
    item = raw ? JSON.parse(raw) : null;
  } catch { return null; }
  if (!item || typeof item.text !== "string" || !item.text.trim()) return null;
  if (!(Date.now() - Number(item.at) < MAX_AGE_MS)) return null;
  return item.text;
}

// Sets a React-controlled textarea the way typing would.
function fill(textarea, text) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(textarea, text);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
  textarea.setSelectionRange(0, 0);
  textarea.scrollTop = 0;
}

export function deliverTranscriptHandoff() {
  let pending;
  try { pending = sessionStorage.getItem(HANDOFF_KEY); } catch { return; }
  if (!pending || !/^\/c\/new/i.test(window.location.pathname)) return;
  const text = takeHandoff();
  if (!text) return;
  const started = Date.now();
  const tryFill = () => {
    const box = document.querySelector('textarea[data-testid="text-input"]');
    if (box && !box.disabled) {
      // LibreChat may reset the box once while the new conversation loads;
      // fill again if that happens shortly after.
      fill(box, text);
      setTimeout(() => { if (box.isConnected && !box.value) fill(box, text); }, 800);
      return;
    }
    if (Date.now() - started < 20000) setTimeout(tryFill, 250);
  };
  tryFill();
}
