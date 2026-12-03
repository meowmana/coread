import test from 'node:test';
import assert from 'node:assert/strict';
import { supSubToText } from '../lib/epub.mjs';

const strip = (html) => supSubToText(html).replace(/<[^>]+>/g, '');

test('上标数字换成 Unicode 上标，不并进前一个数', () => {
  assert.equal(strip('就会有10×10＝10<sup>2</sup>＝100种'), '就会有10×10＝10²＝100种');
  assert.equal(strip('产生10<sup>10</sup>种、10<sup class="s">50</sup>种'), '产生10¹⁰种、10⁵⁰种');
  assert.equal(strip('10<sup>&#8722;3</sup> 和 x<sup><i>n</i></sup>'), '10⁻³ 和 xⁿ');
});

test('下标换成 Unicode 下标', () => {
  assert.equal(strip('H<sub>2</sub>O 和 CO<SUB>2</SUB>'), 'H₂O 和 CO₂');
});

test('换不了的算式退回 ^(…) 和 _(…)', () => {
  assert.equal(strip('e<sup>2x+y</sup>'), 'e^(2x+y)');
  assert.equal(strip('a<sub>ij</sub>'), 'a_(ij)');
});

test('脚注号和空标签原样留着', () => {
  assert.equal(strip('他说过<sup><a href="#n1">[1]</a></sup>。'), '他说过[1]。');
  assert.equal(strip('见注<sup>①</sup>'), '见注①');
  assert.equal(strip('空<sup></sup>的'), '空的');
});

test('整本导入：正文里的上下标不丢', async () => {
  const { createRequire } = await import('node:module');
  const AdmZip = createRequire(import.meta.url)('adm-zip');
  const { parseEpub } = await import('../lib/epub.mjs');
  const zip = new AdmZip();
  zip.addFile('META-INF/container.xml', Buffer.from('<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'));
  zip.addFile('OEBPS/content.opf', Buffer.from('<package><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>'));
  zip.addFile('OEBPS/c1.xhtml', Buffer.from('<html><body><p>就会有10×10＝10<sup>2</sup>＝100种不同的结束方式，水是H<sub>2</sub>O。</p></body></html>'));
  const { paragraphs } = parseEpub(zip.toBuffer());
  assert.ok(paragraphs.join('\n').includes('10×10＝10²＝100种不同的结束方式，水是H₂O。'), paragraphs.join(' | '));
});
