import Papa from 'papaparse';

export const categories = ['连接与配网', '侦测与通知', '画质与夜视', '电池与供电', '存储与回放', '应用与账号', '其他'] as const;
export const sentiments = ['负面', '中性', '正面'] as const;
export const severities = ['高', '中', '低'] as const;
export type Category = typeof categories[number];
export type Sentiment = typeof sentiments[number];
export type Severity = typeof severities[number];
export type Source = '虚构样例' | 'CSV 导入' | '手动录入';
export type Analysis = { category: Category; sentiment: Sentiment; severity: Severity; keywords: string[] };
export type Feedback = Analysis & { id: string; text: string; source: Source; reviewed: boolean; analysisMethod?: 'model' };
export interface FeedbackAnalyzer {
  analyze(text: string): Analysis | Promise<Analysis>;
}

const disconnection = /断开(?:网络)?连接|自动断连|断连|(?:网络|连接)(?:中断|断开|丢失)|\bdisconnect(?:s|ed|ing|ion|ions)?\b|\b(?:drop(?:s|ped|ping)?|los(?:e|es|ing|t)) (?:its |the )?(?:Wi[ -]?Fi |network )?connection\b/i;
const restart = /重启|重新启动|重新开机|\b(?:reboot|restart|power[ -]cycle)(?:s|ed|ing)?\b/i;
const recurring = /每天|每晚|反复|频繁|总是|一直|经常|隔.{0,8}就|(?:只能|仅能).{0,16}(?:几|[一二三四五六七八九十\d]+)分钟|\b(?:every (?:night|day|few minutes)|keeps?|repeatedly|frequently|constantly)\b/i;
const liveViewFailure = /(?:无法|不能|没法|看不到)(?:再|正常)?(?:实时|直播|查看实时|观看实时)|\b(?:can't|cannot|unable to) (?:access|view|watch|see|open) (?:the |my )?(?:live (?:view|feed|stream)|live video)\b/i;

const safetyRules: [string, RegExp][] = [
  ['过热', /过热|异常发热|严重发热|发烫|烫手|温度(?:过高|异常)|\boverheat(?:s|ed|ing)?\b|\b(?:extremely|dangerously|unusually|excessively|very|too|really) hot\b|\bhot to (?:the )?touch\b/i],
  ['烧焦气味', /焦(?:糊|臭|煳)?味|烧焦(?:的)?(?:气味|味道)|\b(?:burning|burnt|burned|scorch(?:ing|ed)) (?:plastic |electrical )?(?:smell|odor|odour|scent)\b|\b(?:smell|odor|odour) of (?:burning|burnt)\b|\bsmells? (?:burnt|burned|like (?:something (?:is )?burning|burning plastic))\b/i],
  ['冒烟', /冒烟|出烟|冒(?:出)?[白黑浓]烟|\b(?:smoke|smokes|smoking|smoked)\b(?!\s+(?:alarms?|detectors?))/i],
  ['潜在火灾风险', /(?:起火|着火|火灾|燃烧|冒火|火花)|\b(?:catch(?:es|ing)?|caught) fire\b|\bfire (?:risks?|hazards?)\b|\b(?:a|the) fire\b(?!\s+(?:alarms?|detectors?|department|drills?|pits?|proof))|\bsparks?\b/i],
];
const riskTerm = `(?:(?:任何|明显的?|严重的?)\\s*|(?:any|a|an)\\s+)*(?:${safetyRules.map(([, pattern]) => pattern.source).join('|')})`;
const chineseDenial = /(?:没有(?:出现|发生|发现|观察到|闻到|看到)?|未(?:曾|出现|发生|发现|观察到|闻到|见)?|不存在|并未|从未|无)/.source;
const englishDenial = /(?:\b(?:no|never|without)\s+(?:(?:any |signs? of |evidence of |experienced |been )+)?|(?:\bnot|\b[a-z]+n't)\s+(?:(?:been |experienced? |notice |see |smell |get |become |detect |emit )+)?)/.source;
const assertedRisk = /(?!\s*(?:仍在|仍然存在|确实发生|发生了|\b(?:continues?|persists?|occurred|started|(?:was|were) (?:observed|detected|reported))\b))/.source;
const listedRisk = `${riskTerm}${assertedRisk}`;
const chineseListItem = `(?:\\s*、\\s*|(?:[，,]\\s*${listedRisk})*\\s*[，,]?\\s*(?:以及|或者|或|和|及|与)\\s*)${listedRisk}`;
const englishListItem = `(?:,\\s*${listedRisk})*,?\\s+(?:and|or|nor)\\s+${listedRisk}`;
const coordinatedRisk = `(?:${chineseListItem}|${englishListItem})`;
const negatedSafety = new RegExp(`(?:${chineseDenial}|${englishDenial})\\s*${riskTerm}${coordinatedRisk}*`, 'gi');
const uncertainDenial = /(?:不确定|不能排除|无法排除|无法确认|没有确认|不能说|并非|\b(?:not sure|not certain|uncertain|can't rule out|cannot rule out|can't confirm|cannot confirm)\b)[^。！？!?;；，,.\n]{0,48}$|\bnot\s*$/i;
const uncertainAfterDenial = /^\s*(?:的(?:可能性?|风险)(?:仍|也)?(?:无法|不能)排除|(?:仍|也)?(?:无法|不能)排除|(?:is|are)\s+(?:not ruled out|still possible))/i;

function withoutDeniedSafety(text: string) {
  const normalized = text.replace(/’/g, "'");
  // Consume only directly denied terms and coordinated lists. Leave ambiguous clauses for review.
  return normalized.replace(negatedSafety, (match, offset: number) => {
    const before = normalized.slice(Math.max(0, offset - 70), offset);
    const after = normalized.slice(offset + match.length);
    return uncertainDenial.test(before) || uncertainAfterDenial.test(after) ? match : ' ';
  });
}

function matchedSafetyKeywords(text: string) {
  return safetyRules.filter(([, pattern]) => pattern.test(text)).map(([keyword]) => keyword);
}

export function safetyKeywords(text: string) {
  return matchedSafetyKeywords(withoutDeniedSafety(text));
}

const rules: Record<Category, [string, RegExp][]> = {
  '连接与配网': [['离线', /离线|断线|掉线|\boffline\b/i], ['断开连接', disconnection], ['配网', /配网|连不上|无法连接|\bWi[ -]?Fi\b|\bpair(?:s|ed|ing)?\b|\bconnect(?:s|ed|ing|ion)?\b/i], ['信号', /信号|signal|router|路由器/i]],
  '侦测与通知': [['误报', /误报|false alarm|false positive/i], ['漏报', /漏报|没提醒|miss(?:ed|es|ing)? (?:motion|alert|event)/i], ['通知延迟', /通知延迟|delayed (?:alert|notification)|alert.*late/i], ['移动侦测', /侦测|检测|motion|detection|通知|notification|alert/i]],
  '画质与夜视': [['夜视', /夜视|night vision|infrared/i], ['画面模糊', /模糊|看不清|blurry|blurred|grainy/i], ['画质', /画质|分辨率|resolution|image quality|picture quality/i]],
  '电池与供电': [['续航', /电池|续航|耗电|battery|drain/i], ['充电', /充电|\bcharg(?:e|es|ed|ing)\b/i]],
  '存储与回放': [['录像', /录像|录制|recording|recorded|recordings|record\b/i], ['回放', /回放|playback/i], ['存储卡', /存储|SD 卡|SD card|storage/i]],
  '应用与账号': [['登录', /登录|账号|账户|log[ -]?in|sign[ -]?in|account/i], ['应用崩溃', /闪退|崩溃|crash/i], ['应用', /应用|客户端|\bapp\b/i]],
  '其他': [],
};

function categoryKeywords(category: Category, text: string) {
  return rules[category].filter(([, pattern]) => pattern.test(text)).map(([keyword]) => keyword);
}

const negative = /无法|不能|离线|失败|掉线|断线|太慢|不准|延迟|误报|漏报|模糊|闪退|崩溃|耗电|过热|冒烟|失效|丢失|看不清|连不上|offline|disconnect|can't|cannot|won't|fail|false alarm|missed|delayed|too late|blurry|grainy|crash|drain|overheat|smoke|lost|unusable|too (?:slow|many)/gi;
const positive = /满意|清晰|好用|稳定|流畅|喜欢|不错|好评|great|love|excellent|smooth|stable|crisp|reliable|works well|\bsatisfied\b/gi;
const critical = /完全无法|完全失效|无法使用|录像丢失|漏报|全[天晚].*离线|持续离线|unusable|won't (?:turn on|connect|pair)|can't (?:log in|connect|record)|missed (?:motion|event)|lost (?:all |the )?recordings?|offline all/i;
const mild = /建议|希望|偶尔|有时|轻微|sometimes|occasionally|minor|wish|would be nice/i;

export const ruleAnalyzer = {
  analyze(text) {
    const matches = categories.map(category => ({
      category,
      keywords: categoryKeywords(category, text),
    })).sort((a, b) => b.keywords.length - a.keywords.length);
    const safetyText = withoutDeniedSafety(text);
    const risks = matchedSafetyKeywords(safetyText);
    const match = matches[0];
    const category = risks.length ? '电池与供电' : match.keywords.length ? match.category : '其他';
    const keywords = risks.length ? [...categoryKeywords(category, text), ...risks] : match.keywords;
    if (category === '连接与配网' && restart.test(text)) keywords.push('重启');
    const flags = /没有误报|无误报|没掉线|没有掉线|不模糊|没有延迟|no false alarms?|never disconnects?|not blurry|no delay/gi;
    const toneText = safetyText.replace(flags, ' smooth ');
    const disconnected = disconnection.test(toneText);
    const negatives = (toneText.match(negative) ?? []).length + Number(disconnected);
    const positives = (toneText.match(positive) ?? []).length;
    const high = risks.length > 0 || critical.test(toneText) ||
      (category === '连接与配网' && (disconnected || /离线|断线|掉线|\boffline\b/i.test(toneText)) &&
      (recurring.test(toneText) || liveViewFailure.test(toneText)));
    const sentiment = high || negatives > positives ? '负面' : positives > negatives ? '正面' : '中性';
    const severity = high ? '高' : negatives > 0 && !mild.test(toneText) ? '中' : '低';
    return { category, sentiment, severity, keywords };
  },
} satisfies FeedbackAnalyzer;

export function refreshUnreviewedFeedback(rows: Feedback[]): Feedback[] {
  return rows.map(row => row.reviewed || row.analysisMethod === 'model' ? row : { ...row, ...ruleAnalyzer.analyze(row.text) });
}

export async function analyzeFeedback(text: string, source: Source, analyzer: FeedbackAnalyzer = ruleAnalyzer): Promise<Feedback> {
  const clean = text.trim();
  return { id: crypto.randomUUID(), text: clean, source, reviewed: false, ...await analyzer.analyze(clean) };
}

export function parseFeedbackCsv(input: string): string[] {
  const parsed = Papa.parse<string[]>(input.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter: ',' });
  if (parsed.errors.length) throw new Error('CSV 格式有误，请检查引号与分隔符。');
  const [header, ...rows] = parsed.data;
  const index = header?.findIndex(value => ['反馈内容', '反馈', '内容', 'feedback', 'text', 'comment', 'content'].includes(value.trim().toLowerCase())) ?? -1;
  if (index < 0) throw new Error('CSV 需包含「反馈内容」或 feedback / text 列。');
  const entries = rows.map(row => row[index]?.trim()).filter(Boolean);
  if (!entries.length) throw new Error('未找到有效反馈，请在表头下一行开始填写。');
  return entries;
}

export const severityWeights: Record<Severity, number> = { 高: 5, 中: 3, 低: 1 };
const recommendations: Record<Category, string> = {
  '连接与配网': '梳理配网失败节点，补充失败原因提示，并验证弱网环境下的自动重连。',
  '侦测与通知': '按漏报、误报和延迟回放典型场景，优先验证告警链路与侦测参数。',
  '画质与夜视': '复现低照度与逆光场景，验证夜视切换、曝光和清晰度。',
  '电池与供电': '优先复核过热等安全信号，排查高唤醒场景并验证电池消耗。',
  '存储与回放': '验证录像写入、异常中断和回放链路，明确存储不足提示。',
  '应用与账号': '按设备与应用版本复现登录、闪退问题，定位失败环节。',
  '其他': '人工归纳未覆盖的问题，补充复现场景后再确定优化方向。',
};

function distributePercentages(counts: number[], total: number) {
  if (!total) return counts.map(() => 0);
  const percentages = counts.map(count => Math.floor(count * 100 / total));
  const remaining = 100 - percentages.reduce((sum, share) => sum + share, 0);
  const byRemainder = counts.map((count, index) => ({ index, remainder: count * 100 % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder.slice(0, remaining)) percentages[index]++;
  return percentages;
}

export const safetyPriorityRule = '原文出现过热、烧焦气味、冒烟或潜在火灾等信号时，单条反馈即可触发 P0 安全风险预警。明确否定仅作用于直接关联或并列列出的信号。转折后的新风险及语义不明确的信号保留预警，优先人工复核。复核后仍保留原文预警及复核状态。';

export function summarize(rows: Feedback[]) {
  const total = rows.length;
  const countsBySentiment = sentiments.map(label => rows.filter(row => row.sentiment === label).length);
  const shares = distributePercentages(countsBySentiment, total);
  const sentimentCounts = sentiments.map((label, index) => ({ label, count: countsBySentiment[index], share: shares[index] }));
  const safetyById = new Map<string, string[]>();
  for (const row of rows) {
    const signals = safetyKeywords(row.text);
    if (signals.length) safetyById.set(row.id, signals);
  }
  const negativeCount = sentimentCounts[0].count;
  const highCount = rows.filter(row => row.severity === '高').length;
  const reviewed = rows.filter(row => row.reviewed).length;
  const groups = categories.map(label => {
    const items = rows.filter(row => row.category === label);
    const issues = items.filter(row => row.sentiment !== '正面' || row.severity !== '低');
    const counts = severities.map(severity => issues.filter(row => row.severity === severity).length);
    const score = counts.reduce((sum, count, index) => sum + count * severityWeights[severities[index]], 0);
    const safetyCount = items.filter(row => safetyById.has(row.id)).length;
    const pendingSafety = items.filter(row => !row.reviewed && safetyById.has(row.id)).length;
    const priority = safetyCount || score >= 15 ? 'P0' : score >= 7 ? 'P1' : 'P2';
    return { label, total: items.length, count: issues.length, counts, score, priority, safetyCount, pendingSafety, advice: safetyCount ? '优先人工复核原文中的安全信号，核实发生时的设备状态与充电条件。' : recommendations[label] };
  });
  const ranked = groups.filter(group => group.count || group.safetyCount)
    .sort((a, b) => Number(b.safetyCount > 0) - Number(a.safetyCount > 0) ||
      Number(b.pendingSafety > 0) - Number(a.pendingSafety > 0) || b.score - a.score || b.count - a.count);
  return { total, sentimentCounts, negativeCount, highCount, reviewed, groups, ranked, safetyById };
}

export const percentage = (count: number, total: number) => total ? Math.round(count / total * 100) : 0;

function safetyAlert(text: string) {
  const signals = safetyKeywords(text);
  return signals.length ? `P0 安全风险：${signals.join('、')}` : '';
}

export function feedbackCsv(rows: Feedback[]) {
  return '\uFEFF' + Papa.unparse({
    fields: ['反馈内容', '来源', '分类', '情绪', '严重程度', '关键词', '人工复核', '安全风险预警'],
    data: rows.map(row => [row.text, row.source, row.category, row.sentiment, row.severity, row.keywords.join('、'), row.reviewed ? '已复核' : '待复核', safetyAlert(row.text)]),
  }, { escapeFormulae: true });
}

export function markdownReport(rows: Feedback[]) {
  const snapshot = summarize(rows);
  const modelCount = rows.filter(row => row.analysisMethod === 'model').length;
  const lines = [
    '# VoiceLens AI 用户反馈分析报告',
    '',
    modelCount
      ? `分类、情绪、关键词和严重程度的初始分析来源：百炼 qwen3.8-flash ${modelCount} 条，本地规则 ${rows.length - modelCount} 条。报告使用已保存的分析和人工复核结果。`
      : '规则分析演示模式。分类、情绪、关键词和严重程度基于中英文关键词匹配，可能误判，请人工复核。',
    '',
    '## 数据概览',
    '',
    `- 反馈总数：${snapshot.total} 条`,
    `- 来源：虚构样例 ${rows.filter(row => row.source === '虚构样例').length} 条，CSV 导入 ${rows.filter(row => row.source === 'CSV 导入').length} 条，手动录入 ${rows.filter(row => row.source === '手动录入').length} 条`,
    `- 高严重度：${snapshot.highCount} 条，已复核：${snapshot.reviewed} 条`,
    ...snapshot.sentimentCounts.map(({ label, count, share }) => `- ${label}：${count} 条（${share}%）`),
    '',
    '## 分类分布',
    '',
    ...snapshot.groups.filter(group => group.total > 0).map(group => `- ${group.label}：${group.total} 条`),
    '',
    '## P0 安全风险预警',
    '',
    safetyPriorityRule,
    '',
    `- 原文命中 ${snapshot.safetyById.size} 条，其中 ${rows.filter(row => !row.reviewed && snapshot.safetyById.has(row.id)).length} 条待优先复核。`,
    '',
    '## 问题优先级与优化建议',
    '',
    '问题统计排除同时为正面和低严重度的反馈。分数 = 高 × 5 + 中 × 3 + 低 × 1。P0 ≥ 15，P1 ≥ 7，P2 < 7。',
    '',
  ];
  if (!snapshot.ranked.length) lines.push('暂无可排序的问题。');
  snapshot.ranked.forEach(group => lines.push(
    `### ${group.priority} · ${group.label}${group.safetyCount ? '（安全风险）' : ''}`,
    '',
    `- 问题 ${group.count} 条，高 / 中 / 低分别为 ${group.counts.join(' / ')} 条，累计 ${group.score} 分。`,
    ...(group.safetyCount ? [`- 原文命中安全风险 ${group.safetyCount} 条，其中 ${group.pendingSafety} 条待优先复核。`] : []),
    `- 建议：${group.advice}`,
    '',
  ));
  return lines.join('\n');
}
