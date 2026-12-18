'use strict';
// Reads and writes Word and PDF files for the Alt-teksten app in a worker
// thread, with its own memory limit, so that a large or broken upload never
// blocks or exhausts the admin server. Started by alt-teksten-service.js.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

async function handle({ op, format, bytes, options, updates }) {
  const data = Buffer.from(bytes);
  if (format === 'docx') {
    const docx = require('./alt-teksten-docx');
    if (op === 'write') return { bytes: docx.write(data, updates) };
    const { items, files } = docx.read(data);
    const media = {};
    for (const item of items) if (item.media && !media[item.media]) media[item.media] = docx.media(files, item.media);
    return { items, media };
  }
  if (format === 'pdf') {
    const pdf = require('./alt-teksten-pdf');
    if (op === 'write') return { bytes: await pdf.write(data, updates) };
    return pdf.read(data, options);
  }
  throw Object.assign(new Error('UNSUPPORTED_FORMAT'), { code: 'UNSUPPORTED_FORMAT' });
}

if (!isMainThread && workerData?.altTeksten) {
  handle(workerData.task).then(
    result => parentPort.postMessage({ ok: true, result }),
    error => parentPort.postMessage({ ok: false, code: typeof error?.code === 'string' && /^[A-Z_]+$/.test(error.code) ? error.code : 'UNREADABLE_DOCUMENT' }),
  );
}

/** Runs one task in a fresh worker. Rejects with a coded error; a timeout or crash counts as unreadable. */
function runTask(task, { timeoutMs = 60000, memoryMb = 768 } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { altTeksten: true, task }, resourceLimits: { maxOldGenerationSizeMb: memoryMb } });
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); worker.terminate().catch(() => {}); fn(value); };
    const coded = code => Object.assign(new Error(code), { code });
    const timer = setTimeout(() => finish(reject, coded('DOCUMENT_TOO_LARGE')), timeoutMs);
    worker.once('message', message => (message?.ok ? finish(resolve, message.result) : finish(reject, coded(message?.code || 'UNREADABLE_DOCUMENT'))));
    worker.once('error', error => finish(reject, coded(error?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'DOCUMENT_TOO_LARGE' : 'UNREADABLE_DOCUMENT')));
    worker.once('exit', () => finish(reject, coded('UNREADABLE_DOCUMENT')));
  });
}

module.exports = { runTask, handle };
