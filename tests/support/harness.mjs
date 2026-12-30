// Shared HTTP, CLI/PTY and headless Chrome harness for feature integration tests.
//
// Compatibility facade: scenarios keep importing from `tests/support/harness.mjs`.
// The implementation is split by responsibility under `tests/support/harness/`:
//   common.mjs   repo/fixture paths, sleep, hasCommand
//   checker.mjs  createChecker + Wave 1 `t.eq`/`t.includes`/`t.excludes` diagnostics
//   http.mjs     freePort/waitHttp/fetchText/fetchStatus
//   runtime.mjs  readRuntimeRecords/refreshServerRecord (instances --json first)
//   proc.mjs     findBinary/startServer/copyFixture/withTempRoot/withServer
//   settings.mjs settingsCleanUrl/newSettingsLink/newGlobalSettingsLink/openSettingsLink/openSettingsSession
//   browser.mjs  withPage/launchBrowser/setNetworkLatency/installLoadingRecorder/readLoadingEvents
//   pty.mjs      expectAvailable/runExpect/runPty
//   tls.mjs      createSelfSignedCert
//
// Runtime record/`instances --json`/settings-link/stop-file protocol lives in
// `tests/support/runtime-contract.mjs`; the public exports below are unchanged.
//
// A feature integration module lives at
//   tests/integration/<category>/<subcategory>.mjs
// and declares scenarios with IDs that match docs/features and
// tests/fixtures/<category>/<subcategory>/<ID>/root. The runner copies that
// fixture to a temp directory and passes it to each scenario as ctx.fixtureRoot.
export { REPO, FIXTURES, sleep, hasCommand } from './harness/common.mjs';
export { createChecker } from './harness/checker.mjs';
export { freePort, waitHttp, fetchText, fetchStatus } from './harness/http.mjs';
export { readRuntimeRecords, refreshServerRecord } from './harness/runtime.mjs';
export { findBinary, startServer, copyFixture, withTempRoot, withServer } from './harness/proc.mjs';
export { withPage, launchBrowser, setNetworkLatency, installLoadingRecorder, readLoadingEvents } from './harness/browser.mjs';
export { expectAvailable, runExpect, runPty } from './harness/pty.mjs';
export { createSelfSignedCert } from './harness/tls.mjs';
export {
  settingsCleanUrl,
  newSettingsLink,
  newGlobalSettingsLink,
  openSettingsLink,
  openSettingsSession,
} from './harness/settings.mjs';
