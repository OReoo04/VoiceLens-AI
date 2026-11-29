import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeFeedback, feedbackCsv, markdownReport, parseFeedbackCsv, refreshUnreviewedFeedback, ruleAnalyzer, summarize, type Feedback } from '../src/analysis.ts';
import { demoFeedback } from '../src/demo.ts';

test('30 distinct fictional samples are analyzed into consistent dashboard totals', () => {
  const rows = demoFeedback();
  const summary = summarize(rows);
  assert.equal(new Set(rows.map(row => row.text)).size, 30);
  assert.ok(rows.every(row => row.source === '虚构样例' && !row.reviewed));
  assert.equal(summary.groups.reduce((sum, group) => sum + group.total, 0), 30);
  assert.equal(summary.sentimentCounts.reduce((sum, item) => sum + item.count, 0), 30);
  const ordinary = summary.ranked.filter(group => !group.safetyCount);
  assert.ok(ordinary.every((group, i) => i === 0 || ordinary[i - 1].score >= group.score));
});

test('rules handle common Chinese and English cases and expose an async analyzer interface', async () => {
  assert.deepEqual(ruleAnalyzer.analyze('更换路由器后完全无法配网，提示失败。'), {
    category: '连接与配网', sentiment: '负面', severity: '高', keywords: ['配网', '信号'],
  });
  assert.equal(ruleAnalyzer.analyze('I can’t record video.').severity, '高');
  assert.equal(ruleAnalyzer.analyze('Night vision is excellent.').sentiment, '正面');
  assert.equal(ruleAnalyzer.analyze('没有误报，移动侦测很稳定。').sentiment, '正面');
  const result = await analyzeFeedback(' example ', '手动录入', { analyze: async () => ({
    category: '其他', sentiment: '中性', severity: '低', keywords: ['example'],
  }) });
  assert.equal(result.text, 'example');
  assert.deepEqual(result.keywords, ['example']);
});

test('CSV parses BOM, alternate headers, escaped quotes and multiline feedback', () => {
  assert.deepEqual(parseFeedbackCsv('\uFEFFid,feedback\r\n1,"掉线, 重连失败"\r\n2,"First line\n""Second"" line"\r\n3," "\r\n'), ['掉线, 重连失败', 'First line\n"Second" line']);
  assert.throws(() => parseFeedbackCsv('wrong\nvalue'), /列/);
  assert.throws(() => parseFeedbackCsv('feedback\n'), /有效反馈/);
  assert.throws(() => parseFeedbackCsv('feedback\n"unclosed'), /格式有误/);
});

test('a review changes metrics, scoring and exports', async () => {
  const rows = await Promise.all([
    analyzeFeedback('完全无法配网', '手动录入'),
    analyzeFeedback('无法配网', '手动录入'),
  ]);
  assert.equal(summarize(rows).ranked[0].score, 8);
  assert.equal(summarize(rows).ranked[0].priority, 'P1');
  const revised = [{ ...rows[0], severity: '低' as const, sentiment: '正面' as const, reviewed: true, keywords: ['已修复'] }, rows[1]];
  const result = summarize(revised);
  assert.equal(result.highCount, 0);
  assert.equal(result.reviewed, 1);
  assert.equal(result.ranked[0].count, 1);
  assert.equal(result.ranked[0].score, 3);
  assert.equal(result.ranked[0].priority, 'P2');
  assert.match(feedbackCsv(revised), /已修复,已复核/);
  assert.match(markdownReport(revised), /累计 3 分/);
  assert.deepEqual(parseFeedbackCsv(feedbackCsv(revised)), ['完全无法配网', '无法配网']);
  assert.match(feedbackCsv([{ ...revised[0], text: '=1+2' }]), /"'=1\+2"/);
});

test('empty workspace exports an understandable report', () => {
  assert.equal(summarize([]).total, 0);
  assert.match(markdownReport([]), /暂无可排序的问题/);
});

const reportedDisconnect = '我的摄像头每天晚上都会自动断开连接，重启后只能正常使用几分钟，导致我无法实时查看家里的情况，希望尽快解决。';
const reportedOverheating = 'My camera gets extremely hot while charging, and I noticed a burning smell. I had to unplug it immediately because I was worried about a fire.';

