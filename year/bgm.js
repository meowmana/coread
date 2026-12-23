// one tune for the whole year, kept as separate instruments that run in step: the outermost page plays, each page inside says which season it is
(() => {
  const PAGE = (location.pathname.split('/').pop() || 'index').replace(/(-dev)?\.html$/, ''); let up = null; try { up = parent !== window && parent.__bgm; } catch { }
  const wake = f => { for (const k of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(k, f, { passive: true }); };
  if (up) { window.__bgm = up; wake(up.start); const t = setInterval(() => { if (!frameElement?.classList.contains('on')) return; clearInterval(t); up.season(PAGE); }, 120); return; }
  const a = new Audio('song.mp3'); let goal = 1, on = false, tick = 0; a.loop = true; a.volume = .8; const start = () => { if (!on || (a.paused && goal && !document.hidden)) a.play().then(() => { on = true; }, () => 0); };
  const to = (v, s = 2) => { const was = goal, from = a.volume, n = Date.now(); goal = v; if (!was && v) a.currentTime = 0; clearInterval(tick); tick = setInterval(() => { const q = Math.min(1, (Date.now() - n) / (Math.max(.02, s) * 1000)); a.volume = from + (v * .8 - from) * q; if (q === 1) clearInterval(tick); }, 40); };
  wake(start); document.addEventListener('visibilitychange', () => { if (on) document.hidden ? a.pause() : a.play().catch(() => 0); });
  window.__bgm = { to, start, season() { }, state: () => [a.paused, +a.currentTime.toFixed(1), +a.volume.toFixed(2)] };
})();
