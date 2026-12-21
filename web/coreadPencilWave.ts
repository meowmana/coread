import type { CSSProperties } from 'react';

// 手绘颗粒铅笔波浪线生成器（4× 高清 Canvas 9-slice + border-image + box-decoration-break: slice）
// 特点：
// 1. SAI 自动铅笔 + 复印纸 300 细白针孔颗粒，颗粒严格长在线内零外溅
// 2. 整条均匀铅笔笔触（不收尖不变细），起止点为干脆的笔芯圆头收口
// 3. 跨行换行处无缝续接；批注重叠切分、跨段、同段/跨页翻页接缝由 caps 精准控制不出端帽

export type PencilWaveCaps = 'both' | 'start' | 'end' | 'none';

export interface MarkSpanLike {
    paragraph_idx: number;
    sel_end_para_idx?: number | null;
    sel_start_idx: number;
    sel_end_idx: number;
    _origStart?: number;
    _origEnd?: number;
}

/**
 * 判断当前渲染片段（整段坐标 [absFrom, absTo)）在整条划线中是否应绘制左/右圆头端帽：
 * - 只要有任一条覆盖此片段的划线在更早段落或更早偏移已起笔，左端平接（不出端帽）
 * - 只要有任一条覆盖此片段的划线在更晚段落或更晚偏移才收笔，右端平接（不出端帽）
 */
export function resolvePencilWaveCaps(
    paraIdx: number,
    absFrom: number,
    absTo: number,
    marks: MarkSpanLike[],
): PencilWaveCaps {
    if (!marks.length) return 'none';
    const continuesLeft = marks.some(m => {
        const origStart = m._origStart ?? m.sel_start_idx;
        return m.paragraph_idx < paraIdx || origStart < absFrom;
    });
    const continuesRight = marks.some(m => {
        const endPara = m.sel_end_para_idx ?? m.paragraph_idx;
        const origEnd = m._origEnd ?? m.sel_end_idx;
        return endPara > paraIdx || origEnd > absTo;
    });
    if (!continuesLeft && !continuesRight) return 'both';
    if (!continuesLeft && continuesRight) return 'start';
    if (continuesLeft && !continuesRight) return 'end';
    return 'none';
}

const SCALE = 4;
const CAP_W = 4;    // 单侧笔芯圆头端帽逻辑宽（CSS px），4x = 16px，干脆等粗圆头不收细
const MID_W = 32;   // 中段逻辑宽（1 个 32px 缓波浪完整周期，4x = 128px），round 缩放永不压密成锯齿
const WAVE_H = 8;   // 逻辑高（CSS px），4x = 32px
const PERIOD = 32;  // 缓波浪波长
const MID_Y = 3.6;  // 偏上放置，贴近文字基线下方、远离下一行字头
const AMP = 0.96;   // 柔和手绘波幅

const FALLBACK_DAY = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='8' viewBox='0 0 32 8'%3E%3Cpath d='M0 3.6 C 8 2.0, 16 5.2, 32 3.6' fill='none' stroke='%2356514b' stroke-width='1.65' stroke-linecap='round' opacity='0.88'/%3E%3C/svg%3E")`;
const FALLBACK_NIGHT = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='8' viewBox='0 0 32 8'%3E%3Cpath d='M0 3.6 C 8 2.0, 16 5.2, 32 3.6' fill='none' stroke='%23c8c2b8' stroke-width='1.65' stroke-linecap='round' opacity='0.86'/%3E%3C/svg%3E")`;

const cache = new Map<string, string>();

function hash2(ix: number, iy: number, seed: number): number {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}

function tileNoise2DWrap(u: number, v: number, pU: number, pV: number, seed: number): number {
    const x0 = Math.floor(u), y0 = Math.floor(v);
    const fx = smoothstep(u - x0), fy = smoothstep(v - y0);
    const ix0 = ((x0 % pU) + pU) % pU, ix1 = (ix0 + 1) % pU;
    const iy0 = ((y0 % pV) + pV) % pV, iy1 = (iy0 + 1) % pV;
    const v00 = hash2(ix0, iy0, seed), v10 = hash2(ix1, iy0, seed);
    const v01 = hash2(ix0, iy1, seed), v11 = hash2(ix1, iy1, seed);
    return (v00 + (v10 - v00) * fx) + ((v01 + (v11 - v01) * fx) - (v00 + (v10 - v00) * fx)) * fy;
}

