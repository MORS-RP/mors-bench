(() => {
  const id = (name) => document.getElementById(name);
  const all = (selector) => [...document.querySelectorAll(selector)];
  id('print').addEventListener('click', () => window.print());
  const plots = all('[data-plot]');
  id('metric').addEventListener('change', () => {
    for (const chart of plots) chart.hidden = chart.dataset.plot !== id('metric').value;
  });
  const filters = ['focus', 'model', 'scenario'].map(id).filter(Boolean);
  const rows = all('.turn');
  function filter() {
    const model = id('model')?.value,
      scenario = id('scenario')?.value;
    for (const row of rows) {
      row.hidden =
        (id('focus').value !== 'all' && row.dataset[id('focus').value] !== 'true') ||
        (model && model !== row.dataset.model) ||
        (scenario && scenario !== row.dataset.scenario) ||
        false;
    }
    id('empty').hidden = rows.some((row) => !row.hidden);
  }
  for (const input of filters) input.addEventListener('change', filter);
  filter();
  function reveal(hash) {
    if (/^#challenge-\d+-\d+$/.test(hash)) {
      const pair = id(hash.slice(1));
      if (!pair) return;
      pair.open = true;
      pair.querySelector('summary').focus({ preventScroll: true });
      pair.scrollIntoView({ block: 'start' });
      return;
    }
    if (!/^#line-\d+$/.test(hash)) return;
    const target = id(hash.slice(1));
    if (!target) return;
    if (target.hidden) {
      for (const input of filters) input.selectedIndex = 0;
      filter();
    }
    target.open = true;
    target.querySelector('summary').focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  }
  all('.links a, #long-context a').forEach((link) => link.addEventListener('click', () => reveal(link.hash)));
  window.addEventListener('hashchange', () => reveal(location.hash));
  reveal(location.hash);
  let restore;
  window.addEventListener('beforeprint', () => {
    if (restore) return;
    const saved = rows.map((row) => [row, row.hidden, row.open]);
    for (const row of rows) {
      row.hidden = false;
      row.open = row.dataset.flag === 'true';
    }
    restore = () => {
      for (const [row, hidden, open] of saved) {
        row.hidden = hidden;
        row.open = open;
      }
    };
  });
  window.addEventListener('afterprint', () => {
    restore?.();
    restore = null;
  });
})();
