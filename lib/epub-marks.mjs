export const markStyles = `
.hl { background: #fce4ec; }
.pencil { text-decoration: underline; -webkit-text-decoration: underline wavy #787878; text-decoration: underline wavy #787878; text-underline-offset: 0.18em; }`;

// Prepare in reading order so marks can cross chapter boundaries.
export function prepareMarks(paras, comments, highlights) {
  // Use the reader's full, heading-stripped UTF-16 coordinates, before XML escaping.
  const byIdx = new Map();
  for (const p of paras) {
    p.text = p.content.replace(/^#+\s*/, '');
    byIdx.set(p.idx, p);
  }
  const addEdge = (p, at, kind, delta) => {
    p.edges ??= new Map();
    if (!p.edges.has(at)) p.edges.set(at, { hl: 0, pencil: 0 });
    p.edges.get(at)[kind] += delta;
  };
  const validOffset = (text, at) => Number.isSafeInteger(at) && at >= 0 && at <= text.length &&
    !/[\uDC00-\uDFFF]/.test(text.charAt(at));
  const addRange = (row, kind) => {
    const first = byIdx.get(row.paragraph_idx);
    const last = byIdx.get(row.sel_end_para_idx ?? row.paragraph_idx);
    if (!first || !last || first.idx > last.idx) return;
    let { sel_start_idx: start, sel_end_idx: end } = row;
    if (start == null || end == null) return;
    // /comment can auto-locate quotes in the raw heading. Correct only an exact raw-only match.
    if (kind === 'hl' && first === last && first.text !== first.content && row.selected_text &&
        first.text.slice(start, end) !== row.selected_text && first.content.slice(start, end) === row.selected_text) {
      const prefix = first.content.length - first.text.length;
      start -= prefix;
      end -= prefix;
    }
    // Tolerate only the one-unit overrun seen in legacy single-paragraph notes.
    if (kind === 'hl' && first === last && end === last.text.length + 1) end = last.text.length;
    if (!validOffset(first.text, start) || !validOffset(last.text, end) ||
        start === first.text.length || !end || (first === last && start >= end)) return;
    addEdge(first, start, kind, 1);
    addEdge(last, end, kind, -1);
  };
  for (const c of comments) if (!c.reply_to) addRange(c, 'hl');
  for (const h of highlights) addRange(h, 'pencil');

  // Carry counts across paragraphs. Only split text where the visible styles change.
  let hl = 0, pencil = 0, carryInk = '';
  for (const p of paras) {
    if (!p.edges && !carryInk) continue;
    p.initialInk = carryInk;
    if (!p.edges) continue;
    for (const [at, delta] of [...p.edges].sort(([a], [b]) => a - b)) {
      hl += delta.hl;
      pencil += delta.pencil;
      const next = [hl > 0 && 'hl', pencil > 0 && 'pencil'].filter(Boolean).join(' ');
      if (next === carryInk) continue;
      p.inkAt ??= new Map();
      p.inkAt.set(at, next);
      carryInk = next;
    }
  }
}

// Keep image tokens atomic even when a selection cuts through a token.
export function renderMarkedText(p, esc) {
  const { text } = p;
  const boundaries = new Set([0, text.length, ...(p.inkAt?.keys() || [])]);
  const images = new Map();
  for (const match of text.matchAll(/\[IMG:([^\]]+)\]/g)) {
    images.set(match.index, match);
    boundaries.add(match.index);
    boundaries.add(match.index + match[0].length);
  }
  const points = [...boundaries].sort((a, b) => a - b);
  let ink = p.initialInk || '';
  let html = '', imageEnd = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i];
    ink = p.inkAt?.get(start) ?? ink;
    if (start < imageEnd) continue;
    const image = images.get(start);
    if (image) {
      imageEnd = start + image[0].length;
      html += `<img src="images/${esc(image[1])}" alt="" style="display:block;max-width:100%;margin:1em auto"/>`;
    } else {
      const piece = esc(text.slice(start, points[i + 1]));
      html += ink ? `<span class="${ink}">${piece}</span>` : piece;
    }
  }
  return html;
}
