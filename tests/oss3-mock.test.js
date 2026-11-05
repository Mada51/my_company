'use strict';
// 오픈소스 비교 3순위 (docs/oss-comparison.md): I 업무 다시보기, J 음성 입력 설정, K 디자인 시안 미리보기, 이름 변경
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../server/index');
const { MockRunner } = require('../server/runner');
const { makeRoot, waitFor } = require('./helpers');

async function boot() {
  const env = makeRoot();
  const runner = new MockRunner({ delayMs: 3 });
  const app = createServer({ root: env.root, mock: true, runner });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  await call('PUT', '/api/settings', { projectRoot: env.workspace });
  const proj = (await call('POST', '/api/projects', { name: '데모', refPath: env.ref })).data;
  return { env, app, call, base, proj, close: async () => { app.agents.stopAll(); await new Promise((r) => app.server.close(r)); } };
}

const status = (app, id, st) => () => app.company.task(id).status === st;

test('I 업무 다시보기 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const { app, call } = s;

  const a = (await call('POST', '/api/chat', { text: '[조사] 첫 업무', newTask: true })).data.taskId;
  await waitFor(status(app, a, 'done'));
  // 다른 업무 중간에 빠른 작업 하나 (다시보기에 섞이면 안 됨)
  await call('POST', '/api/chat', { text: '@기획 한 줄 요약' });
  await waitFor(() => app.store.state.messages.some((m) => m.from === 'analyst' && m.kind === '빠른 작업'));
  const b = (await call('POST', '/api/chat', { text: '[조사] 둘째 업무', newTask: true })).data.taskId;
  await waitFor(status(app, b, 'done'));

  await t.test('업무 일지에 이 업무의 상태·쪽지·활동만 시간순으로', async () => {
    const r = await call('GET', `/api/tasks/${a}/replay`);
    assert.strictEqual(r.status, 200);
    const { task, events, precise } = r.data;
    assert.strictEqual(task.id, a);
    assert.strictEqual(precise, true, '새 기록은 업무 ID로 정확히 고름');
    const types = new Set(events.map((e) => e.type));
    for (const ty of ['task_status', 'message', 'activity', 'run_done']) assert.ok(types.has(ty), `${ty} 포함`);
    assert.ok(events.every((e) => e.type !== 'message' || e.text !== undefined));
    const times = events.map((e) => e.at);
    assert.deepStrictEqual(times, [...times].sort(), '시간순');
    // 계획 → 보고 → 완료 순서가 상태 기록에 남음
    const st = events.filter((e) => e.type === 'task_status').map((e) => (e.stage ? `${e.status}:${e.stage.kind}` : e.status));
    assert.ok(st.includes('running:plan'));
    assert.strictEqual(st[st.length - 1], 'done');
    // 다른 업무의 쪽지·빠른 작업은 섞이지 않음
    const other = (await call('GET', `/api/tasks/${b}/replay`)).data.events;
    const msgIds = (list) => list.filter((e) => e.type === 'message').map((e) => `${e.at}${e.text}`);
    assert.ok(!msgIds(events).some((x) => msgIds(other).includes(x)));
    assert.ok(!events.some((e) => e.type === 'message' && e.kind === '빠른 작업'));
    assert.strictEqual((await call('GET', '/api/tasks/T-9999/replay')).status, 404);
  });

  await t.test('업무 ID가 없는 예전 기록은 업무 시간 안의 활동을 씀', async () => {
    const tk = app.company.task(a);
    const at = new Date(Date.parse(tk.startedAt) + 1).toISOString();
    // 예전 형식 활동 한 줄(업무 ID 없음)을 넣고, 이 업무의 업무 ID 붙은 활동 기록을 지운 것처럼 확인
    const file = app.store.eventsFile;
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const untagged = lines.map((e) => (e.taskId === a && ['activity', 'run_done'].includes(e.type) ? (({ taskId, ...rest }) => rest)(e) : e));
    untagged.push({ at, type: 'activity', role: 'pm', kind: 'thinking', text: '예전 기록' });
    untagged.sort((x, y) => x.at.localeCompare(y.at));
    fs.writeFileSync(file, untagged.map((e) => JSON.stringify(e)).join('\n') + '\n');
    const r = (await call('GET', `/api/tasks/${a}/replay`)).data;
    assert.strictEqual(r.precise, false);
    assert.ok(r.events.some((e) => e.text === '예전 기록'));
  });
});

test('J·K 음성 입력 설정, 디자인 시안 미리보기, 이름 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const { app, call, base, proj } = s;

  await t.test('J: 음성 입력 버튼 설정을 저장', async () => {
    const r = await call('PUT', '/api/settings', { ui: { voiceInput: false } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await call('GET', '/api/state')).data.ui.voiceInput, false);
  });

  await t.test('K: 시안 파일이 있으면 업무 창에 알려주고, 격리해서 연다', async () => {
    const id = (await call('POST', '/api/chat', { text: '[조사] 시안', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'done'));
    assert.strictEqual((await call('GET', `/api/tasks/${id}`)).data.design, null);
    const rel = `${proj.id}/${id}/design.html`;
    fs.writeFileSync(path.join(app.paths.shared, rel), '<html><body><script>fetch("/api/settings")</script><h1>시안</h1></body></html>');
    assert.strictEqual((await call('GET', `/api/tasks/${id}`)).data.design, rel);
    const res = await fetch(`${base}/api/file?path=${encodeURIComponent(rel)}`);
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /^sandbox;/, '다른 출처·스크립트 없이');
    assert.match(csp, /default-src 'none'/, '외부 요청 막음');
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
    // 보고서(Markdown)는 그대로
    const md = await fetch(`${base}/api/file?path=${encodeURIComponent(`${proj.id}/${id}/report.md`)}`);
    assert.strictEqual(md.headers.get('content-security-policy'), null);
  });

  await t.test('K: 디자인 지시문에 시안 HTML 안내', () => {
    const tk = app.company.task(app.store.state.tasks[0].id);
    const p = app.company._prompt(tk, { kind: 'work', role: 'designer' }, proj, '시안');
    assert.match(p, /design\.html/);
    assert.match(p, /스크립트·외부 링크/);
  });

  await t.test('이름: 포켓 컴퍼니', async () => {
    const info = (await call('GET', '/api/info')).data;
    assert.match(info.product, /포켓 컴퍼니/);
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
    assert.strictEqual(cfg.companyName, '포켓 컴퍼니');
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'web', 'index.html'), 'utf8'), /<title>포켓 컴퍼니<\/title>/);
  });
});
