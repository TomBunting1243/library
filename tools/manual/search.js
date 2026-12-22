(() => {
  'use strict';

  const topics = document.querySelector('details.sidebar');
  if (topics && window.matchMedia) {
    const narrow = window.matchMedia('(max-width: 860px)');
    const update = () => { topics.open = !narrow.matches; };
    update();
    topics.dataset.responsive = '';
    if (narrow.addEventListener) narrow.addEventListener('change', update);
    else narrow.addListener(update);
  }

  const search = document.querySelector('.manual-search');
  const input = search?.querySelector('#manual-search');
  const results = document.querySelector('.search-results');
  if (!input || !results || !Array.isArray(window.libraryManualIndex)) return;

  const normalize = text => (text || '').normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const root = new URL(document.body.dataset.root || './', document.baseURI);
  const pages = [];
  for (const page of window.libraryManualIndex) {
    // Resolve only generated HTML paths beneath this copy of the manual.
    if (!/^[a-z0-9_./-]+\.html$/i.test(page.url) || page.url.startsWith('/') || page.url.includes('..')) continue;
    const sections = (page.headings || []).map(heading => ({
      name: heading.text, id: heading.id, key: normalize(heading.text), body: normalize(heading.body),
    }));
    pages.push({
      title: page.title, key: normalize(page.title), label: normalize(page.label),
      url: new URL(page.url, root), body: normalize(page.text), sections,
    });
  }
  if (!pages.length) return;

  const status = document.createElement('div');
  status.className = 'search-status';
  status.setAttribute('role', 'status');
  search.append(status);
  results.id = 'manual-results';
  input.setAttribute('aria-controls', results.id);
  input.setAttribute('autocomplete', 'off');

  // Rank a page once. Only link into a section when it contains the match.
  function matches(query) {
    const terms = [...new Set(query.split(' '))];
    const all = value => terms.every(term => value.includes(term));
    function rank(value) {
      if (value === query) return 100;
      if (value.startsWith(query)) return 80;
      if (value.includes(query)) return 60;
      return all(value) ? 40 : 0;
    }
    const hits = [];
    for (const page of pages) {
      const names = page.key + ' ' + page.label;
      let score = Math.max(rank(page.key), rank(page.label));
      let section;
      for (const part of page.sections) {
        const heading = rank(part.key);
        const candidate = heading ? heading - 5
          : all(names + ' ' + part.key) ? 35
          : part.body.includes(query) ? 30
          : all(part.body) ? 25
          : all(names + ' ' + part.key + ' ' + part.body) ? 15 : 0;
        if (candidate > score) {
          score = candidate;
          section = part;
        }
      }
      if (!score && all(names + ' ' + page.body)) score = 10;
      if (score) hits.push({page, section, score});
    }
    return hits.sort((a, b) => b.score - a.score);
  }

  function dismiss() {
    results.hidden = true;
    results.replaceChildren();
    status.textContent = '';
  }

  function show() {
    const query = normalize(input.value);
    if (!query) return dismiss();
    const hits = matches(query);
    results.replaceChildren();
    for (const {page, section} of hits.slice(0, 8)) {
      const link = document.createElement('a');
      const target = new URL(page.url);
      if (section?.id) target.hash = section.id;
      link.href = target.href;
      const title = document.createElement('strong');
      title.textContent = page.title;
      link.append(title);
      if (section?.name) {
        const detail = document.createElement('span');
        detail.textContent = section.name;
        link.append(detail);
      }
      results.append(link);
    }
    const message = hits.length > 8 ? 'Showing 8 of ' + hits.length + ' results'
      : hits.length ? hits.length + (hits.length === 1 ? ' result' : ' results')
      : 'No matching topics. Try another word.';
    if (!hits.length) results.textContent = message;
    results.hidden = false;
    status.textContent = message;
  }

  input.addEventListener('input', show);
  document.addEventListener('keydown', event => {
    if (event.target !== input && !results.contains(event.target)) return;
    if (event.isComposing || results.hidden || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      input.value = '';
      input.focus();
      dismiss();
    } else if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      results.querySelector('a')?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const down = event.key === 'ArrowDown';
      const target = event.target === input ? (down ? results.firstElementChild : results.lastElementChild)
        : (down ? event.target.nextElementSibling : event.target.previousElementSibling) || input;
      if (target) {
        event.preventDefault();
        target.focus();
      }
    }
  });
  if (input.value) show();
  search.hidden = false;
})();
