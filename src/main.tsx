import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, AudioLines, ChartNoAxesColumnIncreasing, ChevronDown, ChevronLeft, ChevronRight,
  CircleAlert, CircleHelp, ClipboardCheck, Download, FileSpreadsheet, FileText, Layers3,
  LayoutDashboard, MessageSquare, Pencil, Plus, Search, Sparkles, Target, Upload, X,
} from 'lucide-react';
import {
  analyzeFeedback, categories, feedbackCsv, markdownReport, parseFeedbackCsv, percentage, refreshUnreviewedFeedback, safetyPriorityRule,
  sentiments, severities, summarize, type Analysis, type Feedback,
} from './analysis.ts';
import { modelAnalyzer, modelTestFeedback } from './model.ts';
import { demoFeedback } from './demo.ts';
import './styles.css';

const publicDemo = import.meta.env.MODE === 'public-demo';
const storageKey = 'voicelens-feedback-v1';
const sectionFromHash = () => {
  const id = location.hash.slice(1);
  return id === 'feedback' || id === 'insights' ? id : 'overview';
};
const toneColors = ['#6860ed', '#a7a2f8', '#dddafe'];
const pageSize = 6;
const number = new Intl.NumberFormat('zh-CN');

function initialFeedback() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) return refreshUnreviewedFeedback(JSON.parse(saved) as Feedback[]);
  } catch { /* Use sample data if local storage is unavailable. */ }
  return demoFeedback();
}

