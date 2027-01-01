// PLG-06/PLG-08 cancellation scenarios kept in an underscore helper so the
// feature file stays within the test-file line budget.
import { existsSync } from 'node:fs';
import { sleep } from '../../support/harness.mjs';
import {
  clickFormat,
  formatFetchLog,
  installFetchLog,
  installOverlayRecorder,
  waitFormatted,
} from './_support.mjs';

/** Cancel a slow system format and verify the server formatter child ends. */
export async function runSystemFormatCancelScenario(t, page, server, cancelMarker) {
  // Cancel a slow system format: the overlay closes silently, the fetch
  // aborts and the server-side formatter child is ended before it finishes.
  await page.goto(`${server.url}/cancel.rs`);
  await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
  await installFetchLog(page);
  await installOverlayRecorder(page);
  await clickFormat(page);
  t.eq('cancel test overlay appears', await page.waitFor("document.querySelector('.loading-overlay .loading-cancel') !== null", 4000), true);
  t.eq('slow system format overlay does not focus 取消', await page.evaluate("!document.activeElement?.classList.contains('loading-cancel')"), true);
  await page.evaluate("document.querySelector('.loading-cancel').click()");
  t.eq('cancel closes the overlay without a failure dialog or formatted view', await page.waitFor("document.querySelector('.loading-overlay') === null && document.getElementById('format-failure-dialog') === null && document.querySelector('.source-format-view') === null && document.querySelector('.source-wrap:not(.source-format-view)')?.hidden === false", 4000), true);
  const cancelIdle = await page.evaluate(`(() => { const b = document.getElementById('format-toggle'); return [b.getAttribute('aria-disabled') || '', b.querySelector('span:not(.icon)')?.textContent || '', b.getAttribute('aria-pressed') || '']; })()`);
  t.eq('cancel restores the format toggle to idle', cancelIdle, ['', '格式化', 'false']);
  t.eq('cancel test issues exactly one request', (await formatFetchLog(page)).length, 1);
  await sleep(1300);
  t.eq('cancelling kills the server formatter child before it finishes', existsSync(cancelMarker), false);
  await clickFormat(page);
  t.eq('formatting succeeds again after cancel', await waitFormatted(page, 6000), true);
}

/** A stalled worker no longer times out; cancel drops it and retry succeeds. */
export async function runStalledWorkerCancelScenario(t, page, server) {
  await page.goto(`${server.url}/format/data.json`);
  await page.waitFor("document.getElementById('format-toggle') !== null", 4000);
  const stalled = [];
  await page.send('Fetch.enable', {
    patterns: [{ urlPattern: '*formatworker-core.js*', requestStage: 'Request' }],
  });
  page.cdp.on('Fetch.requestPaused', (params) => { stalled.push(params.requestId); });
  await clickFormat(page);
  t.eq('stalled worker shows the cancellable format overlay', await page.waitFor("document.querySelector('.loading-overlay .loading-cancel') !== null", 4000), true);
  t.eq('stalled worker overlay does not focus 取消', await page.evaluate("!document.activeElement?.classList.contains('loading-cancel')"), true);
  await page.evaluate("document.querySelector('.loading-cancel').click()");
  t.eq('cancelling a stalled worker closes the overlay without a failure dialog', await page.waitFor("document.querySelector('.loading-overlay') === null && document.getElementById('format-failure-dialog') === null && document.querySelector('.source-format-view') === null", 4000), true);
  t.eq('cancel restores the Prettier format toggle', await page.evaluate("(() => { const b = document.getElementById('format-toggle'); return [b.getAttribute('aria-disabled') || '', b.querySelector('span:not(.icon)')?.textContent || '']; })()"), ['', '格式化']);
  await page.send('Fetch.disable').catch(() => {});
  for (const requestId of stalled) {
    await page.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {});
  }
  await clickFormat(page);
  t.eq('formatting recovers after cancelling the stalled worker', await waitFormatted(page, 9000), true);
}
