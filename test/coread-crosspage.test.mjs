import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSelectionAtPageEnd,
  mergeCrossPageSelection,
  hasParagraphGap,
  formatAnchorPreview,
  shouldCancelCrossPageOnTurn,
  crossPageGapLabel,
  MAX_SELECTION_UTF16,
} from '../web/coreadCrossPage.ts';
import { resolvePencilWaveCaps } from '../web/coreadPencilWave.ts';

const paras = [
  { idx: 0, content: '## 第一章 雨夜' },
  { idx: 1, content: '窗外的雨刚停了一会儿，屋檐下的水滴仍旧慢吞吞地敲在青石板上，像把一段还没说完的话拉得很长；她翻过折角的那一页，把灯调暗了一点。' },
  { idx: 2, content: '桌上的茶已经凉透了，杯沿还留着一圈浅浅的水痕。' },
  { idx: 3, content: '[IMG:cover.jpg]' },
  { idx: 4, content: '远处的钟楼敲响了十一下。' },
];

test('同段被分页切两半：合并结果与整段坐标一致', () => {
  const merged = mergeCrossPageSelection({ startPara: 1, start: 32 }, { endPara: 1, end: 61 }, paras);
  assert.ok(merged);
  assert.equal(merged.startPara, 1);
  assert.equal(merged.endPara, 1);
  assert.equal(merged.start, 32);
  assert.equal(merged.end, 61);
  assert.equal(merged.text, paras[1].content.slice(32, 61));
  assert.equal(merged.spansImage, false);
  assert.equal(merged.hasHiddenGap, false);
});

test('同段含标题前缀与 emoji、页缝空格：UTF-16 偏移合并保留空格不加换行', () => {
  const emojiParas = [{ idx: 0, content: '## 前🙂海风 海风吹过' }];
  const merged = mergeCrossPageSelection({ startPara: 0, start: 4 }, { endPara: 0, end: 9 }, emojiParas);
  assert.ok(merged);
  assert.equal(merged.text, '风 海风吹');
  assert.equal(merged.start, 4);
  assert.equal(merged.end, 9);
});

test('跨段跨页：拼接首段尾与末段头', () => {
  const merged = mergeCrossPageSelection({ startPara: 1, start: 46 }, { endPara: 2, end: 10 }, paras);
  assert.ok(merged);
  assert.equal(merged.startPara, 1);
  assert.equal(merged.endPara, 2);
  assert.equal(merged.text, `${paras[1].content.slice(46)}\n${paras[2].content.slice(0, 10)}`);
  assert.equal(merged.spansImage, false);
  assert.equal(merged.hasHiddenGap, false);
});

test('跨插图段标出 spansImage=true', () => {
  const merged = mergeCrossPageSelection({ startPara: 2, start: 5 }, { endPara: 4, end: 6 }, paras);
  assert.ok(merged);
  assert.equal(merged.spansImage, true);
  assert.equal(merged.hasHiddenGap, false);
});

test('跨被过滤隐藏段落标出 hasHiddenGap=true', () => {
  const gappedParas = [
    { idx: 0, content: '## 前🙂海风海风吹过' },
    { idx: 2, content: '## 窗台上的灯亮着' },
  ];
  assert.equal(hasParagraphGap(0, 2, gappedParas), true);
  const merged = mergeCrossPageSelection({ startPara: 0, start: 7 }, { endPara: 2, end: 2 }, gappedParas);
  assert.ok(merged);
  assert.equal(merged.hasHiddenGap, true);
});