function download(content: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Dialog({ title, description, children, onClose }: {
  title: string; description: string; children: ReactNode; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog-inner">
      <header className="dialog-header"><div><h2>{title}</h2><p>{description}</p></div>
        <button className="icon-button" aria-label="关闭" onClick={onClose}><X size={19} /></button></header>
      {children}
    </div>
  </dialog>;
}

function App() {
  const [rows, setRows] = useState(initialFeedback);
  const [analysisMode, setAnalysisMode] = useState<'rules' | 'model'>('rules');
  const [modelTest, setModelTest] = useState<{ state: 'idle' | 'running' | 'success' | 'error'; message: string }>({ state: 'idle', message: '' });
  const [modal, setModal] = useState<'import' | 'manual' | 'rules' | 'mode' | 'remove-demo' | null>(null);
  const [editing, setEditing] = useState<Feedback | null>(null);
  const [draft, setDraft] = useState('');
  const [keywordDraft, setKeywordDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [section, setSection] = useState(sectionFromHash);
  const [exportOpen, setExportOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [review, setReview] = useState('');
  const [page, setPage] = useState(1);
  const exportMenu = useRef<HTMLDivElement>(null);
  const summary = useMemo(() => summarize(rows), [rows]);
  const filtered = useMemo(() => rows.filter(row => {
    const query = search.trim().toLowerCase();
    return (!category || row.category === category) &&
      (!review || row.reviewed === (review === 'done')) &&
      (!query || [row.text, ...row.keywords, row.category].some(value => value.toLowerCase().includes(query)));
  }).sort((a, b) => Number(!b.reviewed && summary.safetyById.has(b.id)) -
    Number(!a.reviewed && summary.safetyById.has(a.id))), [rows, search, category, review, summary.safetyById]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const demoCount = rows.filter(row => row.source === '虚构样例').length;

  useEffect(() => {
    const onHashChange = () => setSection(sectionFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(rows)); setStorageError(false); }
    catch { setStorageError(true); }
  }, [rows]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!exportOpen) return;
    const click = (event: PointerEvent) => {
      if (event.target instanceof Node && !exportMenu.current?.contains(event.target)) setExportOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setExportOpen(false); };
    document.addEventListener('pointerdown', click);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', click); document.removeEventListener('keydown', key); };
  }, [exportOpen]);

  function openModal(next: typeof modal) {
    setError(''); setDraft(''); setFile(null); setModal(next);
  }

  function loadDemo() {
    if (demoCount) { setNotice('30 条虚构样例已在工作区'); return; }
    setRows(current => [...demoFeedback(), ...current]);
    setNotice('已加载 30 条虚构样例');
  }

  async function submitInput(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      let imported: Feedback[];
      if (modal === 'import') {
        if (!file) throw new Error('请选择 CSV 文件。');
        const bytes = await file.arrayBuffer();
        let contents: string;
        try { contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { throw new Error('请将 CSV 另存为 UTF-8 编码后再上传。'); }
        const texts = parseFeedbackCsv(contents);
        imported = await Promise.all(texts.map(value => analyzeFeedback(value, 'CSV 导入')));
      } else {
        if (!draft.trim()) throw new Error('请输入一条反馈。');
        if (!publicDemo && analysisMode === 'model') {
          imported = [{ ...await analyzeFeedback(draft, '手动录入', modelAnalyzer), analysisMethod: 'model' }];
        } else {
          imported = [await analyzeFeedback(draft, '手动录入')];
        }
      }
      setRows(current => [...imported, ...current]);
      setPage(1); setSearch(''); setCategory(''); setReview('');
      setModal(null);
      setNotice(`已分析并添加 ${imported.length} 条反馈`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '处理失败，请重试。');
    } finally { setBusy(false); }
  }

  async function testModel() {
    if (publicDemo || modelTest.state === 'running') return;
    setModelTest({ state: 'running', message: '正在发送一条虚构反馈…' });
    try {
      const result = await modelAnalyzer.analyze(modelTestFeedback);
      setModelTest({ state: 'success', message: `连接成功 · ${result.category} / ${result.sentiment} / ${result.severity}严重度 · 关键词：${result.keywords.join('、') || '无'}` });
    } catch (failure) {
      setModelTest({ state: 'error', message: failure instanceof Error ? failure.message : '连接测试失败，请重试。' });
    }
  }

  function beginReview(row: Feedback) {
    setEditing(row);
    setKeywordDraft(row.keywords.join('、'));
  }

  function saveReview(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const keywords = [...new Set(keywordDraft.split(/[,，、\n]/).map(value => value.trim()).filter(Boolean))];
    setRows(current => current.map(row => row.id === editing.id ? { ...editing, keywords, reviewed: true } : row));
    setEditing(null);
    setNotice('已保存复核结果，看板已更新');
  }

  function exportFile(format: 'csv' | 'md') {
    if (format === 'csv') download(feedbackCsv(rows), 'text/csv;charset=utf-8', 'VoiceLens-反馈明细.csv');
    else download(markdownReport(rows), 'text/markdown;charset=utf-8', 'VoiceLens-分析报告.md');
    setExportOpen(false);
    setNotice('已生成下载文件');
  }

  const stats = [
    { label: '反馈总量', value: summary.total, caption: '当前工作区全部反馈', icon: MessageSquare, color: 'violet' },
    { label: '负面反馈', value: summary.negativeCount, caption: `占全部反馈 ${summary.sentimentCounts[0].share}%`, icon: Activity, color: 'rose' },
    { label: '高严重度', value: summary.highCount, caption: '建议优先人工复核', icon: CircleAlert, color: 'amber' },
    { label: '已人工复核', value: summary.reviewed, caption: `复核进度 ${percentage(summary.reviewed, summary.total)}%`, icon: ClipboardCheck, color: 'mint' },
  ];
  const plotted = [...summary.groups].sort((a, b) => b.total - a.total);
  const ceiling = Math.max(4, Math.ceil((plotted[0]?.total ?? 0) / 4) * 4);
  let lastStop = 0;
  const segments = summary.sentimentCounts.map(({ count }, index) => {
    const start = lastStop;
    lastStop += summary.total ? count / summary.total * 100 : 0;
    return `${toneColors[index]} ${start}% ${lastStop}%`;
  });

  const nav = [
    { id: 'overview', label: '概览看板', icon: LayoutDashboard },
    { id: 'insights', label: '问题洞察', icon: Target },
    { id: 'feedback', label: '反馈明细', icon: Layers3 },
  ];

  return <div className="layout">
    <aside className="sidebar">
      <a className="brand" href="#overview" onClick={() => setSection('overview')}>
        <span className="brand-icon"><AudioLines size={23} /></span><span>VoiceLens <b>AI</b><small>用户反馈智能洞察</small></span>
      </a>
      <div className="nav-caption">工作台</div>
      <nav aria-label="工作台">{nav.map(({ id, label, icon: Icon }) =>
        <a key={id} href={`#${id}`} onClick={() => setSection(id)} className={section === id ? 'active' : ''}
          aria-current={section === id ? 'location' : undefined}><Icon size={18} />{label}</a>)}</nav>
      <div className="sidebar-bottom">
        <button className="rules-link" onClick={() => openModal('rules')}><CircleHelp size={17} /> 分析规则说明</button>
        <div className="workspace"><span className="workspace-icon"><Sparkles size={15} /></span><div>演示工作区<small>本地数据</small></div></div>
      </div>
    </aside>

    <div className="stage">
      <header className="topbar">
        <div className="breadcrumb">工作台 <ChevronRight size={14} /> <strong>{nav.find(item => item.id === section)?.label}</strong></div>
        <div className="top-actions">
          <button className="mode" onClick={() => openModal('mode')}><span />{analysisMode === 'model' ? '大模型分析模式' : '规则分析模式'}<ChevronDown size={13} /></button>
          <div className="export-wrapper" ref={exportMenu}>
            <button className="button border" aria-expanded={exportOpen} onClick={() => setExportOpen(!exportOpen)}><Download size={16} /> 导出<ChevronDown size={14} /></button>
            {exportOpen && <div className="export-menu">
              <button onClick={() => exportFile('csv')}><FileSpreadsheet size={17} /> CSV 反馈明细</button>
              <button onClick={() => exportFile('md')}><FileText size={17} /> Markdown 分析报告</button>
            </div>}
          </div>
        </div>
      </header>

      <main id="overview">
        <section className="hero" aria-labelledby="overview-title">
          <div className="hero-art" aria-hidden="true">
            <span className="orbit orbit-one" /><span className="orbit orbit-two" /><span className="orbit orbit-three" />
            <span className="orb"><AudioLines size={76} strokeWidth={1.35} /></span>
            <span className="star star-a">✦</span><span className="star star-b">✦</span><span className="star star-c">✦</span>
            <span className="dot dot-a" /><span className="dot dot-b" />
          </div>
          <div className="hero-copy">
            <div className="hero-label"><Sparkles size={14} /> VOICE OF CUSTOMER</div>
            <h1 id="overview-title">用户反馈洞察</h1>
            <p>汇总中英文用户反馈，识别高频问题，排出产品优化优先级。</p>
            <div className="hero-actions">
              <button className="button bright" onClick={() => openModal('import')}><Upload size={17} /> 上传 CSV</button>
              <button className="button ghost" onClick={() => openModal('manual')}><Plus size={18} /> 手动录入</button>
              <button className="button hero-link" onClick={loadDemo}><Layers3 size={16} /> 加载虚构样例</button>
            </div>
          </div>
        </section>

        <div className="section-heading">
          <h2>反馈概览</h2>
          {demoCount > 0 && <span className="source-chip"><span />包含 {demoCount} 条虚构样例<button aria-label="移除虚构样例" title="移除虚构样例" onClick={() => openModal('remove-demo')}><X size={13} /></button></span>}
        </div>
        {storageError && <p className="error" role="alert">浏览器无法保存数据，刷新前请导出结果。</p>}
        <div className="stats">{stats.map(({ label, value, caption, icon: Icon, color }) => <article key={label} className="card stat">
          <span className={`stat-icon ${color}`}><Icon size={18} /></span>
          <div className="stat-name">{label}</div><strong>{number.format(value)}</strong><span className="stat-caption">{caption}</span>
        </article>)}</div>

        <div className="charts">
          <article className="card chart">
            <header><span className="section-icon"><ChartNoAxesColumnIncreasing size={18} /></span><div><h3>问题分类分布</h3><p>各分类包含的反馈数量</p></div></header>
            <div className="bar-chart">{plotted.map(group => <div className="bar-row" key={group.label}>
              <span>{group.label}</span><div className="bar-track"><div className="bar-fill" style={{ width: `${group.total / ceiling * 100}%` }} /></div>
              <strong>{group.total}</strong>
            </div>)}</div>
          </article>
          <article className="card chart">
            <header><span className="section-icon"><Activity size={18} /></span><div><h3>情绪分布</h3><p>全部反馈的情绪构成</p></div></header>
            <div className="donut-wrap"><div className="donut" aria-hidden="true" style={{ background: summary.total ? `conic-gradient(${segments.join(',')})` : '#eeecf8' }}>
              <div className="donut-center"><strong>{number.format(summary.total)}</strong><span>反馈总数</span></div>
            </div></div>
            <div className="legend">{summary.sentimentCounts.map(({ label, count, share }, index) => <div key={label}>
              <span className="legend-dot" style={{ background: toneColors[index] }} /><span>{label}</span><small>{count} 条</small><strong>{share}%</strong>
            </div>)}</div>
          </article>
        </div>

        <section id="insights">
          <div className="section-heading"><h2>高频问题与优化建议</h2><button className="subtle-button" onClick={() => openModal('rules')}><CircleHelp size={16} /> 评分规则</button></div>
          <div className="card table-card">
            <div className="table-scroll"><table>
              <thead><tr><th>优先级</th><th>问题分类</th><th>频次</th><th>评分依据（高 / 中 / 低）</th><th>产品优化建议</th></tr></thead>
              <tbody>{summary.ranked.map(group => <tr key={group.label}>
                <td><span className={`tag ${group.priority.toLowerCase()}`}>{group.priority}{group.safetyCount > 0 && ' 安全风险'}</span>
                  {group.safetyCount > 0 && <span className="table-secondary">{group.safetyCount} 条预警 · {group.pendingSafety} 条待复核</span>}</td>
                <td><button className="category-link" onClick={() => { setCategory(group.label); setSearch(''); setReview(''); setPage(1); setSection('feedback'); location.hash = 'feedback'; }}>{group.label}</button></td>
                <td>{group.count} 条</td><td><strong>{group.score} 分</strong><span className="table-secondary">{group.counts.join(' / ')} 条</span></td><td className="advice">{group.advice}</td>
              </tr>)}</tbody>
            </table></div>
            {!summary.ranked.length && <p className="empty">暂无可排序的问题。</p>}
          </div>
        </section>

        <section id="feedback">
          <div className="section-heading"><h2>反馈明细</h2><button className="subtle-button" onClick={() => openModal('manual')}><Plus size={17} /> 添加反馈</button></div>
          <div className="card table-card">
            <div className="filters">
              <label className="search"><Search size={17} /><input aria-label="搜索反馈" placeholder="搜索反馈内容或关键词" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label>
              <select aria-label="筛选问题分类" value={category} onChange={event => { setCategory(event.target.value); setPage(1); }}><option value="">全部分类</option>{categories.map(item => <option key={item}>{item}</option>)}</select>
              <select aria-label="筛选复核状态" value={review} onChange={event => { setReview(event.target.value); setPage(1); }}><option value="">全部复核状态</option><option value="pending">待复核</option><option value="done">已复核</option></select>
            </div>
            <div className="table-scroll"><table className="feedback-table">
              <thead><tr><th>反馈内容</th><th>问题分类</th><th>情绪</th><th>严重度</th><th>关键词</th><th>复核状态</th><th>操作</th></tr></thead>
              <tbody>{filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => <tr key={row.id}>
                <td className="feedback-text">{row.text}<span className="table-secondary">{row.source}{row.analysisMethod === 'model' && ' · 大模型'}</span>
                  {summary.safetyById.has(row.id) && <span className="tag p0">P0 安全风险</span>}</td><td>{row.category}</td>
                <td><span className={`tag tone-${sentiments.indexOf(row.sentiment)}`}>{row.sentiment}</span></td>
                <td><span className={`tag level-${severities.indexOf(row.severity)}`}>{row.severity}</span></td>
                <td>{row.keywords.join('、') || '—'}</td>
                <td><span className={row.reviewed ? 'reviewed' : 'pending'}>{row.reviewed ? '已复核' : '待复核'}</span></td>
                <td><button className="subtle-button edit-button" onClick={() => beginReview(row)}><Pencil size={14} /> 复核</button></td>
              </tr>)}</tbody>
            </table></div>
            {!filtered.length && <p className="empty">当前筛选条件下暂无反馈。</p>}
            <div className="pagination"><span>共 {filtered.length} 条反馈</span><div>
              <button className="icon-button" aria-label="上一页" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={17} /></button>
              <span>{currentPage} / {pages}</span>
              <button className="icon-button" aria-label="下一页" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={17} /></button>
            </div></div>
          </div>
        </section>
        <footer>VoiceLens AI · 用户反馈智能洞察</footer>
      </main>
    </div>

    {(modal === 'import' || modal === 'manual') && <Dialog title={modal === 'import' ? '上传 CSV' : '手动录入反馈'}
      description={modal === 'import' ? '上传 UTF-8 CSV 文件，批量导入始终使用本地规则分析。' :
        analysisMode === 'model' ? '提交后仅将这一条反馈发送给阿里云百炼，请先去除敏感信息。' :
          '输入一条中文或英文反馈，添加后立即执行规则分析。'}
      onClose={() => { if (!busy) setModal(null); }}>
      <form onSubmit={submitInput}>
        {modal === 'import' ? <>
          <label className="file-picker"><Upload size={23} /><span>{file?.name ?? '选择 CSV 文件'}</span><input type="file" accept=".csv,text/csv" aria-label="选择 CSV 文件" disabled={busy} onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
          <p className="form-note">支持「反馈内容」、feedback 或 text 等表头。</p>
          <button type="button" className="subtle-button" onClick={() => download('\uFEFF反馈内容\r\n', 'text/csv;charset=utf-8', 'VoiceLens-导入模板.csv')}><Download size={15} /> 下载 CSV 模板</button>
        </> : <label className="field">反馈内容<textarea autoFocus rows={5} value={draft} onChange={event => setDraft(event.target.value)} placeholder="例如：摄像头连接 Wi-Fi 后经常离线。" /></label>}
        {error && <>
          <p className="error" role="alert">{error}</p>
          {modal === 'manual' && analysisMode === 'model' && <button type="button" className="subtle-button" onClick={() => {
            setAnalysisMode('rules'); setError('');
          }}>切换规则分析模式</button>}
        </>}
        <div className="dialog-actions"><button type="button" className="button border" disabled={busy} onClick={() => setModal(null)}>取消</button><button className="button primary" disabled={busy}>{busy ? '分析中…' : '添加并分析'}</button></div>
      </form>
    </Dialog>}

    {modal === 'remove-demo' && <Dialog title="移除虚构样例" description="移除全部虚构样例及其复核记录。上传和手动录入的反馈仍可继续查看。" onClose={() => setModal(null)}>
      <div className="dialog-actions">
        <button className="button border" onClick={() => setModal(null)}>取消</button>
        <button className="button primary" onClick={() => {
          setRows(current => current.filter(row => row.source !== '虚构样例'));
          setPage(1); setModal(null); setNotice('已移除虚构样例');
        }}>移除样例</button>
      </div>
    </Dialog>}

    {modal === 'mode' && <Dialog title="分析模式" description={publicDemo ? '公开演示使用本地规则分析。' : '选择手动录入使用的分析方式。CSV 导入和虚构样例始终使用本地规则。'} onClose={() => setModal(null)}>
      <div className="mode-options">
        <button className={`button ${analysisMode === 'rules' ? 'primary' : 'border'}`} aria-pressed={analysisMode === 'rules'} onClick={() => setAnalysisMode('rules')}>规则分析</button>
        <button className={`button ${analysisMode === 'model' ? 'primary' : 'border'}`} disabled={publicDemo} aria-pressed={analysisMode === 'model'} onClick={() => setAnalysisMode('model')}>大模型分析</button>
      </div>
      <p className="form-note">{publicDemo ? '如需体验大模型分析，请在本地运行项目并配置百炼 API Key。' : '大模型使用阿里云百炼 qwen3.8-flash。连接测试仅发送一条虚构反馈，消耗一次模型调用，测试结果不计入看板。'}</p>
      {modelTest.message && <p className={modelTest.state === 'error' ? 'error' : 'form-note'} role={modelTest.state === 'error' ? 'alert' : 'status'}>{modelTest.message}</p>}
      <div className="dialog-actions">
        <button className="button border" disabled={publicDemo || modelTest.state === 'running'} onClick={testModel}>测试模型连接</button>
        <button className="button primary" onClick={() => setModal(null)}>完成</button>
      </div>
    </Dialog>}

    {modal === 'rules' && <Dialog title="分析规则说明" description="本地规则用于规则分析和批量导入。安全预警始终依据反馈原文。" onClose={() => setModal(null)}>
      <div className="rules-copy">
        <h3>分类与严重程度</h3><p>分类取匹配关键词最多的主题，同分按固定分类顺序。安全信号归入电池与供电。反复断连、断连影响实时查看、录像丢失和安全信号等优先判为负面、高严重度。</p>
        <h3>优先级计算</h3><p>同时为正面和低严重度的反馈不计入问题。每类问题分数为高 × 5 + 中 × 3 + 低 × 1。P0 ≥ 15 分，P1 为 7–14 分，P2 ≤ 6 分。同分时按频次降序排列。</p>
        <h3>P0 安全风险预警</h3><p>{safetyPriorityRule}</p>
        <h3>能力边界</h3><p>规则可能漏判同义词、反讽或复杂语境。优化建议按问题分类提供，请结合原始反馈人工验证。上传和录入的数据保存在当前浏览器。</p>
      </div>
    </Dialog>}

    {editing && <Dialog title="复核分析结果" description="保存后，统计、优先级和报告将使用复核结果。" onClose={() => setEditing(null)}>
      <form onSubmit={saveReview}>
        <blockquote>{editing.text}</blockquote>
        <div className="review-fields">
          <label className="field">分类<select value={editing.category} onChange={event => setEditing({ ...editing, category: event.target.value as Analysis['category'] })}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
          <label className="field">情绪<select value={editing.sentiment} onChange={event => setEditing({ ...editing, sentiment: event.target.value as Analysis['sentiment'] })}>{sentiments.map(value => <option key={value}>{value}</option>)}</select></label>
          <label className="field">严重度<select value={editing.severity} onChange={event => setEditing({ ...editing, severity: event.target.value as Analysis['severity'] })}>{severities.map(value => <option key={value}>{value}</option>)}</select></label>
        </div>
        <label className="field">关键词<input value={keywordDraft} onChange={event => setKeywordDraft(event.target.value)} placeholder="用逗号或顿号分隔" /></label>
        <div className="dialog-actions"><button type="button" className="button border" onClick={() => setEditing(null)}>取消</button><button className="button primary">保存复核</button></div>
      </form>
    </Dialog>}
    <div className={notice ? 'toast visible' : 'toast'} role="status">{notice && <><ClipboardCheck size={19} />{notice}</>}</div>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
