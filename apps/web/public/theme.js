(() => {
  const storageKey = 'ds-balance.theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const listeners = new Set();
  const normalize = (value) => (value === 'dark' || value === 'light' ? value : 'system');

  let storage;
  let preference = 'system';
  try {
    storage = window.localStorage;
    preference = normalize(storage.getItem(storageKey));
  } catch {
    // Storage can be disabled. Theme changes still work for this page.
  }

  function apply() {
    const dark = preference === 'dark' || (preference === 'system' && system.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    themeColor?.setAttribute('content', dark ? '#151517' : '#4d6bfe');
  }

  function update(value) {
    const next = normalize(value);
    if (preference === next) return;
    preference = next;
    apply();
    for (const listener of listeners) listener();
  }

  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', (event) => {
    if (event.storageArea === storage && (event.key === storageKey || event.key === null)) {
      update(event.newValue);
    }
  });
  window.dsBalanceTheme = {
    getPreference: () => preference,
    setPreference(value) {
      update(value);
      try {
        storage?.setItem(storageKey, preference);
      } catch {
        // The active preference is kept in memory.
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
})();