test('recognizes recurring disconnection and restart in Chinese and English paraphrases', () => {
  for (const text of [
    reportedDisconnect,
    '设备频繁网络中断，重新启动后也只能连上几分钟。',
    'It keeps losing its Wi-Fi connection. I have to reboot, and I cannot access the live feed.',
  ]) {
    const result = ruleAnalyzer.analyze(text);
    assert.equal(result.category, '连接与配网');
    assert.equal(result.sentiment, '负面');
    assert.equal(result.severity, '高');
    assert.ok(result.keywords.includes('断开连接'));
    assert.ok(result.keywords.includes('重启'));
  }
  assert.equal(ruleAnalyzer.analyze('摄像头偶尔断开连接，马上就恢复了。').severity, '低');
});

test('recognizes overheating, burning odors and potential fire in both languages', () => {
  for (const text of [
    reportedOverheating,
    'The battery was hot to the touch and had a burnt odor. I think it could catch fire.',
    '充电时机身烫手，有股焦糊味，担心会着火。',
  ]) {
    const result = ruleAnalyzer.analyze(text);
    assert.equal(result.category, '电池与供电');
    assert.equal(result.sentiment, '负面');
    assert.equal(result.severity, '高');
    for (const keyword of ['过热', '烧焦气味', '潜在火灾风险']) assert.ok(result.keywords.includes(keyword));
  }
});

test('one safety signal overrides score and persists independently of manual review', async () => {
  const safety = await analyzeFeedback('充电时电池冒出白烟。', '手动录入');
  const ordinary = await Promise.all(Array.from({ length: 4 }, () => analyzeFeedback(reportedDisconnect, '手动录入')));
  const snapshot = summarize([...ordinary, safety]);
  assert.equal(snapshot.ranked[0].label, '电池与供电');
  assert.equal(snapshot.ranked[0].score, 5);
  assert.equal(snapshot.ranked[0].priority, 'P0');
  assert.equal(snapshot.ranked[0].pendingSafety, 1);
  assert.equal(snapshot.ranked[1].score, 20);
  assert.deepEqual(snapshot.safetyById.get(safety.id), ['冒烟']);
  assert.match(markdownReport([safety]), /1 条待优先复核/);
  assert.match(markdownReport([safety]), /P0 · 电池与供电（安全风险）/);
  assert.match(feedbackCsv([safety]), /P0 安全风险：冒烟/);

  const reviewed: Feedback = { ...safety, category: '其他', sentiment: '正面', severity: '低', keywords: ['手工关键词'], reviewed: true };
  const afterReview = summarize([reviewed]);
  assert.equal(afterReview.ranked[0].score, 0);
  assert.equal(afterReview.ranked[0].priority, 'P0');
  assert.equal(afterReview.ranked[0].pendingSafety, 0);
  assert.match(feedbackCsv([reviewed]), /手工关键词,已复核,P0 安全风险：冒烟/);
});

test('routine charging, smoke alarms and simple denials do not trigger safety alerts', async () => {
  const rows = await Promise.all([
    '充电时稍微温热，没有冒烟，也没有过热。',
    'No smoke and no burning smell.',
    'The smoke alarm appears in the app. The camera is charging normally.',
    'The app recorded the fire drill.',
  ].map(text => analyzeFeedback(text, '手动录入')));
  assert.equal(summarize(rows).safetyById.size, 0);
});

test('refresh updates old machine analysis and leaves reviewed records intact', () => {
  const old: Feedback = { id: 'existing', text: reportedDisconnect, source: 'CSV 导入', reviewed: false,
    category: '其他', sentiment: '负面', severity: '低', keywords: [] };
  const reviewed: Feedback = { ...old, id: 'reviewed', text: reportedOverheating, reviewed: true, keywords: ['手工标签'] };
  const [updated, preserved] = refreshUnreviewedFeedback([old, reviewed]);
  assert.equal(updated.id, old.id);
  assert.equal(updated.source, old.source);
  assert.equal(updated.category, '连接与配网');
  assert.equal(updated.severity, '高');
  assert.strictEqual(preserved, reviewed);
  assert.equal(summarize([updated, preserved]).safetyById.has(reviewed.id), true);
});