test('超长选区保护：>256 段拦截，同段 UTF-16 32768 放行 / 32769 拦截', () => {
  const manyParas = Array.from({ length: 260 }, (_, i) => ({ idx: i, content: `段落${i}` }));
  const mergedTooLong = mergeCrossPageSelection({ startPara: 0, start: 0 }, { endPara: 258, end: 2 }, manyParas);
  assert.ok(mergedTooLong);
  assert.equal(mergedTooLong.tooLong, true);

  const boundaryParas = [{ idx: 0, content: 'A' + '\u200b'.repeat(MAX_SELECTION_UTF16 - 1) + 'B' }];
  const exactOk = mergeCrossPageSelection({ startPara: 0, start: 0 }, { endPara: 0, end: MAX_SELECTION_UTF16 }, boundaryParas);
  assert.ok(exactOk);
  assert.equal(exactOk.text.length, MAX_SELECTION_UTF16);
  assert.equal(exactOk.tooLong, false);

  const overLimit = mergeCrossPageSelection({ startPara: 0, start: 0 }, { endPara: 0, end: MAX_SELECTION_UTF16 + 1 }, boundaryParas);
  assert.ok(overLimit);
  assert.equal(overLimit.text.length, MAX_SELECTION_UTF16 + 1);
  assert.equal(overLimit.tooLong, true);
});

test('终点倒退到起点之前返回 null', () => {
  assert.equal(mergeCrossPageSelection({ startPara: 2, start: 8 }, { endPara: 2, end: 4 }, paras), null);
  assert.equal(mergeCrossPageSelection({ startPara: 2, start: 8 }, { endPara: 1, end: 20 }, paras), null);
});

test('页尾触达判定：仅选到末段末尾且有下一页时返回 true', () => {
  const page1Frags = [{
    idx: 1,
    content: paras[1].content.slice(0, 46),
    startOffset: 0,
    endOffset: 46,
    isPartialStart: false,
    isPartialEnd: true,
  }];
  assert.equal(isSelectionAtPageEnd({ endPara: 1, end: 46 }, page1Frags, true), true);
  assert.equal(isSelectionAtPageEnd({ endPara: 1, end: 45 }, page1Frags, true), false);
  assert.equal(isSelectionAtPageEnd({ endPara: 1, end: 46 }, page1Frags, false), false);
});

test('预览文案截断', () => {
  assert.equal(formatAnchorPreview('屋檐下的水滴仍旧慢吞吞地敲在青石板上', 8), '屋檐下的水滴仍旧…');
});

test('续选翻页自动取消守卫与已隔页数提示', () => {
  assert.equal(shouldCancelCrossPageOnTurn(3, 3, false), true);
  assert.equal(shouldCancelCrossPageOnTurn(3, 2, false), true);
  assert.equal(shouldCancelCrossPageOnTurn(3, 4, false), false);
  assert.equal(shouldCancelCrossPageOnTurn(3, 5, false), false);
  assert.equal(shouldCancelCrossPageOnTurn(3, 6, false), true);
  assert.equal(shouldCancelCrossPageOnTurn(3, 5, true), false);
  assert.equal(shouldCancelCrossPageOnTurn(3, 7, true), false);
  assert.equal(shouldCancelCrossPageOnTurn(3, 9, true), true);
  assert.equal(crossPageGapLabel(3, 4, false), '');
  assert.equal(crossPageGapLabel(3, 5, false), '已隔 2 页');
  assert.equal(crossPageGapLabel(3, 7, true), '已隔 2 页');
});

test('铅笔端帽判定：单段 both、切分与跨段分别 start / none / end', () => {
  const singleMark = [{ paragraph_idx: 1, sel_end_para_idx: 1, sel_start_idx: 4, sel_end_idx: 18, _origStart: 4, _origEnd: 18 }];
  assert.equal(resolvePencilWaveCaps(1, 4, 18, singleMark), 'both');
  assert.equal(resolvePencilWaveCaps(1, 4, 8, singleMark), 'start');
  assert.equal(resolvePencilWaveCaps(1, 8, 12, singleMark), 'none');
  assert.equal(resolvePencilWaveCaps(1, 12, 18, singleMark), 'end');
  const crossParaMark = [{ paragraph_idx: 1, sel_end_para_idx: 3, sel_start_idx: 10, sel_end_idx: 8, _origStart: 10, _origEnd: 8 }];
  assert.equal(resolvePencilWaveCaps(1, 10, 40, crossParaMark), 'start');
  assert.equal(resolvePencilWaveCaps(2, 0, 35, crossParaMark), 'none');
  assert.equal(resolvePencilWaveCaps(3, 0, 8, crossParaMark), 'end');
});