function tileVoronoiRot(u: number, v: number, pU: number, pV: number, seed: number): { d1: number; cellVal: number } {
    const xi = Math.floor(u), yi = Math.floor(v);
    let d1 = 9, cellVal = 0.5;
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            const cx = xi + dx, cy = yi + dy;
            const wx = ((cx % pU) + pU) % pU, wy = ((cy % pV) + pV) % pV;
            const jx = cx + 0.14 + 0.72 * hash2(wx, wy, seed);
            const jy = cy + 0.14 + 0.72 * hash2(wx, wy, seed + 19);
            const d = Math.hypot(u - jx, v - jy);
            if (d < d1) {
                d1 = d;
                cellVal = 0.35 + 0.65 * hash2(wx, wy, seed + 53);
            }
        }
    }
    return { d1, cellVal };
}

function waveY(x: number, leftW: number): number {
    return MID_Y - AMP * Math.sin((2 * Math.PI * (x - leftW)) / PERIOD);
}

function waveSlope(x: number, leftW: number): number {
    return -AMP * (2 * Math.PI / PERIOD) * Math.cos((2 * Math.PI * (x - leftW)) / PERIOD);
}

function renderWaveDataUrl(night: boolean, caps: PencilWaveCaps): string {
    const hasLeft = caps === 'both' || caps === 'start';
    const hasRight = caps === 'both' || caps === 'end';
    const leftW = hasLeft ? CAP_W : 0;
    const rightW = hasRight ? CAP_W : 0;
    const totalW = leftW + MID_W + rightW;
    const cw = totalW * SCALE;
    const ch = WAVE_H * SCALE;

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return night ? FALLBACK_NIGHT : FALLBACK_DAY;

    const img = ctx.createImageData(cw, ch);
    const data = img.data;

    // SAI 自动铅笔 + 复印纸 300：斜交高频纸峰周期场严格按 MID_W 水平周期闭合，颗粒只长在线内零外溅
    const [dr, dg, db] = night ? [220, 215, 206] : [44, 41, 38];
    const [lr, lg, lb] = night ? [154, 149, 141] : [108, 102, 95];
    const seed = 337;

    const n1 = 38, m1 = 23, h1 = Math.hypot(n1, m1), s1 = h1 / MID_W, cos1 = n1 / h1, sin1 = m1 / h1;
    const n2 = 57, m2 = 35, h2 = Math.hypot(n2, m2), s2 = h2 / MID_W, cos2 = n2 / h2, sin2 = m2 / h2;
    const n3 = 77, m3 = 47, h3 = Math.hypot(n3, m3), s3 = h3 / MID_W, cos3 = n3 / h3, sin3 = m3 / h3;

    const peakField = new Float32Array(cw * ch);
    const fineField = new Float32Array(cw * ch);
    let pMin = 1, pMax = 0;

    for (let py = 0; py < ch; py++) {
        const y = py / SCALE;
        for (let px = 0; px < cw; px++) {
            const x = px / SCALE;
            const nx = (x - leftW) / MID_W;
            const u1 = nx * n1 - y * s1 * sin1;
            const v1 = nx * m1 + y * s1 * cos1;
            const u2 = nx * n2 + y * s2 * sin2;
            const v2 = -nx * m2 + y * s2 * cos2;
            const u3 = nx * n3 - y * s3 * sin3;
            const v3 = nx * m3 + y * s3 * cos3;

            const vor1 = tileVoronoiRot(u1, v1, n1, m1, seed + 31);
            const vor2 = tileVoronoiRot(u2, v2, n2, m2, seed + 71);
            const peak1 = vor1.cellVal * Math.pow(Math.max(0, 1 - vor1.d1 * 1.48), 1.32);
            const peak2 = vor2.cellVal * Math.pow(Math.max(0, 1 - vor2.d1 * 1.42), 1.24);
            const micro = tileNoise2DWrap(u3, v3, n3, m3, seed + 131);
            const rawPeak = Math.max(peak1 * 1.08, peak2 * 0.96) * 0.80 + micro * 0.20;

            const idx = py * cw + px;
            peakField[idx] = rawPeak;
            fineField[idx] = tileNoise2DWrap(u2 * 0.9, v2 * 0.9, n2, m2, seed + 97);
            if (rawPeak < pMin) pMin = rawPeak;
            if (rawPeak > pMax) pMax = rawPeak;
        }
    }
    const pRng = Math.max(0.001, pMax - pMin);

    const capPad = 1.6; // 端帽圆心距画布边留白，保证半宽 + 抗锯齿完整落入画布内
    const capXL = capPad;
    const capYL = waveY(capXL, leftW);
    const capXR = totalW - capPad;
    const capYR = waveY(capXR, leftW);

    const basePress = 0.92;
    const hwBase = 0.96;
    const aa = 0.16;

    for (let px = 0; px < cw; px++) {
        const x = px / SCALE;
        const cy = waveY(x, leftW);
        const invNorm = 1 / Math.hypot(1, waveSlope(x, leftW));

        // 整条均匀粗细，仅保留极轻微手绘运笔呼吸，头尾与中段完全等粗不收尖
        const inLeftCap = hasLeft && x < capXL;
        const inRightCap = hasRight && x > capXR;
        const u = (x - leftW) / MID_W;
        const waveMod = Math.sin(2 * Math.PI * u);
        const pressFactor = basePress + 0.04 * waveMod;
        const hw = hwBase * (0.97 + 0.03 * waveMod);

        for (let py = 0; py < ch; py++) {
            const y = py / SCALE;
            const dist = inLeftCap
                ? Math.hypot(x - capXL, y - capYL)
                : inRightCap
                    ? Math.hypot(x - capXR, y - capYR)
                    : Math.abs(y - cy) * invNorm;

            if (dist > hw + aa) continue; // 严格外裁剪：颗粒零外溅

            const idx0 = py * cw + px;
            const peak = (peakField[idx0] - pMin) / pRng;
            const fine = fineField[idx0];

            const uRad = Math.min(1, dist / Math.max(0.18, hw));
            const cleanBoundary = dist <= hw ? 1.0 : smoothstep(1 - (dist - hw) / aa);
            const deposit = (1 - Math.pow(uRad, 2.5) * 0.56) * (0.40 + 0.60 * pressFactor);
            const pinholeSharp = smoothstep((peak - 0.49) / 0.19);
            const innerGrain = pinholeSharp * 0.90 + Math.pow(uRad, 2.0) * 0.24 * peak;
            const ink = deposit - innerGrain + (fine - 0.5) * 0.06;

            if (ink <= 0.04) continue;
            const alpha = Math.min(1, smoothstep((ink - 0.04) / 0.28) * 0.94) * cleanBoundary;
            if (alpha <= 0.03) continue;

            const darkMix = smoothstep((ink - 0.08) / 0.36);
            const pIdx = idx0 * 4;
            data[pIdx] = Math.round(lr + (dr - lr) * darkMix);
            data[pIdx + 1] = Math.round(lg + (dg - lg) * darkMix);
            data[pIdx + 2] = Math.round(lb + (db - lb) * darkMix);
            data[pIdx + 3] = Math.round(alpha * 255);
        }
    }

    ctx.putImageData(img, 0, 0);
    return `url("${canvas.toDataURL('image/png')}")`;
}

