(() => {
  const id = (name) => document.getElementById(name);
  const views = [...document.querySelectorAll('.view')];
  function update() {
    const index = id('model').selectedIndex;
    const search = id('search').value.toLowerCase().trim();
    let matches = 0;
    for (const [i, view] of views.entries()) {
      view.hidden = i !== index;
      if (view.hidden) continue;
      for (const row of view.querySelectorAll('tbody tr')) {
        row.hidden = !row.querySelector('th').textContent.toLowerCase().includes(search);
        if (!row.hidden) matches++;
      }
    }
    id('empty').hidden = matches > 0;
    id('hint').hidden = index === 0;
    id('active').textContent = id('model').value;
  }
  id('model').addEventListener('change', update);
  id('search').addEventListener('input', update);
  id('print').onclick = () => window.print();
  update();
})();
