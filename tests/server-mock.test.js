'use strict';
// MOCK 모드 서버를 띄워 5명에게 자기소개를 시킨다. 기록은 data/mock/에만 남아야 한다.
// 실제 회사 폴더의 설정(config.local.json)·기록에 영향받지 않도록 임시 회사 폴더에서 돌린다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../server/index');
const { ROLE_IDS } = require('../server/config');
const { makeRoot } = require('./helpers');

test('MOCK 5명 자기소개 + SSE 이벤트 + data/mock 기록', async (t) => {
  const { root } = makeRoot();
  const app = createServer({ root, mock: true });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const events = [];
  const ctrl = new AbortController();
  // 중간에 실패해도 서버를 닫아서 테스트가 멈추지 않게 한다
  t.after(async () => {
    ctrl.abort();
    app.agents.stopAll();
    app.server.closeAllConnections?.();
    await new Promise((r) => app.server.close(r));
  });
  const sse = fetch(`${base}/api/events`, { signal: ctrl.signal }).then(async (res) => {
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      for (const m of dec.decode(chunk).split('\n\n')) if (m.startsWith('data: ')) events.push(JSON.parse(m.slice(6)));
    }
  }).catch(() => {});

  const ver = await fetch(`${base}/api/version`).then((r) => r.json());
  assert.ok(ver.app && ver.version);

  // 디자인 자리는 기본 공석이라 재직 중인 5명만 답하고, 공석 자리는 거절
  const working = ROLE_IDS.filter((id) => id !== 'designer');
  const results = await Promise.all(working.map((id) =>
    fetch(`${base}/api/agents/${id}/ask`, { method: 'POST', body: JSON.stringify({ text: '자기소개 해줘' }) }).then((r) => r.json())));
  const vacant = await fetch(`${base}/api/agents/designer/ask`, { method: 'POST', body: JSON.stringify({ text: '자기소개 해줘' }) });
  assert.strictEqual(vacant.status, 409);
  for (const r of results) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.mock, true);
    assert.ok(r.sessionId.startsWith('mock-'));
  }

  // 작업 중 중복 지시는 거절
  const p = fetch(`${base}/api/agents/pm/ask`, { method: 'POST', body: JSON.stringify({ text: 'a' }) });
  await new Promise((r) => setTimeout(r, 50));
  const dup = await fetch(`${base}/api/agents/pm/ask`, { method: 'POST', body: JSON.stringify({ text: 'b' }) });
  assert.strictEqual(dup.status, 409);
  await p;

  // 중단
  const p2 = fetch(`${base}/api/agents/tester/ask`, { method: 'POST', body: JSON.stringify({ text: 'a' }) }).then((r) => r.json());
  await new Promise((r) => setTimeout(r, 50));
  await fetch(`${base}/api/agents/tester/stop`, { method: 'POST' });
  assert.strictEqual((await p2).stopped, 'stop');

  const state = await fetch(`${base}/api/state`).then((r) => r.json());
  assert.strictEqual(state.mode, 'mock');
  assert.ok(state.staff.filter((s) => s.employment === 'employed').every((s) => s.sessionId));
  assert.strictEqual(state.staff.find((s) => s.id === 'designer').employment, 'vacant');

  await new Promise((r) => setTimeout(r, 100));
  assert.ok(events.some((e) => e.type === 'run_done' && e.mock));
  assert.ok(events.some((e) => e.type === 'status' && e.status === 'thinking'));

  ctrl.abort();
  await sse;

  assert.ok(fs.existsSync(path.join(root, 'data', 'mock', 'state.json')));
  assert.strictEqual(fs.existsSync(path.join(root, 'data', 'live', 'state.json')), false, 'live 기록이 생기면 안 됨');
});

test('끊긴 화면 연결에 써도 서버가 멈추지 않고 그 연결은 목록에서 빠짐', async (t) => {
  const http = require('node:http');
  const { root } = makeRoot();
  const app = createServer({ root, mock: true });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  t.after(async () => {
    app.server.closeAllConnections?.();
    await new Promise((r) => app.server.close(r));
  });
  // 1) 브라우저가 갑자기 꺼진 경우: 소켓을 바로 끊는다
  await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: '/api/events' }, (res) => {
      res.once('data', () => {
        res.socket.destroy();
        resolve();
      });
    });
  });
  // 2) 쓰기에서 예외가 나는 연결
  const broken = { destroyed: false, writableEnded: false, write() { throw new Error('EPIPE'); }, end() {} };
  app.clients.add(broken);
  await new Promise((r) => setTimeout(r, 100));
  const put = await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'PUT', body: JSON.stringify({ funLLM: false }) });
  assert.strictEqual(put.status, 200, '설정 저장(전체 알림 발생)이 정상');
  assert.strictEqual(app.clients.has(broken), false, '예외 난 연결은 빠짐');
  assert.strictEqual(app.clients.size, 0, '끊긴 연결도 빠짐');
  const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json());
  assert.strictEqual(health.ok, true);
});
