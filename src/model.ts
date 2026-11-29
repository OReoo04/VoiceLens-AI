import type { Analysis, FeedbackAnalyzer } from './analysis.ts';

export const modelAnalyzer: FeedbackAnalyzer = {
  async analyze(text): Promise<Analysis> {
    let response: Response;
    try {
      response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
    } catch {
      throw new Error('无法连接本地模型接口，请检查开发服务器是否正在运行。');
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.analysis) {
      throw new Error(typeof payload?.error === 'string' ? payload.error : '本地模型接口不可用，请重启开发服务器。');
    }
    return payload.analysis;
  },
};

export const modelTestFeedback = '虚构测试反馈：摄像头每晚自动断开 Wi-Fi，重启后只能恢复几分钟。';
