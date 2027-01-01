import { DOM_SELECTORS } from './contracts/dom';
/**
 * Highlight very large code blocks in a dedicated worker so the main thread
 * stays responsive. Requests are serialized: one slow block waits for the
 * worker until it finishes or the caller aborts via AbortSignal; after an
 * abort the worker is discarded and the next queued block gets a fresh one.
 */
interface Job {
  id: number;
  code: string;
  language: string;
  signal?: AbortSignal;
  resolve: (html: string | null) => void;
}

interface ActiveJob {
  id: number;
  worker: Worker;
  finish: (html: string | null) => void;
}

let worker: Worker | null = null;
let active: ActiveJob | null = null;
let sequence = 0;
const queue: Job[] = [];

function workerUrl(): string | null {
  const script = document.querySelector<HTMLScriptElement>(DOM_SELECTORS.appScript);
  if (!script) return null;
  return script.src.replace('/_assets/app.js', '/_assets/hlworker.js');
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  const url = workerUrl();
  if (!url || typeof Worker === 'undefined') return null;
  let created: Worker;
  try {
    created = new Worker(url);
  } catch {
    return null;
  }
  worker = created;
  created.onmessage = (event: MessageEvent) => {
    const data = event.data || {};
    if (!active || active.worker !== created || data.id !== active.id) return;
    const done = active;
    active = null;
    done.finish(typeof data.html === 'string' ? data.html : null);
  };
  created.onerror = () => {
    if (worker === created) worker = null;
    created.terminate();
    if (active && active.worker === created) {
      const done = active;
      active = null;
      done.finish(null);
    } else {
      pump();
    }
  };
  return created;
}

function pump(): void {
  if (active || queue.length === 0) return;
  const job = queue.shift()!;
  if (job.signal?.aborted) {
    job.resolve(null);
    pump();
    return;
  }
  const current = ensureWorker();
  if (!current) {
    job.resolve(null);
    pump();
    return;
  }
  let settled = false;
  const onAbort = (): void => {
    if (settled) return;
    settled = true;
    if (active?.id === job.id) active = null;
    current.terminate();
    if (worker === current) worker = null;
    job.resolve(null);
    pump();
  };
  const finish = (html: string | null): void => {
    if (settled) return;
    settled = true;
    job.signal?.removeEventListener('abort', onAbort);
    if (active?.id === job.id) active = null;
    job.resolve(html);
    pump();
  };
  job.signal?.addEventListener('abort', onAbort, { once: true });
  active = { id: job.id, worker: current, finish };
  current.postMessage({ id: job.id, code: job.code, language: job.language });
}

export function highlightInWorker(
  code: string,
  language: string,
  signal?: AbortSignal,
): Promise<string | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    queue.push({ id: ++sequence, code, language, signal, resolve });
    pump();
  });
}
