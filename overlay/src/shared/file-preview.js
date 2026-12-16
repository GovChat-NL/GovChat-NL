// Opens a file the assistant made (docs/office-documenten.md) in a panel over the
// chat, so it can be read before downloading. The link in the message is left as
// LibreChat rendered it; this module only listens for clicks on it. Without this
// module the link still works and downloads the file.
const FILE_LINK = 'a[href^="/govchat-api/office/files/"]';
const FILE_PATH = /^\/govchat-api\/office\/files\/[a-f0-9]{32}(?:\/[^/?#]{1,200})?$/;
const KINDS = { docx: 'Word-document', pptx: 'PowerPoint-presentatie', xlsx: 'Excel-werkmap' };
let dialog = null;
let opener = null;

export function fileFromLink(link, origin = window.location.origin) {
  let url;
  try { url = new URL(link.getAttribute('href'), origin); } catch { return null; }
  if (url.origin !== origin || !FILE_PATH.test(url.pathname)) return null;
  const name = decodeURIComponent(url.pathname.split('/')[5] || '') || (link.textContent || '').trim() || 'document';
  const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  return { name, extension: KINDS[extension] ? extension : '', kind: KINDS[extension] || 'Bestand', download: url.pathname, preview: `${url.pathname}?view=preview` };
}

function element(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'text') node.textContent = value; else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

function close() {
  if (!dialog) return;
  dialog.close();
  dialog.remove();
  dialog = null;
  if (opener?.isConnected) opener.focus();
  opener = null;
}

export function openFilePreview(file, link) {
  close();
  opener = link || null;
  const title = element('h2', { id: 'gc-file-preview-title', text: file.name });
  const download = element('a', { class: 'gc-file-preview-download', href: file.download, download: file.name, text: 'Downloaden' });
  const closeButton = element('button', { type: 'button', class: 'gc-file-preview-close', 'aria-label': 'Voorbeeld sluiten', text: '×' });
  // The view is static HTML from our own server; the sandbox also keeps it from running scripts or navigating the chat.
  const frame = element('iframe', { src: file.preview, title: `Voorbeeld van ${file.name}`, sandbox: '', referrerpolicy: 'no-referrer', loading: 'eager' });
  dialog = element('dialog', { id: 'gc-file-preview', 'data-kind': file.extension || '', 'aria-labelledby': 'gc-file-preview-title' }, [
    element('header', {}, [element('span', { class: 'gc-file-preview-icon', 'aria-hidden': 'true' }),
      element('div', { class: 'gc-file-preview-name' }, [title, element('p', { text: file.kind })]), download, closeButton]),
    frame,
  ]);
  closeButton.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  document.body.append(dialog);
  dialog.showModal();
  closeButton.focus();
}

function onClick(event) {
  // Leave modified clicks alone: ctrl/cmd-click and middle-click keep their browser meaning.
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest(FILE_LINK) : null;
  if (!link || link.closest('#gc-file-preview')) return;
  const file = fileFromLink(link);
  if (!file) return;
  event.preventDefault();
  openFilePreview(file, link);
}

export function initializeFilePreview() {
  if (window.__govchatFilePreview) return;
  window.__govchatFilePreview = true;
  document.addEventListener('click', onClick, true);
}
