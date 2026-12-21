// 跨页划线与批注纯逻辑（整段坐标合并、隐藏段缺口校验、翻页过期守卫与页尾触达判定，无 React 依赖）

export interface CrossPagePara {
    idx: number;
    content: string;
}

export interface CrossPageFragment {
    idx: number;
    content: string;
    startOffset: number;
    endOffset: number;
    isPartialStart: boolean;
    isPartialEnd: boolean;
}

export interface SelectionRangeResult {
    startPara: number;
    endPara: number;
    start: number;
    end: number;
    text: string;
    spansImage?: boolean;
    hasHiddenGap?: boolean;
    tooLong?: boolean;
}

export interface CrossPageAnchor {
    bookId: number;
    loadSeq: number;
    startPara: number;
    start: number;        // 整段 stripHeading 坐标系下的起始字符偏移
    previewStart: string; // 前半截起句简短预览
    fromPage: number;     // 发起续选时的页码
}

export const MAX_SELECTION_PARAS = 256;
export const MAX_SELECTION_UTF16 = 32768;
export const MAX_CROSS_PAGE_SPAN = 2; // 续选最多往后翻 2 页（双页模式按 2 次翻页计），超出自动取消

export const isImgParaText = (stripped: string): boolean => /^\[IMG:[^\]]+\]$/.test(stripped);

export const stripParaHeading = (s: string): string => s.replace(/^#+\s*/, '');

/**
 * 翻页时判定续选是否应自动取消：
 * - 翻回发起页及更前（nextPage <= fromPage）
 * - 翻出发起页超过 MAX_CROSS_PAGE_SPAN 步（单页 > 2 页，双页 > 4 页）
 */
export function shouldCancelCrossPageOnTurn(fromPage: number, nextPage: number, spread: boolean): boolean {
    const step = spread ? 2 : 1;
    return nextPage <= fromPage || (nextPage - fromPage) > MAX_CROSS_PAGE_SPAN * step;
}

/**
 * 计算续选横幅上的「已隔 N 页」提示（仅在翻过 2 页以上时返回，避免 1 页常规续选冗余）
 */
export function crossPageGapLabel(fromPage: number, currentPage: number, spread: boolean): string {
    const step = spread ? 2 : 1;
    const ahead = Math.round((currentPage - fromPage) / step);
    return ahead >= 2 ? `已隔 ${ahead} 页` : '';
}

/**
 * 检查 [pA, pB] 之间是否存在被过滤的隐藏段落（例如 Cover）或缓存缺段
 */
export function hasParagraphGap(pA: number, pB: number, allParas: CrossPagePara[]): boolean {
    if (pB <= pA) return false;
    const expectedCount = pB - pA + 1;
    const seen = new Set<number>();
    for (const p of allParas) {
        if (p.idx >= pA && p.idx <= pB) seen.add(p.idx);
    }
    return seen.size !== expectedCount;
}

/**
 * 判定当前选区是否已触达当前视野末页的页尾（用于浮钮展示「接着下一页」）
 */
export function isSelectionAtPageEnd(
    sel: Pick<SelectionRangeResult, 'endPara' | 'end'> | null,
    lastVisiblePageFrags: CrossPageFragment[],
    hasNextPage: boolean,
): boolean {
    if (!sel || !hasNextPage || !lastVisiblePageFrags.length) return false;
    let lastTextFrag: CrossPageFragment | null = null;
    for (let i = lastVisiblePageFrags.length - 1; i >= 0; i--) {
        const f = lastVisiblePageFrags[i];
        const stripped = stripParaHeading(f.content);
        if (!isImgParaText(stripped) && stripped.trim().length > 0) {
            lastTextFrag = f;
            break;
        }
    }
    if (!lastTextFrag) return false;
    if (sel.endPara !== lastTextFrag.idx) return false;
    const relEnd = Math.max(0, Math.min(lastTextFrag.content.length, sel.end - lastTextFrag.startOffset));
    const tail = lastTextFrag.content.slice(relEnd);
    return tail.trim().length === 0;
}

/**
 * 将 p1 锁定的起点锚点与下一页选区终点合并为完整的整段坐标选区：
 * - 同段被分页切两半（anchor.startPara === endPara）：严格按整段全文 slice(start, end)，保留页缝空格
 * - 跨多段（anchor.startPara < endPara）：拼接首段尾 + 全部中间段 + 末段头，并检测插图、隐藏段缺口与长度上限
 * - 终点倒退到起点之前或重叠为空：返回 null
 */
export function mergeCrossPageSelection(
    anchor: Pick<CrossPageAnchor, 'startPara' | 'start'>,
    nextEnd: { endPara: number; end: number },
    allParas: CrossPagePara[],
): SelectionRangeResult | null {
    const pA = anchor.startPara;
    const pB = nextEnd.endPara;
    if (!Number.isFinite(pA) || !Number.isFinite(pB) || pB < pA) return null;

    const paraA = allParas.find(p => p.idx === pA);
    const paraB = allParas.find(p => p.idx === pB);
    if (!paraA || !paraB) return null;

    const fullA = stripParaHeading(paraA.content);
    const fullB = stripParaHeading(paraB.content);

    if (pA === pB) {
        if (isImgParaText(fullA)) return null;
        let s = Math.max(0, Math.min(fullA.length, anchor.start));
        let e = Math.max(0, Math.min(fullA.length, nextEnd.end));
        while (s < e && /\s/.test(fullA[s])) s++;
        while (e > s && /\s/.test(fullA[e - 1])) e--;
        if (s >= e) return null;
        const text = fullA.slice(s, e);
        return {
            startPara: pA,
            endPara: pA,
            start: s,
            end: e,
            text,
            spansImage: false,
            hasHiddenGap: false,
            tooLong: text.length > MAX_SELECTION_UTF16,
        };
    }

    let s = Math.max(0, Math.min(fullA.length, anchor.start));
    let e = Math.max(0, Math.min(fullB.length, nextEnd.end));
    while (s < fullA.length && /\s/.test(fullA[s])) s++;
    while (e > 0 && /\s/.test(fullB[e - 1])) e--;
    if (s >= fullA.length || e <= 0) return null;

    const midParas = allParas
        .filter(x => x.idx > pA && x.idx < pB)
        .sort((a, b) => a.idx - b.idx);
    const hasHiddenGap = hasParagraphGap(pA, pB, allParas);
    const spansImage =
        isImgParaText(fullA) ||
        isImgParaText(fullB) ||
        midParas.some(x => isImgParaText(stripParaHeading(x.content)));
    const mids = midParas
        .map(x => stripParaHeading(x.content))
        .filter(c => !isImgParaText(c));
    const text = [fullA.slice(s), ...mids, fullB.slice(0, e)].join('\n');
    if (!text.trim()) return null;

    const tooLong = (pB - pA + 1) > MAX_SELECTION_PARAS || text.length > MAX_SELECTION_UTF16;

    return {
        startPara: pA,
        endPara: pB,
        start: s,
        end: e,
        text,
        spansImage,
        hasHiddenGap,
        tooLong,
    };
}

export function formatAnchorPreview(text: string, maxLen = 12): string {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length <= maxLen) return clean;
    return clean.slice(0, maxLen) + '…';
}