test('dashboard and report use the same largest-remainder sentiment percentages', () => {
  const rows = (counts: number[]) => counts.flatMap((count, i) =>
    Array.from({ length: count }, (_, j): Feedback => ({
      id: `${i}-${j}`, text: 'Test feedback', source: '手动录入', reviewed: false, category: '其他',
      sentiment: (['负面', '中性', '正面'] as const)[i], severity: '低', keywords: [],
    })));
  for (const [counts, expected] of [
    [[21, 6, 5], [66, 19, 15]],
    [[1, 1, 1], [34, 33, 33]],
    [[0, 5, 0], [0, 100, 0]],
    [[0, 0, 0], [0, 0, 0]],
  ]) {
    const feedback = rows(counts);
    const snapshot = summarize(feedback);
    assert.deepEqual(snapshot.sentimentCounts.map(({ share }) => share), expected);
    assert.equal(expected.reduce((a, b) => a + b, 0), feedback.length ? 100 : 0);
    for (const { label, count, share } of snapshot.sentimentCounts) {
      assert.ok(markdownReport(feedback).includes(`${label}：${count} 条（${share}%）`));
    }
  }
});

test('clearly denied safety lists do not become alerts or change positive feedback to negative', async () => {
  const normal = [
    '摄像头充电时温度正常，没有出现过热、冒烟或烧焦气味，整体使用体验非常满意。',
    '电池充电时未出现过热以及冒烟，不存在烧焦气味，整体很满意。',
    '充电正常，没有过热，冒烟或烧焦气味，整体满意。',
    'Charging works well. No overheating, smoke, or burning smell.',
    'Charging works well. It did not smoke or overheat.',
    'I’m satisfied. It didn’t get too hot while charging.',
  ];
  for (const text of normal) {
    const row = await analyzeFeedback(text, '手动录入');
    assert.equal(row.category, '电池与供电', text);
    assert.equal(row.sentiment, '正面', text);
    assert.equal(row.severity, '低', text);
    assert.ok(row.keywords.includes('充电'), text);
    assert.ok(row.keywords.every(keyword => ['续航', '充电'].includes(keyword)), text);
    assert.equal(summarize([row]).safetyById.size, 0, text);
  }
});

test('real hazards still trigger P0 when stated directly or after a negative clause', async () => {
  for (const [text, expected] of [
    ['充电时冒烟，并且有烧焦气味。', ['烧焦气味', '冒烟']],
    ['The camera overheated while charging.', ['过热']],
    ['没有冒烟，但是设备严重过热。', ['过热']],
    ['未出现过热或烧焦气味；但是机身冒烟。', ['冒烟']],
    ['No smoke or burning smell, but the camera overheated.', ['过热']],
    ['It did not overheat. Then it started smoking.', ['冒烟']],
    ['There was no smoke and overheating continues during charging.', ['过热']],
    ['It was not only overheating but also smoking.', ['过热', '冒烟']],
  ] as const) {
    const row = await analyzeFeedback(text, '手动录入');
    const snapshot = summarize([row]);
    assert.deepEqual(snapshot.safetyById.get(row.id), expected, text);
    assert.equal(snapshot.ranked[0]?.priority, 'P0', text);
    assert.equal(snapshot.ranked[0]?.pendingSafety, 1, text);
    assert.equal(row.sentiment, '负面', text);
    assert.equal(row.severity, '高', text);
  }
});

test('uncertain or nested negation retains potential safety signals for review', async () => {
  for (const text of [
    '我不确定是不是没有冒烟。',
    '没有出现过热或冒烟的可能性仍无法排除。',
    'I cannot confirm there was no overheating.',
    'It was not without smoke.',
  ]) {
    const row = await analyzeFeedback(text, '手动录入');
    const snapshot = summarize([row]);
    assert.ok(snapshot.safetyById.has(row.id), text);
    assert.equal(snapshot.ranked[0]?.priority, 'P0', text);
    assert.equal(snapshot.ranked[0]?.pendingSafety, 1, text);
  }
});
