import React, { useState } from 'react';
import { api } from './api';
import { isHuman, NAME_LIMIT, readerKey, UNASSIGNED, validAiList, validName } from '../lib/reader-names.mjs';
import { inks } from './readerProfiles.mjs';

type Profile = { name: string; color: number };
type Draft = Profile & { original?: string };
type Move = { from: string; to: string };
type Preview = {
    moves: Move[]; token: string; total: number; claim: boolean;
    counts: { book_comments: number; reading_record_notes: number; reading_log: number };
};

const label: React.CSSProperties = { display: 'block', color: '#655f59', fontSize: 12, marginBottom: 6 };
const link: React.CSSProperties = { padding: '8px 0', fontSize: 13, fontFamily: 'inherit', background: 'transparent', color: '#564594', border: 'none', cursor: 'pointer' };
const line: React.CSSProperties = { display: 'flex', gap: 10, alignItems: 'center' };

export default function ReaderSettings({ human, list, input, cta, save, close }: {
    human: string; list: Profile[]; input: React.CSSProperties; cta: React.CSSProperties;
    save: (human: string, list: Profile[], merged: number) => Promise<void>; close: () => void;
}) {
    const [me, setMe] = useState(human);
    const [rows, setRows] = useState<Draft[]>(() => list.map(r => ({ ...r, original: r.name })));
    const [palette, setPalette] = useState(-1);
    const [claim, setClaim] = useState(false);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [localOnly, setLocalOnly] = useState(false);
    const field = { ...input, width: '100%', minWidth: 0, margin: 0 };
    const button = { ...cta, width: '100%', margin: '10px 0 0', padding: '11px 0' };
    const next = rows.map(r => ({ name: r.name.trim(), color: r.color }));
    const dirty = human !== me.trim() || JSON.stringify(next) !== JSON.stringify(list);
    const change = (index: number, data: Partial<Draft>) => {
        setRows(rows.map((row, i) => i === index ? { ...row, ...data } : row));
        setError('');
    };
    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setLocalOnly(false);
        setError('');
        try { await action(); }
        catch (e: any) { setError(e.message || '操作失败，请重试'); }
        finally { setBusy(false); }
    };
    const ask = async (moves: Move[], claiming: boolean) => {
        const result = await api.mergeReader({ dryRun: true, humanName: human, moves });
        if (!result.total) {
            if (claiming) { setError('没有未署名的记录'); return; }
            return save(me.trim(), next, 0);
        }
        setPreview({ ...result, moves, claim: claiming });
    };
    const submit = () => run(async () => {
        if (!validName(me) || ['ai', UNASSIGNED].includes(readerKey(me))) throw new Error('请填写你的名字，不能用 AI 保留名');
        if (next.length > 1 && next.some(r => readerKey(r.name) === 'ai')) throw new Error('多人共读时，请把默认的 AI 换成具体名字');
        if (!validAiList(next, me) || next.some(r => isHuman(r.name, human))) throw new Error('AI 名字不能为空、重复，或与人类名字、保留名相同');
        const moves = rows.flatMap((r, i) => r.original && readerKey(r.original) !== readerKey(r.name)
            ? [{ from: r.original, to: next[i].name }] : []);
        if (!moves.length) return save(me.trim(), next, 0);
        if (moves.some(m => isHuman(m.from, me))) throw new Error('请先单独修改人类名字');
        // The owner gate protects shared records. Local preferences still work offline.
        try { await ask(moves, false); }
        catch (e) { setLocalOnly(true); throw e; }
    });
    const submitLocal = () => run(() => save(me.trim(), next, 0));
    const confirm = () => run(async () => {
        if (!preview) return;
        setPreview(null);
        const result = await api.mergeReader({ token: preview.token, confirmed: true });
        await save(me.trim(), next, result.total);
    });
    return <fieldset disabled={busy} style={{ margin: 0, padding: 0, border: 0, minWidth: 0, overflowWrap: 'anywhere', color: '#2c2a28' }}>
        {preview ? <div role="alertdialog" aria-label="确认合并" style={{ textAlign: 'center' }}>
            <strong style={{ fontSize: 16 }}>{preview.claim ? '认领未署名记录？' : '旧的批注和阅读记录也改成新名字吗？'}</strong>
            <div style={{ margin: '14px 0 10px', fontSize: 14 }}>
                {preview.moves.map(m => <div key={m.from}>{readerKey(m.from) === 'ai' ? '未署名' : m.from} → {m.to}</div>)}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.8 }}>会改 {preview.total} 条，包含 {preview.counts.book_comments} 条批注、{preview.counts.reading_log} 条阅读日志和 {preview.counts.reading_record_notes} 条笔记。</div>
            <div style={{ color: '#913b37', fontSize: 13, margin: '8px 0' }}>
                {preview.moves.some(m => readerKey(m.from) === 'ai') && '未署名记录可能来自多位 AI。'}合并后分不开。
            </div>
            <button style={button} onClick={confirm}>确认{preview.claim ? '认领' : '合并'}</button>
            <div style={{ ...line, justifyContent: 'space-around', marginTop: 4 }}>
                <button style={link} onClick={() => setPreview(null)}>取消</button>
                {!preview.claim && <button style={link} onClick={submitLocal}>只改名字，保留旧记录</button>}
            </div>
        </div> : claim ? <>
            <strong style={{ fontSize: 15 }}>把未署名记录归给谁？</strong>
            <div style={{ ...label, marginTop: 8 }}>下一步先核对条数，确认后才会改动。</div>
            {list.filter(r => readerKey(r.name) !== 'ai').map(r =>
                <button key={r.name} style={{ ...button, color: inks[r.color][1], background: 'rgba(255,255,255,.72)' }}
                    onClick={() => run(() => ask([{ from: 'ai', to: r.name }], true))}>{r.name}</button>)}
            <button style={link} onClick={() => { setClaim(false); setError(''); }}>返回设置</button>
        </> : <>
            <div style={{ ...line, justifyContent: 'space-between', marginBottom: 10 }}>
                <strong style={{ fontSize: 15 }}>设置</strong>
                <button onClick={close} style={{ ...link, color: '#655f59' }}>取消</button>
            </div>
            <label style={label} htmlFor="reader-human">我的名字</label>
            <input id="reader-human" value={me} maxLength={NAME_LIMIT} onChange={e => { setMe(e.target.value); setError(''); }} style={{ ...field, marginBottom: 14 }} />
            <label style={label} htmlFor="reader-ai-0">AI 的名字</label>
            {rows.map((row, i) => <div key={i} style={{ marginBottom: 8 }}>
                <div style={line}>
                    <button aria-label={`第 ${i + 1} 位 AI 的颜色，${inks[row.color][0]}`} aria-expanded={palette === i}
                        onClick={() => setPalette(palette === i ? -1 : i)} style={{ ...link, padding: 7, flexShrink: 0 }}>
                        <span style={{ display: 'block', width: 17, height: 17, borderRadius: '50%', background: inks[row.color][1] }} />
                    </button>
                    <input id={`reader-ai-${i}`} aria-label={`第 ${i + 1} 位 AI 的名字`} value={row.name} placeholder="填写 MCP 使用的名字"
                        maxLength={NAME_LIMIT} onChange={e => change(i, { name: e.target.value })} style={field} />
                    {rows.length > 1 && <button style={{ ...link, flexShrink: 0, color: '#655f59' }} aria-label={`从名单移除第 ${i + 1} 位 AI`}
                        onClick={() => { setRows(rows.filter((_, j) => j !== i)); setPalette(-1); setError(''); }}>移除</button>}
                </div>
                {palette === i && <div style={{ ...line, gap: 0, justifyContent: 'space-evenly', marginTop: 6 }}>
                    {inks.map(([name, color], j) => <button key={name} aria-label={name} aria-pressed={row.color === j}
                        onClick={() => { change(i, { color: j }); setPalette(-1); }}
                        style={{ ...link, width: 34, height: 34, background: color, borderRadius: '50%', color: '#fff', border: '4px solid #fff' }}>
                        {row.color === j ? '✓' : ''}
                    </button>)}
                </div>}
            </div>)}
            <div style={{ ...line, justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <button style={link} onClick={() => {
                    const color = inks.findIndex((_, i) => !rows.some(r => r.color === i));
                    setRows([...rows, { name: '', color: color < 0 ? rows.length % inks.length : color }]);
                    setPalette(-1); setError('');
                }}>＋ 添加 AI</button>
                {!dirty && list.some(r => readerKey(r.name) !== 'ai') &&
                    <button style={link} onClick={() => { setClaim(true); setError(''); }}>认领未署名记录</button>}
            </div>
            {rows.length > 1 && <div style={{ ...label, lineHeight: 1.6 }}>点名字旁的圆点换色。移除后保留所有记录。</div>}
            <button style={button} onClick={submit}>完成</button>
        </>}
        {localOnly && error && <button style={link} onClick={submitLocal}>只改名字，保留旧记录</button>}
        {busy && <div role="status" style={label}>处理中…</div>}
        {error && <div role="alert" style={{ fontSize: 13, lineHeight: 1.6, marginTop: 8, color: '#913b37' }}>{error}</div>}
    </fieldset>;
}
