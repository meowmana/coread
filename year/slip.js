// one receipt per machine that read along: drawn once on a tall canvas, then fed out of the platen a line at a time, torn off, held up to read
(() => {
  const W = 320, SCALE = 2.5, M = 26, INK = '#1d1a1c', DIM = '#7d756b', PAPER = '#ece5d6';
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const css = document.createElement('style'); css.textContent = `#slipask button, #slipdo button { all: unset; cursor: pointer; font: 14px/1 Elite, SlipSong, "Songti SC", serif; color: #cfc8ba; letter-spacing: .12em; padding: 14px 13px; white-space: nowrap; -webkit-tap-highlight-color: transparent; }
  #slipask, .slipname { align-items: baseline; } #slipask { position: fixed; left: 50%; bottom: env(safe-area-inset-bottom, 0px); transform: translateX(-50%); opacity: 0; transition: opacity 1.4s; pointer-events: none; z-index: 5; display: flex; flex-wrap: wrap; justify-content: center; width: max-content; max-width: 100vw; } #slipask.on { opacity: .85; pointer-events: auto; }
  #slip { position: fixed; overflow: hidden; z-index: 3; } #slip img { position: absolute; left: 0; width: 100%; display: block; -webkit-user-select: auto; user-select: auto; -webkit-touch-callout: default; }
  #slip:after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 26px; background: linear-gradient(transparent, rgba(0,0,0,.55)); }
  #slipread { position: fixed; inset: 0; overflow-y: auto; overflow-x: hidden; z-index: 4; background: rgba(0,0,0,0); transition: background .9s; touch-action: pan-y; -webkit-overflow-scrolling: touch; } #slipread.on { background: rgba(0,0,0,.72); } #slipread .sheet { position: relative; margin: 9vh auto 120px; width: min(86vw, 380px); transform-origin: 50% 0; } #slipread img { display: block; width: 100%; -webkit-touch-callout: default; -webkit-user-select: auto; user-select: auto; }
  #slipdo { position: fixed; left: 0; right: 0; bottom: 0; z-index: 6; display: flex; justify-content: center; flex-wrap: wrap; gap: 4px; padding: 26px 0 max(14px, env(safe-area-inset-bottom)); background: linear-gradient(transparent, rgba(0,0,0,.9) 45%); opacity: 0; pointer-events: none; transition: opacity .8s; } #slipdo.on { opacity: 1; pointer-events: auto; } #slipdo button { color: #ece5d6; }
  #slipask button.slipname { padding: 14px 5px 14px 2px; } #slipask button.say { padding: 14px 0; } #slipask button.say:first-child { padding-left: 14px; } #slipask button.say:last-child { padding-right: 14px; } .slipname i { display: inline-block; margin-left: 5px; border: 3.5px solid transparent; border-top-color: currentColor; border-bottom: 0; vertical-align: .18em; opacity: .7; }
  #slipread .slipname { all: unset; position: absolute; cursor: pointer; box-sizing: border-box; color: #7d756b; opacity: 0; transition: opacity .6s; -webkit-tap-highlight-color: transparent; } #slipread .slipname.on { opacity: 1; } #slipread .slipname i { position: absolute; right: 12px; top: 50%; margin: -1px 0 0; border-width: 5px 5px 0; opacity: .8; }
  #sliplist { position: fixed; z-index: 8; min-width: 84px; max-width: 70vw; max-height: 44vh; overflow-y: auto; box-sizing: border-box; padding: 5px 0; background: #f3eddf; box-shadow: 0 6px 22px rgba(0,0,0,.38), 0 0 0 .5px rgba(60,48,36,.25); opacity: 0; transform: translateY(4px); transition: opacity .18s, transform .18s; } #sliplist.on { opacity: 1; transform: none; }
  #sliplist button { all: unset; display: block; box-sizing: border-box; width: 100%; padding: 13px 20px; cursor: pointer; font: 16px/1.1 Elite, SlipSong, "Songti SC", serif; color: #1d1a1c; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; -webkit-tap-highlight-color: transparent; } #sliplist button.now { color: #a89f92; }`; document.head.append(css);
  // a scrap of paper with the names on it, hung from the one you touched
  function choose(el, names, now, pick) {
    const was = document.getElementById('sliplist'); if (was) { was.shut(); return; }
    const d = document.createElement('div'); d.id = 'sliplist'; const out = e => { if (!d.contains(e.target) && !el.contains(e.target)) d.shut(); };
    d.shut = () => { removeEventListener('pointerdown', out, true); d.id = ''; d.remove(); };
    for (const n of names) { const b = document.createElement('button'); b.textContent = n; if (n === now) b.className = 'now'; b.onclick = () => { d.shut(); if (n !== now) pick(n); }; d.append(b); }
    document.body.append(d); const r = el.getBoundingClientRect(), up = r.top > innerHeight / 2; d.style.left = Math.max(12, Math.min(r.left, innerWidth - d.offsetWidth - 12)) + 'px'; d.style.top = (up ? r.top - d.offsetHeight + 4 : r.bottom - 2) + 'px';
    void d.offsetWidth; d.classList.add('on'); addEventListener('pointerdown', out, true);
  }
  const make = D => {
  const title = D.letter ? (D.to ? D.to + '的信' : '年末的信') : D.to + '的小票';
  const stops = [], cv = document.createElement('canvas'), F = (n, w) => `${n}px Elite, SlipSong, "Songti SC", "Noto Serif SC", serif`;
  // plain: black on white, no grain, no torn edge, for a receipt printer that only knows ink or no ink
  function draw(cv, plain) {
    const ink = c => plain ? '#000' : c, sharp = plain ? 3.6 : SCALE;
    let x = cv.getContext('2d', { willReadFrequently: true }), H = 0; const wrap = (t, n, w) => { x.font = F(n); const out = []; let l = ''; for (const ch of t) { if (ch === ' ' && !l && out.length) continue; if (x.measureText(l + ch).width > w && !/[，。、！？」）：；”]/.test(ch)) { const m = /[\w'’-]/.test(ch) && /[\w'’-]+$/.exec(l), at = m && m.index ? m.index : l.length; out.push(l.slice(0, at).trimEnd()); l = l.slice(at); } l += ch; } if (l) out.push(l); return out; };
    const paint = live => {
      let y = 44; const line = (t, n, o = {}) => { const { col = INK, at = M, right, gap = n * 1.62, mid } = o; if (live) { x.font = F(n); x.fillStyle = ink(col); x.textAlign = mid ? 'center' : right ? 'right' : 'left'; x.fillText(t, mid ? W / 2 : right ? W - M : at, y); } if (!o.stay) { y += gap; stops.push(y - n * .3); } };
      const rule = () => { y += 2; if (live) { x.fillStyle = ink(DIM); x.font = F(11); x.textAlign = 'left'; let r = ''; while (x.measureText(r + '-').width < W - 2 * M) r += '-'; x.fillText(r, M, y); } y += 24; stops.push(y - 8); };
      const para = (t, n, o = {}) => { for (const l of wrap(t, n, W - M - (o.at ?? M))) line(l, n, o); };
      if (D.letter) { const t = D.letter.trim().split('\n').map(l => l.trimEnd()); if (/^[\d.\-/年月日 ]+$/.test(t[0])) line(t.shift(), 13, { col: DIM, gap: 16 }), rule(); while (t[0] === '') t.shift(); y += 6; for (const l of t) { if (!l) { y += 17; continue; } const by = /^\s*(——|—|--)\s*(.+)$/.exec(l); if (by) line('——' + by[2], 17, { right: 1, gap: 28 }); else para(l, 17, { gap: 30 }); } y += 8; stops.push(y); return y; }
      line('致 ' + D.to, 23, { gap: 40 }); line('你可能忘记了，', 18); line('但脚印还记得。', 18, { gap: 36 }); line(D.span.join(' — '), 13, { col: DIM, gap: 16 }); rule();
      line('时期', 12, { col: DIM, stay: 1 }); line('批注', 12, { col: DIM, right: 1, stay: 1 }); line('书名', 12, { col: DIM, at: M + 46, gap: 25 });
      for (const [d, t, n] of D.books) { line(d, 12, { col: DIM, stay: 1 }); line(String(n), 13, { right: 1, stay: 1 }); x.font = F(13.5); let s = t; const room = W - 2 * M - 46 - 40; while (x.measureText(s).width > room) s = s.slice(0, -1); line(s === t ? s : s.slice(0, -1) + '…', 13.5, { at: M + 46, gap: 22.5 }); }
      rule(); const head = (a, b) => { line(b, 12, { right: 1, stay: 1, col: DIM }); line(a, 12.5, { col: DIM, gap: 25 }); }, src = t => { line('《' + t + '》', 12.5, { col: DIM, at: M - 6, gap: 34 }); };
      head('写下的第一句', D.first.at); if (D.first.on) para(D.first.on, 13.5, { col: DIM, gap: 23 }); para(D.first.say, 17, { gap: 28 }); src(D.first.book);
      head('熬得最晚的一句', D.late.at); para(D.late.say, 17, { gap: 28 }); src(D.late.book);
      if (D.hot) { head('来回最多的一楼，' + D.hot.n + ' 层', D.hot.at); for (const [w, t] of D.hot.talk) { line(w, 12.5, { col: DIM, gap: 24 }); para(t, 17, { gap: 28 }); y += 4; } src(D.hot.book); }
      else { head('写得最长的一条，' + D.long.n + ' 字', D.long.at); para(D.long.say, 17, { gap: 28 }); src(D.long.book); }
      y -= 6; rule();
      const [b, n, k] = D.sum; for (const [a, v] of [['书', b + ' 本'], ['写在页边的话', n + ' 条'], ['加起来', k + ' 字']]) { line(v, 15, { right: 1, stay: 1 }); line(a, 15, { gap: 27 }); }
      y += 34; stops.push(y); return y;
    };
    x.font = F(12); H = paint(false); stops.length = 0; const S = Math.min(sharp, Math.sqrt(16e6 / (W * (H + 8)))); cv.width = Math.floor(W * S); cv.height = Math.floor((H + 8) * S); x = cv.getContext('2d'); x.scale(S, S); if (plain) { x.fillStyle = '#fff'; x.fillRect(0, 0, W, H + 8); paint(true); return H; } x.fillStyle = PAPER; x.beginPath(); x.moveTo(0, 0); x.lineTo(W, 0); x.lineTo(W, H);
    for (let i = 0, n = 40; i <= n; i++) x.lineTo(W - i * W / n, H + (i % 2 ? 6 : 0)); x.closePath(); x.fill(); x.save(); x.clip();
    for (let i = 0; i < H * 6; i++) { x.fillStyle = Math.random() < .5 ? 'rgba(120,100,70,.055)' : 'rgba(255,255,255,.07)'; x.fillRect(Math.random() * W, Math.random() * H, .4 + Math.random(), .4 + Math.random()); }
    paint(true); x.globalCompositeOperation = 'lighten'; x.fillStyle = PAPER; for (let i = 0; i < H * 9; i++) { x.globalAlpha = .15 + Math.random() * .4; x.fillRect(Math.random() * W, Math.random() * H, .3 + Math.random() * .7, .3 + Math.random() * .7); } x.restore(); return H;
  }
  const words = () => D.letter ? D.letter.trim() : [`致 ${D.to}`, '你可能忘记了，但脚印还记得。', D.span.join(' — '), '', ...D.books.map(([d, t, n]) => `${d} 《${t}》 ${n} 条`), '', `写下的第一句（${D.first.at}《${D.first.book}》）：${D.first.on ? '原文「' + D.first.on + '」，' : ''}${D.first.say}`, `熬得最晚的一句（${D.late.at}《${D.late.book}》）：${D.late.say}`, ...(D.hot ? [`来回最多的一楼（${D.hot.at}《${D.hot.book}》，${D.hot.n} 层）：`, ...D.hot.talk.map(([w, t]) => `${w}：${t}`)] : [`写得最长的一条（${D.long.at}《${D.long.book}》，${D.long.n} 字）：${D.long.say}`]), '', `${D.sum[0]} 本书，写在页边的话 ${D.sum[1]} 条，加起来 ${D.sum[2]} 字`].join('\n');
  let H = 0, img = null, url = '', bare = '';
  async function ready() { await Promise.race([Promise.all([document.fonts.load('17px Elite', '2026'), document.fonts.load('17px SlipSong', words() + '——你可能忘记了但脚印还记得时期批注书名来回最多的一楼层本写在页边的话加起来条字')]), new Promise(r => setTimeout(r, 15000))]); H = draw(cv); url = cv.toDataURL('image/png'); img = new Image(); img.alt = title; await new Promise(r => { img.onload = img.onerror = r; img.src = url; }); }
  // mouth(): where the paper leaves the machine {x, y, w} in css px; tick(): one line's worth of noise
  function print({ mouth, tick, tear, still, more = [], back }) {
    const box = document.createElement('div'); box.id = 'slip'; box.append(img); document.body.append(box); const { x, y, w } = mouth(), k = w / W; Object.assign(box.style, { left: x - w / 2 + 'px', width: w + 'px', top: 0, height: y + 'px' });
    const steps = stops.map(s => s * k); let i = 0, from = 0, now = 0, t = 0, dur = 0, rest = .25; const put = v => { img.style.top = y - v + 'px'; }; put(0);
    return new Promise(done => { const go = dt => { if (rest > 0) { rest -= dt; return true; } if (dur) { t = Math.min(1, t + dt / dur); now = from + (steps[i - 1] - from) * t * (2 - t); put(now); if (t < 1) return true; dur = 0; rest = i < 5 ? .16 : i < 9 ? .07 : .012; return true; } if (i >= steps.length) { tear(); done(); return false; } from = now; dur = i < 5 ? .16 : i < 9 ? .10 : .052; t = 0; tick(i); i++; return true; };
      let last = performance.now(); const f = n => { let dt = Math.min(.05, (n - last) / 1000), on = true; last = n; for (let q = 0; q < 4 && on; q++) on = go(dt / 4); if (on) requestAnimationFrame(f); }; if (still !== undefined) { for (let s = 0; s < still; s += .004) if (!go(.004)) break; } else requestAnimationFrame(f); }).then(() => read(box, x, y, w, more, back));
  }
  function read(box, x, y, w, more, back) {
    const r = document.createElement('div'), p = document.createElement('div'), pic = img.cloneNode(); r.id = 'slipread'; p.className = 'sheet'; pic.removeAttribute('style'); p.append(pic); r.append(p); document.body.append(r); const b = p.getBoundingClientRect(), k = w / b.width, h = H * w / W, end = y - h; box?.remove();
    // it is torn off where it hangs, then brought up to the eyes; long ones start at the top
    if (!box) p.animate([{ opacity: 0, transform: 'translateY(46px)' }, {}], { duration: 900, easing: 'cubic-bezier(.2,.7,.2,1)' }); else p.animate([{ transform: `translate(${x - (b.left + b.width / 2)}px, ${end - b.top}px) scale(${k})` }, { transform: `translate(${x - (b.left + b.width / 2) + 5}px, ${end - b.top - 16}px) scale(${k}) rotate(.7deg)`, offset: .16, easing: 'cubic-bezier(.5,0,.15,1)' }, { transform: 'none' }], { duration: 1700, easing: 'ease-out' }); requestAnimationFrame(() => r.classList.add('on'));
    const bar = document.createElement('div'); bar.id = 'slipdo'; const a = document.createElement('button'), c = document.createElement('button'), e = document.createElement('button'); a.textContent = '存成图'; e.textContent = '打印版'; c.textContent = '复制成字'; bar.append(a, e, c);
    if (more.length) {
      const m = document.createElement('button'), x = cv.getContext('2d'); m.className = 'slipname'; m.setAttribute('aria-label', '换个人'); m.append(document.createElement('i')); x.font = F(23); const z = Math.min(W - M, x.measureText('致 ' + D.to).width + 40);
      Object.assign(m.style, { left: M / W * 100 + '%', width: z / W * 100 + '%', top: b.width * 10 / W + 'px', height: b.width * 48 / W + 'px' }); p.append(m); setTimeout(() => m.classList.add('on'), 1700);
      m.onclick = () => choose(m, __slips.map(o => o.to), D.to, n => { bar.classList.remove('on'); r.classList.remove('on'); p.animate([{}, { opacity: 0, transform: 'translateY(-40px)' }], { duration: 600, easing: 'ease-in', fill: 'forwards' }); setTimeout(() => { r.remove(); bar.remove(); more.find(o => o[0] === n)[1](); }, 700); });
      r.addEventListener('scroll', () => document.getElementById('sliplist')?.shut(), { passive: true });
    }
    { const z = document.createElement('button'); z.textContent = '放回去'; bar.append(z); z.onclick = () => { bar.classList.remove('on'); r.classList.remove('on'); p.animate([{}, { opacity: 0, transform: 'translateY(46px)' }], { duration: 450, easing: 'ease-in', fill: 'forwards' }); setTimeout(() => { r.remove(); bar.remove(); back?.(); }, 480); }; }
    document.body.append(bar); setTimeout(() => bar.classList.add('on'), box ? 1500 : 500);
    const said = (el, t, was) => { el.textContent = t; setTimeout(() => { el.textContent = was; }, 1800); };
    // only the share sheet of an iPhone or iPad can put a picture into the album; everywhere else a plain download lands where people look for it
    let saving = false; const save = async (a, was, url, pre) => {
      if (saving) return; saving = true; pic.src = url;
      try {
        const s = atob(url.slice(url.indexOf(',') + 1)), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        const f = new File([u], pre + title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') + '.png', { type: 'image/png' });
        if (IOS && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
        const l = document.createElement('a'); l.href = URL.createObjectURL(f); l.download = f.name; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(l.href), 60000); said(a, matchMedia('(pointer: fine)').matches ? '没存上就右键图' : '没存上就长按图', was);
      } finally { saving = false; }
    };
    a.onclick = () => save(a, '存成图', url, ''); e.onclick = () => { if (!bare) { const kept = stops.slice(), k = document.createElement('canvas'); draw(k, true); stops.splice(0, stops.length, ...kept); bare = k.toDataURL('image/png'); } return save(e, '打印版', bare, '打印版_'); };
    c.onclick = async () => { const t = words(); let ok = true; try { await navigator.clipboard.writeText(t); } catch { const q = document.createElement('textarea'); q.value = t; document.body.append(q); q.select(); ok = document.execCommand('copy'); q.remove(); } said(c, ok ? '复制好了' : '没复制上，再点一次', '复制成字'); };
  }
  return { ready, print, words, open: back => read(null, 0, 0, W, [], back), to: D.to, canvas: cv, size: () => [W, H] };
  };
  window.__sliplet = (letter, to) => make({ letter, to }); window.__slipchoose = choose; window.__slips = (window.SLIPS || [window.SLIP]).filter(Boolean).map(make);
})();
