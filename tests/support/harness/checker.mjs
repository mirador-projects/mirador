// Assertion checker with Wave 1 failure diagnostics (`t.eq`/`t.includes`/
// `t.excludes` keep the optional detail payload in the printed FAIL line).

export function createChecker(suite) {
  let pass = 0;
  let fail = 0;
  const check = (name, ok, detail = '') => {
    if (ok) {
      pass += 1;
      console.log(`  \x1b[32mok\x1b[0m   ${name}`);
    } else {
      fail += 1;
      console.log(`  \x1b[31mFAIL\x1b[0m ${name}${detail ? ` (${detail})` : ''}`);
    }
    return Boolean(ok);
  };
  const withDetail = (detail) => {
    if (detail === undefined || detail === null || detail === '') return '';
    return ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
  };
  check.eq = (name, actual, expected, detail) =>
    check(name, JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}${withDetail(detail)}`);
  check.includes = (name, haystack, needle, detail) =>
    check(name, String(haystack).includes(needle), `missing ${JSON.stringify(needle)}${withDetail(detail)}`);
  check.excludes = (name, haystack, needle, detail) =>
    check(name, !String(haystack).includes(needle), `unexpected ${JSON.stringify(needle)}${withDetail(detail)}`);
  check.finish = () => {
    console.log(`\n[${suite}] PASS=${pass} FAIL=${fail}`);
    return { pass, fail };
  };
  return check;
}
