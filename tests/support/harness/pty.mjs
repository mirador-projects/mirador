// Real pseudo-terminal helpers (Expect) for TTY-only output and `instances`
// table layout assertions.
import { spawnSync } from 'node:child_process';

export function expectAvailable() {
  return spawnSync('expect', ['-v'], { encoding: 'utf8' }).status === 0;
}

/** Run an expect program with extra environment variables. */
export function runExpect(script, env = {}, timeoutMs = 30000) {
  return spawnSync('expect', ['-c', script], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: timeoutMs,
  });
}

function quoteTcl(value) {
  return `{${String(value).replaceAll('\\', '\\\\').replaceAll('}', '\\}')}}`;
}

/**
 * Run a command under a real pseudo-terminal and return its stdout text with
 * the terminal CR/ANSI noise stripped. Useful for `instances` table layout and
 * other TTY-only output. Expect provides the PTY on macOS and Linux.
 */
export function runPty(binary, args = [], { env = {}, cols = 80, rows = 40, timeoutMs = 30000 } = {}) {
  const envPrefix = `env COLUMNS=${cols} LINES=${rows}`;
  const argv = [envPrefix, quoteTcl(binary), ...args.map(quoteTcl)].join(' ');
  const script = [
    'log_user 0',
    `set timeout ${Math.max(1, Math.ceil(timeoutMs / 1000))}`,
    `spawn ${argv}`,
    'set output ""',
    'expect {',
    '  -re {(.|\\n)+} { append output $expect_out(0,string); exp_continue }',
    '  eof {}',
    '  timeout { exit 124 }',
    '}',
    'puts -nonewline $output',
  ].join('\n');
  const result = spawnSync('expect', ['-c', script], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  const text = String(result.stdout || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  return { ...result, text };
}
