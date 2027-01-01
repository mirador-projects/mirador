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

function quoteShell(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

/**
 * Run a command under a real pseudo-terminal and return its stdout text with
 * the terminal CR/ANSI noise stripped. Useful for `instances` table layout and
 * other TTY-only output. Expect provides the PTY on macOS and Linux.
 *
 * `cols` exports a valid COLUMNS by default. `columns` overrides the exported
 * value verbatim (`null` omits COLUMNS), and `ptyCols` sets the PTY ioctl width
 * before exec so fallback sources (COLUMNS vs ioctl vs 100 default) can be
 * distinguished in tests.
 */
export function runPty(binary, args = [], { env = {}, cols = 80, rows = 40, columns = String(cols), ptyCols, timeoutMs = 30000 } = {}) {
  const envPrefix = columns === null ? `env LINES=${rows}` : `env COLUMNS=${columns} LINES=${rows}`;
  const command = [envPrefix, quoteTcl(binary), ...args.map(quoteTcl)].join(' ');
  let spawn;
  if (ptyCols === undefined) {
    spawn = `spawn ${command}`;
  } else {
    const shellCommand = [envPrefix, quoteShell(binary), ...args.map(quoteShell)].join(' ');
    const script = `stty rows ${rows} columns ${ptyCols}; exec ${shellCommand}`;
    spawn = `spawn /bin/sh -c ${quoteTcl(script)}`;
  }
  const scriptLines = [
    'log_user 0',
    `set timeout ${Math.max(1, Math.ceil(timeoutMs / 1000))}`,
    spawn,
    'set output ""',
    'expect {',
    '  -re {(.|\\n)+} { append output $expect_out(0,string); exp_continue }',
    '  eof {}',
    '  timeout { exit 124 }',
    '}',
    'puts -nonewline $output',
  ];
  const expectScript = scriptLines.join('\n');
  const baseEnv = { ...process.env, ...env };
  if (columns === null) delete baseEnv.COLUMNS;
  const result = spawnSync('expect', ['-c', expectScript], {
    env: baseEnv,
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  const text = String(result.stdout || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  return { ...result, text };
}
