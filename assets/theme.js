// Resolve before painting. The frontier uses the same key and values.
(() => {
  const storageKey = 'pareto.appearance';
  const device = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try { preference = localStorage.getItem(storageKey) } catch {}

  function paint() {
    const mode = ['light','dark'].includes(preference) ? preference : device.matches ? 'dark' : 'light';
    document.documentElement.dataset.appearance = mode;
    for (const button of document.querySelectorAll('#theme button')) {
      button.setAttribute('aria-pressed', String(mode === button.dataset.theme));
    }
  }

  paint();
  device.addEventListener('change', paint);
  document.addEventListener('DOMContentLoaded', () => {
    const group = document.getElementById('theme');
    if (!group) return;
    const icons = {
      light: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
      dark: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z'
    };
    for (const [mode, path] of Object.entries(icons)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.theme = mode;
      button.title = mode === 'light' ? 'Light mode' : 'Dark mode';
      button.setAttribute('aria-label',button.title);
      button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + path + '"/></svg>';
      button.onclick = () => {
        preference = mode;
        paint();
        try { localStorage.setItem(storageKey,mode) } catch {}
      };
      group.append(button);
    }
    paint();
  });
})();
