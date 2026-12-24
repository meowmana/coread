// which year to tell: ?r=<id> on the outermost page points at r/<id>/, without it the pages keep their sample numbers
(() => {
  let id = null; for (let w = window; ; w = w.parent) { try { id = new URLSearchParams(w.location.search).get('r'); } catch { break; } if (id || w === w.parent) break; }
  if (!/^[a-z0-9]{12,40}$/.test(id || '')) return;
  const base = 'r/' + id + '/', v = Date.now() + '&tz=' + encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  document.write(`<script src="${base}data.js?${v}"><\/script>`);
})();
window.yearFill = page => {
  const c = window.YEAR?.copy[page]; if (!c) return; const at = s => document.querySelector('#copy ' + s);
  at('.lead').textContent = c.lead; at('.n b').removeAttribute('data-k'); at('.n b').textContent = c.n; at('.n span').textContent = c.unit; at('.sub').innerHTML = c.sub;
};
