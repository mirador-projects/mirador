import { isFormatFamily, type FormatFamily } from './format/families';
import { DOM_SELECTORS } from './contracts/dom';

export interface FormatFailureInfo {
  kind: string;
  message: string;
  hint: string;
}

export type FormatAttempt =
  | { ok: true; text: string }
  | { ok: false; failure: FormatFailureInfo }
  | { ok: false; cancelled: true };

/**
 * Client-side entry points for the one-shot formatter.
 *
 * Both the worker and the server return a structured result so the source
 * island can show a product-language failure dialog instead of a bare null.
 * Cancelling through the caller's AbortSignal drops the worker or aborts the
 * server request and resolves with `{ ok: false, cancelled: true }` so the
 * page silently restores the original source. There is no conservative
 * layout fallback: content-changing or uncertain candidates keep the original.
 */

const WORKER_UNAVAILABLE: FormatFailureInfo = {
  kind: 'unavailable',
  message: '浏览器内的格式化器无法加载。',
  hint: '请刷新页面后重试。',
};

const WORKER_PARSE: FormatFailureInfo = {
  kind: 'parse',
  message: '当前格式化器无法解析这个文件。',
  hint: '文件可能包含语法错误，或使用了当前格式化器不支持的语法。',
};

const SERVER_FAILURE: FormatFailureInfo = {
  kind: 'unknown',
  message: '格式化器没有返回结果。',
  hint: '可在设置页检查工具配置。',
};

/** Approved product copy when candidates were produced but all rewrote content. */
export const FORMAT_CONTENT_FAILURE: FormatFailureInfo = {
  kind: 'content',
  message: '格式化结果会改写文件内容，已保留原文。',
  hint: '可换用其他格式化器，或保持原文。',
};

const FORMAT_WORKERS: Record<string, string> = {
  core: 'formatworker-core.js',
  java: 'formatworker-java.js',
};

function formatWorkerUrl(workerName: string): string | null {
  const file = FORMAT_WORKERS[workerName] || FORMAT_WORKERS.core;
  const script = document.querySelector<HTMLScriptElement>(DOM_SELECTORS.appScript);
  if (!script || !file) return null;
  return script.src.replace('/_assets/app.js', `/_assets/${file}`);
}

export function formatInWorker(
  code: string,
  family: FormatFamily,
  parser: string,
  worker = 'core',
  signal?: AbortSignal,
): Promise<FormatAttempt> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, cancelled: true });
      return;
    }
    if (!isFormatFamily(family)) {
      resolve({ ok: false, failure: WORKER_PARSE });
      return;
    }
    const url = formatWorkerUrl(worker);
    if (!url || typeof Worker === 'undefined') {
      resolve({ ok: false, failure: WORKER_UNAVAILABLE });
      return;
    }
    let workerInstance: Worker;
    try {
      workerInstance = new Worker(url, { type: 'module' });
    } catch {
      resolve({ ok: false, failure: WORKER_UNAVAILABLE });
      return;
    }
    let settled = false;
    function cleanup(): void {
      signal?.removeEventListener('abort', onAbort);
    }
    function finish(result: FormatAttempt): void {
      if (settled) return;
      settled = true;
      cleanup();
      workerInstance.terminate();
      resolve(result);
    }
    function onAbort(): void {
      finish({ ok: false, cancelled: true });
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    workerInstance.onmessage = (event: MessageEvent) => {
      const data = event.data || {};
      if (typeof data.formatted === 'string') {
        finish({ ok: true, text: data.formatted });
      } else if (data.error && data.error.code === 'content') {
        finish({ ok: false, failure: FORMAT_CONTENT_FAILURE });
      } else {
        finish({ ok: false, failure: WORKER_PARSE });
      }
    };
    workerInstance.onerror = () => finish({ ok: false, failure: WORKER_PARSE });
    workerInstance.postMessage({ id: 1, code, parser, family });
  });
}

function parseFailurePayload(raw: string): FormatFailureInfo {
  try {
    const payload = JSON.parse(raw) as Partial<FormatFailureInfo>;
    if (
      typeof payload.kind === 'string' &&
      typeof payload.message === 'string' &&
      typeof payload.hint === 'string'
    ) {
      return { kind: payload.kind, message: payload.message, hint: payload.hint };
    }
  } catch {
    // Older servers return plain text; never surface it as product copy.
  }
  return SERVER_FAILURE;
}

export async function formatOnServer(
  code: string,
  provider: string,
  filename: string,
  signal?: AbortSignal,
): Promise<FormatAttempt> {
  try {
    const response = await fetch('/_format?__mirador=format', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ provider, filename, content: code }),
      signal,
    });
    if (response.ok) return { ok: true, text: await response.text() };
    return { ok: false, failure: parseFailurePayload(await response.text()) };
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      return { ok: false, cancelled: true };
    }
    return {
      ok: false,
      failure: {
        kind: 'unavailable',
        message: '无法连接本机的格式化服务。',
        hint: '请稍后重试。',
      },
    };
  }
}
