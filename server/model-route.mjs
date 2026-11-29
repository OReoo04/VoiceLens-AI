import { analyzeWithQwen, ModelError } from './qwen.ts';

function localOptions() {
  try {
    process.loadEnvFile('.env.server.local');
  } catch (error) {
    if (error.code !== 'ENOENT') throw new ModelError(503, '无法加载服务端本地配置，请检查配置文件。');
  }
  return { apiKey: process.env.DASHSCOPE_API_KEY, baseUrl: process.env.DASHSCOPE_BASE_URL };
}

export function modelRoute(getOptions = localOptions, request = fetch) {
  return async (req, res, next) => {
    if (req.url?.split('?')[0] !== '/api/analyze') return next();
    function reply(status, body) {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    }
    const host = req.headers.host ?? '';
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ||
        (req.headers.origin && req.headers.origin !== `http://${host}`)) {
      return reply(403, { error: '模型接口仅接受本地工作台的请求。' });
    }
    if (req.method !== 'POST') return reply(405, { error: '请使用 POST 提交单条反馈。' });
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
      return reply(415, { error: '模型接口只接受 JSON 请求。' });
    }
    try {
      let body = '';
      req.setEncoding('utf8');
      // Keep reading without accumulating oversized bodies so the response can still be sent.
      let tooLarge = false;
      for await (const chunk of req) {
        if (tooLarge) continue;
        body += chunk;
        if (Buffer.byteLength(body) > 32_768) {
          tooLarge = true;
          body = '';
        }
      }
      if (tooLarge) return reply(413, { error: '反馈请求过长。' });
      let payload;
      try { payload = JSON.parse(body); }
      catch { return reply(400, { error: '无法读取反馈请求。' }); }
      if (!payload || typeof payload.text !== 'string') return reply(400, { error: '每次只接受一条文本反馈。' });
      const analysis = await analyzeWithQwen(payload.text, getOptions(), request);
      return reply(200, { analysis });
    } catch (error) {
      if (error instanceof ModelError) return reply(error.status, { error: error.message });
      return reply(500, { error: '本地模型接口处理失败，请重启本地服务后重试。' });
    }
  };
}
