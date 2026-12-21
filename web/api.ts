export const BASE = window.location.origin + (window.location.pathname.match(/^\/coread/) ? '/coread' : '');

// Owner key for the locked reading room: open the page once with ?owner_key=... and this browser remembers it.
export const ROOM_OWNER_KEY = (() => {
  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get('owner_key');
    if (fromUrl !== null) {
      localStorage.setItem('coread-owner-key', fromUrl);
      url.searchParams.delete('owner_key');
      history.replaceState(null, '', url.toString());
    }
    return localStorage.getItem('coread-owner-key') || '';
  } catch { return ''; }
})();

export interface BookHighlight {
  id: number;
  book_id: number;
  book_title?: string;
  reader: string;
  from_who: string;
  paragraph_idx: number;
  sel_start_idx: number;
  sel_end_idx: number;
  sel_end_para_idx: number | null;
  selected_text: string;
  created_at: string;
}

async function request(path: string, opts?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY },
    ...opts,
  });
  if (!res.ok) throw Object.assign(new Error(`${res.status} ${res.statusText}`), { status: res.status });
  return res.json();
}

export const api = {
  readingState: () => request('/v1/reading-state'),
  backup: async (action: 'export' | 'preview' | 'restore', body: any) => {
    const res = await fetch(`${BASE}/v1/backup/${action}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY, 'x-coread-backup': '1' }, body: JSON.stringify(body) });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || '备份操作失败');
    return result;
  },
  recordReadingCheckpoint: (bookId: number, checkpoint: any) =>
    request(`/v1/books/${bookId}/reading-time`, { method: 'POST', keepalive: true, body: JSON.stringify(checkpoint) }),
  fetchBooks: () => request('/v1/books'),
  fetchBookDetail: (bookId: number, page = 1) =>
    // 服务端优先使用浏览器同步的真实页表；page 是阅读器显示页码。
    request(`/v1/books/${bookId}?page=${page}`),
  fetchBookSlice: (bookId: number, start = 0, count = 30) =>
    request(`/v1/books/${bookId}/slice?start=${start}&count=${count}`),
  addBookComment: (bookId: number, data: any) =>
    request(`/v1/books/${bookId}/comment`, { method: 'POST', body: JSON.stringify(data) }),
  deleteBookComment: (commentId: number) =>
    request(`/v1/books/comment/${commentId}`, { method: 'DELETE' }),
  fetchBookHighlights: (bookId: number): Promise<{ highlights: BookHighlight[] }> =>
    request(`/v1/books/${bookId}/highlights`),
  fetchAllHighlights: (): Promise<{ highlights: BookHighlight[] }> =>
    request('/v1/books/highlights'),
  addBookHighlight: (bookId: number, data: {
    paragraph_idx: number;
    sel_start_idx: number;
    sel_end_idx: number;
    sel_end_para_idx?: number;
    selected_text: string;
  }): Promise<{ ok: boolean; id: number; created: boolean; highlight: BookHighlight }> =>
    request(`/v1/books/${bookId}/highlights`, { method: 'POST', body: JSON.stringify(data) }),
  convertHighlightToComment: (bookId: number, highlightId: number, content: string) =>
    request(`/v1/books/${bookId}/highlights/${highlightId}`, { method: 'PATCH', body: JSON.stringify({ content }) }),
  deleteBookHighlight: (bookId: number, highlightId: number): Promise<{ ok: boolean; deleted: number }> =>
    request(`/v1/books/${bookId}/highlights/${highlightId}`, { method: 'DELETE' }),
  exportHighlightsMd: async (bookId?: number, humanName?: string): Promise<Blob> => {
    const path = bookId != null ? `/v1/books/${bookId}/highlights?format=md` : '/v1/books/highlights?format=md';
    const headers: Record<string, string> = { 'x-owner-key': ROOM_OWNER_KEY };
    if (humanName) headers['x-coread-human-name'] = encodeURIComponent(humanName);
    const res = await fetch(`${BASE}${path}`, { headers });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw Object.assign(new Error(`${res.status} ${text || res.statusText}`), { status: res.status });
    }
    return res.blob();
  },
  syncBookPagination: (bookId: number, data: any) =>
    request(`/v1/books/${bookId}/pagination`, { method: 'POST', body: JSON.stringify(data) }),
  updateBookProgress: (bookId: number, paragraphIdx: number, paragraphOffset = 0) =>
    request(`/v1/books/${bookId}/progress`, {
      method: 'PATCH',
      body: JSON.stringify({ paragraph_idx: paragraphIdx, paragraph_offset: paragraphOffset }),
    }),
  createBook: (data: any) =>
    request('/v1/books', { method: 'POST', body: JSON.stringify(data) }),
  // 二进制直传：文件原始字节直接做body，不再base64进JSON（省33%传输+双端编解码）
  uploadBookFile: (file: Blob, title: string, format: string) =>
    request(`/v1/books?${new URLSearchParams({ title, format })}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-owner-key': ROOM_OWNER_KEY },
      body: file,
    }),
  touchBookOpen: (bookId: number) =>
    request(`/v1/books/${bookId}/open`, { method: 'POST' }),
  recordReadingTime: (bookId: number, seconds: number, readingDate: string) =>
    request(`/v1/books/${bookId}/reading-time`, {
      method: 'POST', keepalive: true,
      body: JSON.stringify({ seconds, reading_date: readingDate }),
    }),
  markBookFinished: (bookId: number, finishedDate: string) =>
    request(`/v1/books/${bookId}/finish`, {
      method: 'POST', body: JSON.stringify({ finished_date: finishedDate }),
    }),
  fetchReadingStats: (today: string, reader = 'tongbao', bookId?: number) => {
    const params = new URLSearchParams({ today, reader });
    if (bookId != null) params.set('book_id', String(bookId));
    return request(`/v1/reading-stats?${params}`);
  },
  mergeReader: async (body: { dryRun: true; humanName: string; moves: { from: string; to: string }[] } | { token: string; confirmed: true }) => {
    const res = await fetch(`${BASE}/v1/reading-room/merge-reader`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY }, body: JSON.stringify(body) });
    const result = await res.json();
    if (!res.ok) throw new Error(result.message || result.error || '无法合并，请重新预览');
    return result;
  },
  addReadingNote: (data: { content: string; book_id?: number; reading_date?: string; from_who?: string }) =>
    request('/v1/reading-notes', { method: 'POST', body: JSON.stringify(data) }),
  deleteBook: (bookId: number) =>
    request(`/v1/books/${bookId}`, { method: 'DELETE' }),
  fetchBookToc: (bookId: number) =>
    request(`/v1/books/${bookId}/toc`),
  exportBook: async (bookId: number, format = 'epub') => {
    const res = await fetch(`${BASE}/v1/books/${bookId}/export?format=${format}`, { headers: { 'x-owner-key': ROOM_OWNER_KEY } });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw Object.assign(new Error(`${res.status} ${text || res.statusText}`), { status: res.status });
    }
    return res.blob();
  },
  // thumb：书架封面要缩小图（服务端没装 Pillow 时照样回原图）
  imageUrl: (bookId: number, filename: string, opts?: { thumb?: boolean }) =>
    `${BASE}/v1/book-images/${bookId}/${filename}${opts?.thumb ? '?thumb=1' : ''}`,
  fetchRoomDoor: () => request('/v1/reading-room/door'),
  setRoomDoor: (locked: boolean) =>
    request('/v1/reading-room/door', { method: 'POST', body: JSON.stringify({ locked }) }),
  backupList: async () => {
    const res = await fetch(`${BASE}/v1/coread-backup/list`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY }, body: '{}' });
    return res.json();
  },
  backupDelete: async (file: string) => {
    await fetch(`${BASE}/v1/coread-backup/delete`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY }, body: JSON.stringify({ file }) });
  },
  backupExport: async (settings: Record<string, string>) => {
    const res = await fetch(`${BASE}/v1/coread-backup/export`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY }, body: JSON.stringify({ settings }) });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || d.message || `导出失败 ${res.status}`);
    return d;
  },
  backupPreview: async (payload: any) => {
    const res = await fetch(`${BASE}/v1/coread-backup/preview`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY }, body: JSON.stringify(payload) });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || `预检失败 ${res.status}`);
    return d;
  },
  backupRestore: async (token: string) => {
    const res = await fetch(`${BASE}/v1/coread-backup/restore`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-owner-key': ROOM_OWNER_KEY }, body: JSON.stringify({ token, confirmed: true }) });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || `恢复失败 ${res.status}`);
    return d;
  },
};
