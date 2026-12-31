// Evidence-only flow-control probe for the global search stream (line-level batch).
//
// Installed on window.fetch by final/build.mjs. It ONLY touches requests to
// /_search: it calls the real endpoint through the original fetch, reads the
// real NDJSON bytes and lets the test control when those raw lines are handed
// back to the page (pause after N hits / advanceTo / cut the response before
// `done`). Event payloads are never rewritten, no DOM is injected and no
// `done` event is ever fabricated: a cut stream simply ends without `done`,
// which the production client treats as a failed stream.
//
// The probe records request diagnostics (delivered hits, pause, abort time,
// reader cancellation, cut) and mirrors them to one sessionStorage key so the
// abort evidence survives the app's client-side navigation to the source page.
// build.mjs reads and clears that key; nothing else in the app uses it.
(() => {
  if (window.__flow) return;
  const origFetch = window.fetch.bind(window);
  const ARCHIVE_KEY = '__mirador_line_search_flow_archive__';
  const state = { requests: [], pauseAtHits: null, cutAfterHits: null, allSearchCalls: 0 };
  const waiters = [];
  const wake = () => { while (waiters.length) waiters.shift()(); };
  const wait = () => new Promise((resolve) => waiters.push(resolve));
  const now = () => Math.round(performance.now());
  const archive = () => {
    try { sessionStorage.setItem(ARCHIVE_KEY, JSON.stringify({ savedAt: now(), requests: state.requests })); } catch {}
  };
  const copy = (record) => JSON.parse(JSON.stringify(record));
  const briefRecord = (record) => ({
    id: record.id, query: record.query, scope: record.scope, paused: record.paused, deliveredHits: record.deliveredHits,
    linesSeen: record.linesSeen, done: record.done, aborted: record.aborted, abortAt: record.abortAt,
    deliveredAtAbort: record.deliveredAtAbort, readerCancelled: record.readerCancelled, cut: record.cut,
    completed: record.completed, startedAt: record.startedAt, firstHitAt: record.firstHitAt, doneAt: record.doneAt,
    eventCounts: record.eventCounts,
  });
  function parseLine(bytes) {
    try {
      const trimmed = new TextDecoder().decode(bytes).trim();
      return trimmed ? JSON.parse(trimmed) : null;
    } catch { return null; }
  }
  async function readLine(reader, holder) {
    for (;;) {
      const nl = holder.buf.indexOf(10);
      if (nl >= 0) {
        const line = holder.buf.slice(0, nl + 1);
        holder.buf = holder.buf.slice(nl + 1);
        return line;
      }
      const chunk = await reader.read();
      if (chunk.done) {
        if (holder.buf.length) { const line = holder.buf; holder.buf = new Uint8Array(0); return line; }
        return null;
      }
      const next = new Uint8Array(holder.buf.length + chunk.value.length);
      next.set(holder.buf);
      next.set(chunk.value, holder.buf.length);
      holder.buf = next;
    }
  }
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (!url.includes('_search')) return origFetch(input, init);
    state.allSearchCalls += 1;
    const target = new URL(url, location.href);
    const record = {
      id: state.requests.length + 1, url, query: target.searchParams.get('q'), scope: target.searchParams.get('scope'),
      startedAt: now(), firstHitAt: null, doneAt: null, deliveredHits: 0, linesSeen: 0, done: false,
      errorEvent: null, paused: false, aborted: false, abortAt: null, readerCancelled: false, cut: false,
      completed: false, deliveredAtAbort: null, eventCounts: { hit: 0, progress: 0, done: 0, error: 0, invalid: 0 },
      firstEventTypes: [], lastEventType: null,
    };
    state.requests.push(record);
    archive();
    const signal = init && init.signal;
    let aborted = false;
    let closed = false;
    let streamController = null;
    let realResponse;
    try {
      realResponse = await origFetch(input, init);
    } catch (error) {
      if (signal && signal.aborted) {
        record.aborted = true; record.abortAt = now(); record.deliveredAtAbort = record.deliveredHits; archive();
      }
      throw error;
    }
    if (signal && signal.aborted) {
      record.aborted = true; record.abortAt = now(); record.deliveredAtAbort = record.deliveredHits;
      record.readerCancelled = true; archive();
      const empty = new ReadableStream({ start(c) { c.error(new DOMException('Aborted', 'AbortError')); } });
      return new Response(empty, { status: realResponse.status, headers: realResponse.headers });
    }
    if (!realResponse.ok || !realResponse.body) return realResponse;
    const reader = realResponse.body.getReader();
    const closeWrapper = () => { if (closed) return; closed = true; try { streamController && streamController.close(); } catch {} };
    const errorWrapper = (error) => { if (closed) return; closed = true; try { streamController && streamController.error(error); } catch {} };
    const onAbort = () => {
      if (aborted) return;
      aborted = true;
      record.aborted = true; record.abortAt = now(); record.deliveredAtAbort = record.deliveredHits;
      record.paused = false; record.readerCancelled = true; archive();
      try { reader.cancel().catch(() => {}); } catch {}
      wake();
      errorWrapper(new DOMException('Aborted', 'AbortError'));
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const stream = new ReadableStream({
      start(controller) {
        streamController = controller;
        (async () => {
          const holder = { buf: new Uint8Array(0) };
          try {
            for (;;) {
              if (aborted) return;
              const pauseTarget = state.pauseAtHits;
              if (pauseTarget !== null && record.deliveredHits >= pauseTarget) {
                record.paused = true; archive();
                await wait();
                record.paused = false;
                if (aborted) return;
              }
              const line = await readLine(reader, holder);
              if (line === null) { record.completed = true; archive(); closeWrapper(); return; }
              record.linesSeen += 1;
              const event = parseLine(line);
              const type = event && event.type ? event.type : 'invalid';
              if (record.eventCounts[type] === undefined) record.eventCounts.invalid += 1; else record.eventCounts[type] += 1;
              if (record.firstEventTypes.length < 12) record.firstEventTypes.push(type);
              record.lastEventType = type;
              if (type === 'hit' || type === 'done') {
                const cutAt = state.cutAfterHits;
                if (cutAt !== null && record.deliveredHits >= cutAt) {
                  record.cut = true; record.readerCancelled = true; archive();
                  try { reader.cancel().catch(() => {}); } catch {}
                  closeWrapper();
                  return;
                }
              }
              streamController.enqueue(line);
              if (type === 'hit') {
                record.deliveredHits += 1;
                if (record.firstHitAt === null) record.firstHitAt = now();
              } else if (type === 'done') { record.done = true; record.doneAt = now(); }
              else if (type === 'error') { record.errorEvent = event.error || 'error'; }
              if (type === 'hit' || type === 'done' || type === 'error') archive();
            }
          } catch (error) {
            if (aborted || (signal && signal.aborted)) errorWrapper(new DOMException('Aborted', 'AbortError'));
            else { archive(); errorWrapper(error); }
          }
        })();
      },
      cancel() {
        record.readerCancelled = true; record.paused = false; archive(); wake();
        try { reader.cancel().catch(() => {}); } catch {}
      },
    });
    return new Response(stream, { status: realResponse.status, headers: realResponse.headers });
  };
  window.addEventListener('pagehide', archive);
  window.__flow = {
    ARCHIVE_KEY,
    brief() {
      return {
        allSearchCalls: state.allSearchCalls,
        pauseAtHits: state.pauseAtHits,
        cutAfterHits: state.cutAfterHits,
        requests: state.requests.map(briefRecord),
      };
    },
    state() {
      return {
        allSearchCalls: state.allSearchCalls,
        pauseAtHits: state.pauseAtHits,
        cutAfterHits: state.cutAfterHits,
        requests: state.requests.map(copy),
      };
    },
    set(partial) {
      if ('pauseAtHits' in partial) state.pauseAtHits = partial.pauseAtHits;
      if ('cutAfterHits' in partial) state.cutAfterHits = partial.cutAfterHits;
      wake(); return this.brief();
    },
    advanceTo(n) { state.pauseAtHits = n; wake(); return this.brief(); },
    releaseAll() { state.pauseAtHits = null; wake(); return this.brief(); },
    reset() { state.pauseAtHits = null; state.cutAfterHits = null; wake(); return this.brief(); },
    archive() { archive(); return this.brief(); },
    readArchive() {
      try { const raw = sessionStorage.getItem(ARCHIVE_KEY); sessionStorage.removeItem(ARCHIVE_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
    },
    clearArchive() { try { sessionStorage.removeItem(ARCHIVE_KEY); } catch {} },
  };
})();