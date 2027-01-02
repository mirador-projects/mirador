/* 2027-01-02 feedback prototypes: prototype-only review helpers (not product code). */
(function () {
  const params = new URLSearchParams(location.search);
  if (params.has('capture')) document.documentElement.classList.add('capture');
  const initialTheme = params.get('theme') === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = initialTheme;
  function setParam(name, value) {
    const url = new URL(location.href);
    if (value === null || value === undefined || value === '') url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    history.replaceState(null, '', url);
  }
  function setTheme(theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    setParam('theme', next === 'dark' ? 'dark' : null);
    const btn = document.getElementById('themeToggle');
    if (btn) btn.textContent = next === 'dark' ? '浅色' : '深色';
    return next;
  }
  function whenReady(fn) {
    const run = () => requestAnimationFrame(() => requestAnimationFrame(fn));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(run, run);
    else window.addEventListener('load', run, { once: true });
  }
  window.Proto = {
    params,
    get(name, fallback) { const value = params.get(name); return value === null ? fallback : value; },
    has(name) { return params.has(name); },
    setParam,
    setTheme,
    whenReady,
    wireReview(initialState, onChange) {
      const buttons = Array.from(document.querySelectorAll('[data-proto-state]'));
      const apply = (state) => {
        buttons.forEach((button) => button.setAttribute('aria-pressed', String(button.getAttribute('data-proto-state') === state)));
        onChange(state);
      };
      buttons.forEach((button) => button.addEventListener('click', () => {
        const next = button.getAttribute('data-proto-state');
        setParam('state', next);
        apply(next);
        window.dispatchEvent(new CustomEvent('proto:state', { detail: next }));
      }));
      const themeBtn = document.getElementById('themeToggle');
      if (themeBtn) {
        themeBtn.textContent = document.documentElement.dataset.theme === 'dark' ? '浅色' : '深色';
        themeBtn.addEventListener('click', () => {
          setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
          window.dispatchEvent(new CustomEvent('proto:theme'));
        });
      }
      apply(initialState);
    },
  };
})();
