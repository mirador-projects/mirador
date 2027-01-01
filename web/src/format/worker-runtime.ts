/** Typed message contract between the format worker and `format.ts`. */
export type WorkerFormatFailureCode = 'parse' | 'content' | 'unsupported';

export interface WorkerFormatError {
  code: WorkerFormatFailureCode;
}

export type WorkerFormatter = (
  code: string,
  family: string,
  parser: string,
) => Promise<string>;

export class FormatWorkerError extends Error {
  readonly code: WorkerFormatFailureCode;

  constructor(code: WorkerFormatFailureCode) {
    super(code);
    this.name = 'FormatWorkerError';
    this.code = code;
  }
}

export function runFormatWorker(format: WorkerFormatter): void {
  self.onmessage = async (event: MessageEvent) => {
    const data = event.data || {};
    if (
      typeof data.code !== 'string' ||
      typeof data.parser !== 'string' ||
      typeof data.family !== 'string'
    ) {
      return;
    }
    try {
      const formatted = await format(data.code, data.family, data.parser);
      self.postMessage({ id: data.id, formatted });
    } catch (error) {
      const code: WorkerFormatFailureCode =
        error instanceof FormatWorkerError ? error.code : 'parse';
      self.postMessage({ id: data.id, error: { code } });
    }
  };
}