function getWaveSource(night: boolean, caps: PencilWaveCaps): string {
    const key = `${caps}:${night ? 'n' : 'd'}`;
    const hit = cache.get(key);
    if (hit) return hit;
    if (typeof document === 'undefined') return night ? FALLBACK_NIGHT : FALLBACK_DAY;
    try {
        const out = renderWaveDataUrl(night, caps);
        cache.set(key, out);
        return out;
    } catch {
        return night ? FALLBACK_NIGHT : FALLBACK_DAY;
    }
}

/**
 * 返回 inline span 所需的手绘颗粒铅笔波浪线 border-image 样式（零 DOM 拆分、等粗圆头收口、接缝无缝）
 */
export function getPencilWaveBorderStyle(
    night: boolean,
    caps: PencilWaveCaps = 'both',
): CSSProperties {
    const hasLeft = caps === 'both' || caps === 'start';
    const hasRight = caps === 'both' || caps === 'end';
    const sliceL = hasLeft ? CAP_W * SCALE : 0;
    const sliceR = hasRight ? CAP_W * SCALE : 0;
    const sliceB = WAVE_H * SCALE;
    const widthL = hasLeft ? `${CAP_W}px` : '0';
    const widthR = hasRight ? `${CAP_W}px` : '0';
    return {
        borderBottom: `${WAVE_H}px solid transparent`,
        borderImageSource: getWaveSource(night, caps),
        borderImageSlice: `0 ${sliceR} ${sliceB} ${sliceL}`,
        borderImageWidth: `0 ${widthR} ${WAVE_H}px ${widthL}`,
        borderImageRepeat: 'round',
        boxDecorationBreak: 'slice',
        WebkitBoxDecorationBreak: 'slice',
    };
}
