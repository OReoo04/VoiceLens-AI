import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { analyzeWithQwen } from '../server/qwen.ts';
import { modelRoute } from '../server/model-route.mjs';
import { analyzeFeedback, markdownReport, refreshUnreviewedFeedback, summarize, type Analysis, type Feedback } from '../src/analysis.ts';

const fixtureKey = 'mock-key-for-tests-only';
const output = { category: '连接与配网', sentiment: '负面', keywords: ['断开连接'], severity: '高' } satisfies Analysis;
const completion = (value: unknown = output) => Response.json({
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
});

test('Qwen adapter sends exactly one completion with server-side authorization and returns only analysis fields', async () => {
  let calls = 0;
  const request: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('Authorization'), `Bearer ${fixtureKey}`);
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'qwen3.8-flash');
    assert.equal(body.enable_thinking, false);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.deepEqual(body.messages[1], { role: 'user', content: '摄像头一直掉线' });
    assert.equal(body.messages.length, 2);
    assert.doesNotMatch(String(init?.body), new RegExp(fixtureKey));
    return completion({ ...output, priority: 'P0', reviewed: true });
  };
  assert.deepEqual(await analyzeWithQwen('  摄像头一直掉线  ', { apiKey: fixtureKey }, request), output);
  assert.equal(calls, 1);
});

test('missing configuration and unsupported URLs fail before any network request', async () => {
  const request: typeof fetch = async () => assert.fail('Unexpected upstream request');
  await assert.rejects(analyzeWithQwen('设备断连', {}, request), /尚未配置 DASHSCOPE_API_KEY/);
  await assert.rejects(analyzeWithQwen('设备断连', { apiKey: fixtureKey, baseUrl: 'https://example.com/compatible-mode/v1' }, request), /BASE_URL 配置无效/);
});

test('upstream errors are explicit, sanitized, and never fall back to rules', async () => {
  for (const [status, reason] of [[401, /鉴权失败/], [403, /调用权限/], [429, /限流或额度/]] as const) {
    await assert.rejects(analyzeWithQwen('设备断连', { apiKey: fixtureKey }, async () => new Response(fixtureKey, { status })),
      (error: Error) => reason.test(error.message) && !error.message.includes(fixtureKey));
  }
  await assert.rejects(analyzeWithQwen('设备断连', { apiKey: fixtureKey }, async () => completion({ ...output, severity: '未知' })), /不符合预期/);
  await assert.rejects(analyzeWithQwen('设备断连', { apiKey: fixtureKey }, async () => completion({ ...output, keywords: [fixtureKey] })),
    (error: Error) => /不应出现在分析结果/.test(error.message) && !error.message.includes(fixtureKey));
  await assert.rejects(analyzeWithQwen('设备断连', { apiKey: fixtureKey }, async () => { throw new Error(fixtureKey); }),
    (error: Error) => /无法连接百炼/.test(error.message) && !error.message.includes(fixtureKey));
});

test('local API rejects batch and cross-origin requests and returns sanitized JSON', async () => {
  let calls = 0;
  const route = modelRoute(() => ({ apiKey: fixtureKey }), async () => {
    calls++;
    return completion();
  });
  async function post(body: unknown, origin = 'http://127.0.0.1:5173') {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), {
      url: '/api/analyze', method: 'POST', headers: { host: '127.0.0.1:5173', origin, 'content-type': 'application/json' },
    });
    let response = '';
    const res = { statusCode: 0, setHeader() {}, end(text: string) { response = text; } };
    await route(req, res, () => assert.fail('Route did not match'));
    return { status: res.statusCode, response: JSON.parse(response) };
  }
  assert.equal((await post({ text: ['第一条', '第二条'] })).status, 400);
  assert.equal((await post({ text: ' ' })).status, 400);
  assert.equal((await post({ text: '设备断连' }, 'https://example.com')).status, 403);
  assert.equal(calls, 0);
  assert.deepEqual(await post({ text: '设备断连' }), { status: 200, response: { analysis: output } });
  assert.equal(calls, 1);
});

test('model output survives refresh and original text still controls safety and review', async () => {
  const row: Feedback = {
    ...await analyzeFeedback('电池充电时异常过热。', '手动录入', { analyze: () => output }),
    analysisMethod: 'model',
  };
  assert.strictEqual(refreshUnreviewedFeedback([row])[0], row);
  assert.equal(row.reviewed, false);
  assert.equal(summarize([row]).ranked[0].priority, 'P0');
  assert.match(markdownReport([row]), /qwen3\.8-flash 1 条/);
});
