// swipe up for the next page, down for the one before, at any moment: the outermost page keeps the music and swaps what is on stage
(() => {
  const PAGES = ['index', 'spring', 'summer', 'autumn', 'winter', 'note'], KEY = ['__tw', '__spring', '__summer', '__autumn', '__winter', '__note'], file = location.pathname.split('/').pop() || 'index.html', DEV = /-dev\.html$/.test(file) ? '-dev' : '', at = Math.max(0, PAGES.indexOf(file.replace(/(-dev)?\.html$/, '')));
  const Q = new URLSearchParams(location.search), later = window.setTimeout.bind(window), raf = window.requestAnimationFrame.bind(window); let up = null; try { up = parent !== window && parent.__flip; } catch { }
  // a page that has been left stops completely: no frames, no timers, no sound, and its graphics memory goes back
  let asleep = false; const gls = [], sounds = [], get = HTMLCanvasElement.prototype.getContext;
  window.requestAnimationFrame = f => asleep ? 0 : raf(t => { if (!asleep) f(t); });
  window.setTimeout = (f, ms, ...a) => later(() => { if (!asleep) f(...a); }, ms);
  HTMLCanvasElement.prototype.getContext = function (kind, ...a) { const c = get.call(this, kind, ...a); if (c && /^webgl/.test(kind)) gls.push(c); return c; };
  const AC = window.AudioContext; if (AC) window.AudioContext = class extends AC { constructor(...a) { super(...a); sounds.push(this); } };
  function sleep() { asleep = true; for (const f of document.querySelectorAll('iframe')) { try { f.contentWindow.__flip?.sleep(); } catch { } if (f.id !== 'flipstage') f.remove(); } for (const c of gls) c.getExtension('WEBGL_lose_context')?.loseContext(); for (const s of sounds) s.close().catch(() => 0); }

  // sharpness: as fine as the screen up to 3x, stepping down only when this phone cannot keep up
  const LEVELS = [3, 2.5, 2, 1.4]; let level = 0, stuck = 0, sum = 0, n = 0, fine = 0, half = false; try { level = +sessionStorage.flipLevel || 0; } catch { }
  const dpr = () => Math.min(devicePixelRatio || 1, Q.has('dpr') ? +Q.get('dpr') : LEVELS[level]);
  function pace(s) {
    if (s > .3) { if (++stuck < 4 || level > 2) return ''; stuck = 0; const was = dpr(); level = Math.min(level + 2, 3); sum = n = fine = 0; try { sessionStorage.flipLevel = level; } catch { } return dpr() < was ? 'coarser' : ''; }
    stuck = 0; if (fine > 2) return ''; sum += s; if (++n < 60) return ''; const mean = sum / n; sum = n = 0;
    if (level < 2 ? mean > .024 : half && level < 3 && mean > .038) { const was = dpr(); level++; fine = 0; try { sessionStorage.flipLevel = level; } catch { } return dpr() < was ? 'coarser' : ''; }
    if (level > 1 && !half && mean > .026) { half = true; return 'half'; } fine++; return '';
  }

  let cur = at, ticket = 0, stage = null, veil = null;
  function go(i) {
    if (i < 0 || i >= PAGES.length) return; const mine = ++ticket, first = !veil; cur = i;
    if (first) {
      veil = document.createElement('div'); veil.id = 'flipveil'; const css = document.createElement('style');
      css.textContent = '#flipveil { position: fixed; inset: 0; z-index: 99; background: #000; opacity: 0; pointer-events: none; touch-action: none; transition: opacity .6s ease; } #flipveil.on { opacity: 1; pointer-events: auto; transition: opacity .2s ease; } #flipstage { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; z-index: 98; background: #000; } html.flipped body > :not(#flipstage):not(#flipveil) { display: none !important; }';
      document.head.append(css); document.body.append(veil); void veil.offsetWidth;
    }
    const wait = veil.classList.contains('on') ? 90 : 210; veil.classList.add('on');
    later(() => {
      if (mine !== ticket) return; sleep(); document.documentElement.classList.add('flipped'); stage?.remove(); window.__bgm?.to(1, 1);
      const q = new URLSearchParams(); if (!i) q.set('auto', ''); for (const k of ['letter', 'dpr']) if (Q.has(k)) q.set(k, Q.get(k));
      stage = document.createElement('iframe'); stage.id = 'flipstage'; stage.className = 'on'; stage.allow = 'autoplay; web-share; clipboard-write'; stage.src = PAGES[i] + DEV + '.html' + (q.size ? '?' + q : ''); document.body.append(stage);
      const t0 = Date.now(), look = () => { if (mine !== ticket) return; let p = null; try { p = stage.contentWindow[KEY[i]]; } catch { } if (p && p.ready !== false || Date.now() - t0 > 12000) later(() => mine === ticket && veil.classList.remove('on'), 60); else later(look, 40); }; look();
    }, wait);
  }
  const root = up ? up.root : { go, now: () => cur };
  // swiped before the page is ready to hand over: it runs fast to that point and still plays the crossing; a second swipe cuts straight through
  let hurry = 0, crossed = false; const rush = () => hurry && !asleep ? 4 : 1;
  const F = window.__flip = { root, sleep, dpr, pace, rush, soon: null, patience: 16000, inside: !!up, page: n => n + DEV + '.html', ahead: null, at: () => at, pick: k => /^(about:blank|[a-z0-9-]+\.html)$/.test(Q.get(k) || '') ? Q.get(k) : '' };
  const cross = () => F.ahead?.() ? crossed = true : false;
  function turn(d) {
    const here = up ? at : cur; if (d > 0 && !asleep && cross()) { hurry = 0; return; }
    if (d > 0 && !asleep && !hurry && !crossed && F.soon && F.soon() !== false) { const t0 = hurry = Date.now(), look = () => { if (hurry !== t0 || asleep) return; if (cross()) hurry = 0; else if (Date.now() - t0 > F.patience) { hurry = 0; root.go(here + 1); } else later(look, 50); }; look(); return; }
    hurry = 0; root.go(here + d);
  }

  // ---------- fingers, mouse, wheel, arrow keys ----------
  let from = null;
  const down = (x, y, t) => { const box = t?.closest?.('#slipread'); from = t?.closest?.('button') ? null : { x, y, top: !box || box.scrollTop < 2, end: !box || box.scrollTop + box.clientHeight > box.scrollHeight - 2 }; };
  const move = (x, y) => { if (!from) return; const dy = from.y - y; if (Math.abs(dy) < 52 || Math.abs(dy) < Math.abs(x - from.x) * 1.2) return; const ok = dy > 0 ? from.end : from.top; from = null; if (ok) turn(Math.sign(dy)); };
  const o = { passive: true, capture: true };
  addEventListener('touchstart', e => { if (e.touches.length > 1) from = null; else down(e.touches[0].clientX, e.touches[0].clientY, e.target); }, o);
  addEventListener('touchmove', e => move(e.touches[0].clientX, e.touches[0].clientY), o);
  addEventListener('touchend', () => { from = null; }, o);
  addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') down(e.clientX, e.clientY, e.target); }, o);
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && e.buttons) move(e.clientX, e.clientY); }, o);
  let wheeled = 0; addEventListener('wheel', e => { const n = Date.now(); if (Math.abs(e.deltaY) < 20 || n - wheeled < 700 || e.target.closest?.('#slipread')) return; wheeled = n; turn(Math.sign(e.deltaY)); }, o);
  addEventListener('keydown', e => { const d = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[e.key]; if (d) turn(d); });
})();
