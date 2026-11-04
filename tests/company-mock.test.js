'use strict';
// 2단계 협업 흐름 MOCK 검증. 임시 회사 폴더에서 MOCK 직원으로 흐름 전체를 돌린다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../server/index');
const { MockRunner } = require('../server/runner');
const { Company } = require('../server/company');
const { Store } = require('../server/store');
const { makeRoot, waitFor } = require('./helpers');

// 직원에게 간 지시문을 기록하는 MOCK 러너
class RecordingRunner extends MockRunner {
  constructor(o) {
    super(o);
    this.calls = [];
  }
  start(opts) {
    this.calls.push({ role: path.basename(opts.cwd), prompt: opts.prompt, tools: opts.tools, model: opts.model, sessionId: opts.sessionId });
    return super.start(opts);
  }
}

async function boot(delayMs = 5) {
  const env = makeRoot();
  const runner = new RecordingRunner({ delayMs });
  const app = createServer({ root: env.root, mock: true, runner });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json();
    return { status: res.status, data };
  };
  const close = async () => {
    app.agents.stopAll();
    await new Promise((r) => app.server.close(r));
  };
  return { env, runner, app, base, call, close };
}

const taskOf = (app, id) => app.company.taskSummary(app.company.task(id));
const doneOrParked = (app, id, statuses = ['done']) => () => statuses.includes(app.company.task(id).status) && app.company.task(id);

test('2단계 협업 흐름 (MOCK)', async (t) => {
  const s = await boot();
  const { app, call, runner, env } = s;
  t.after(s.close);

  await t.test('프로젝트 경로 미설정: 업무·빠른 작업 거절, 사적 대화는 동작', async () => {
    const r1 = await call('POST', '/api/chat', { text: '[조사] 정리해줘' });
    assert.strictEqual(r1.status, 409);
    assert.strictEqual(r1.data.needsSetup, true);
    const r2 = await call('POST', '/api/chat', { text: '@기획 뭐해' });
    assert.strictEqual(r2.status, 409);
    const r3 = await call('POST', '/api/chat', { text: '@나갑돌 점심 뭐 먹었어?' });
    assert.strictEqual(r3.status, 200);
    assert.deepStrictEqual(r3.data.chat, ['analyst']);
    await waitFor(() => app.store.state.messages.find((m) => m.from === 'analyst' && m.kind === '잡담'), { label: '잡담 답' });
    const c = runner.calls.find((x) => x.prompt.includes('[사적 대화]'));
    assert.deepStrictEqual(c.tools, [], '사적 대화는 도구 없음');
    assert.strictEqual(c.model, 'haiku');
    assert.strictEqual(app.store.state.tasks.length, 0, '사적 대화로 업무가 생기면 안 됨');
  });

  await t.test('경로 설정과 하위 폴더 목록', async () => {
    const r = await call('PUT', '/api/settings', { projectRoot: env.workspace });
    assert.strictEqual(r.data.projectRootStatus.ok, true);
    const l = await call('GET', `/api/fs/list?path=${encodeURIComponent(env.workspace)}`);
    assert.deepStrictEqual(l.data.dirs, ['demo']);
    const p = await call('POST', '/api/projects', { name: '데모', refPath: env.ref });
    assert.strictEqual(p.data.id, 'P-0001');
    assert.strictEqual(app.store.state.activeProjectId, 'P-0001');
  });

  await t.test('조사 업무: 기획 → 보고, 승인 없음, report.md 저장', async () => {
    const r = await call('POST', '/api/chat', { text: '[조사] demo 구조 정리해줘' });
    assert.strictEqual(r.data.created, true);
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id), { label: '조사 업무 완료' });
    const ts = taskOf(app, id);
    assert.deepStrictEqual(ts.flow, ['plan:pm', 'work:analyst', 'report:pm']);
    assert.strictEqual(ts.approval, null);
    assert.strictEqual(ts.reportPath, `P-0001/${id}/report.md`);
    assert.ok(fs.existsSync(path.join(app.paths.shared, ts.reportPath)));
    const kinds = app.store.state.messages.filter((m) => m.taskId === id).map((m) => `${m.from}>${m.to}:${m.kind}`);
    assert.ok(kinds.includes('pm>analyst:요청') && kinds.includes('analyst>pm:보고') && kinds.includes('pm>ceo:보고'), kinds.join(', '));
    const p = runner.calls.find((c) => c.role === 'analyst' && c.prompt.includes(id));
    assert.ok(p.prompt.includes(env.ref), '참고 경로가 지시문에 들어감');
  });

  await t.test('단순 코드 수정: 승인 대기에서 멈추고 승인 후 개발 → 보고', async () => {
    const r = await call('POST', '/api/chat', { text: '[단순] divide 고쳐줘', newTask: true });
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id, ['waiting_approval']), { label: '승인 대기' });
    assert.ok(!runner.calls.some((c) => c.role === 'developer' && c.prompt.includes(id)), '승인 전 개발 실행 금지');
    assert.ok(app.store.state.messages.some((m) => m.taskId === id && m.kind === '승인' && m.from === 'pm'));
    const a = await call('POST', `/api/tasks/${id}/approve`);
    assert.strictEqual(a.status, 200);
    await waitFor(doneOrParked(app, id), { label: '단순 업무 완료' });
    assert.deepStrictEqual(taskOf(app, id).flow, ['plan:pm', 'approval', 'work:developer', 'report:pm']);
  });

  await t.test('위험한 코드 수정: 테스트 4번째 실패에서 자동 되돌림 멈춤 → 판단 요청', async () => {
    const r = await call('POST', '/api/chat', { text: '[위험][테스트실패] 여러 파일 수정', newTask: true });
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id, ['waiting_approval']));
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(doneOrParked(app, id, ['needs_decision']), { label: '판단 요청' });
    const ts = taskOf(app, id);
    assert.deepStrictEqual(ts.flow, ['plan:pm', 'work:analyst', 'approval', 'work:developer', 'test:tester', 'report:pm']);
    assert.strictEqual(ts.retries.test, 4);
    const devRuns = runner.calls.filter((c) => c.role === 'developer' && c.prompt.includes(id)).length;
    assert.strictEqual(devRuns, 4, '처음 1번 + 되돌림 3번');
    assert.ok(runner.calls.some((c) => c.role === 'developer' && c.prompt.includes(id) && c.prompt.includes('되돌림 사유: 테스트 실패')));
    assert.match(ts.decision.reason, /4번째 실패/);
    // 대표가 지시하면 횟수를 새로 세고 이어서 진행 → 다시 상한까지 가서 판단 요청
    await call('POST', '/api/chat', { text: '한 번 더 해봐' });
    await waitFor(() => app.company.task(id).status === 'needs_decision' && app.company.task(id).retries.test === 4 && app.company.task(id).instructions.length === 1);
  });

  await t.test('개발검토 요청: 개발 다음에 들어가고 반려하면 개발로 되돌아감', async () => {
    const r = await call('POST', '/api/chat', { text: '[단순][검토][반려1] 검토도 받아줘', newTask: true });
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id, ['waiting_approval']));
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(doneOrParked(app, id), { label: '검토 업무 완료' });
    const ts = taskOf(app, id);
    assert.deepStrictEqual(ts.flow, ['plan:pm', 'approval', 'work:developer', 'review:reviewer', 'report:pm']);
    assert.strictEqual(ts.retries.review, 1);
    const seq = runner.calls.filter((c) => c.prompt.includes(id) && ['developer', 'reviewer'].includes(c.role)).map((c) => c.role);
    assert.deepStrictEqual(seq, ['developer', 'reviewer', 'developer', 'reviewer']);
    const back = runner.calls.filter((c) => c.role === 'developer' && c.prompt.includes(id))[1];
    assert.match(back.prompt, /되돌림 사유: 개발검토 반려/);
  });

  await t.test('판정 줄이 없으면 판정을 다시 묻고, 승인으로 넘기지 않음', async () => {
    const r = await call('POST', '/api/chat', { text: '[단순][검토][판정누락] 판정 누락 시험', newTask: true });
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id, ['waiting_approval']));
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(doneOrParked(app, id), { label: '판정 재질문 후 완료' });
    assert.ok(runner.calls.some((c) => c.role === 'reviewer' && c.prompt.includes('판정이 답변에 없어')), '판정 재질문');
    assert.strictEqual(taskOf(app, id).retries.review, 1, '재질문 답(반려)으로 되돌림');
    const seq = runner.calls.filter((c) => c.prompt.includes(id) && c.role === 'developer').length;
    assert.strictEqual(seq, 2);
  });

  await t.test('조사 업무 + 검토 요청: 기획 바로 다음에 검토', async () => {
    const r = await call('POST', '/api/chat', { text: '[검토] 조사하고 검토도', newTask: true });
    await waitFor(doneOrParked(app, r.data.taskId));
    assert.deepStrictEqual(taskOf(app, r.data.taskId).flow, ['plan:pm', 'work:analyst', 'review:reviewer', 'report:pm']);
  });

  await t.test('업무 쪽지: 개발이 남긴 쪽지를 파싱해 테스트에게 전달', async () => {
    const r = await call('POST', '/api/chat', { text: '[위험][쪽지] 쪽지 시험', newTask: true });
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id, ['waiting_approval']));
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(doneOrParked(app, id));
    assert.ok(app.store.state.messages.some((m) => m.taskId === id && m.from === 'developer' && m.to === 'tester' && m.kind === '메모'));
    const testerPrompt = runner.calls.find((c) => c.role === 'tester' && c.prompt.includes(id));
    assert.match(testerPrompt.prompt, /받은 쪽지:[\s\S]*calc\.js 바꿨어/);
  });

  await t.test('쪽지를 남겼다고만 하고 블록이 없으면 대표에게 알림', async () => {
    const r = await call('POST', '/api/chat', { text: '[단순][쪽지주장] 블록 없는 쪽지', newTask: true });
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id, ['waiting_approval']));
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(doneOrParked(app, id));
    assert.ok(app.store.state.messages.some((m) => m.taskId === id && m.from === 'developer' && m.to === 'ceo' && /블록이 없어/.test(m.text)));
    const prompt = runner.calls.find((c) => c.role === 'developer' && c.prompt.includes(id)).prompt;
    assert.match(prompt, /\[쪽지\]\n받는사람:/, '지시문에 쪽지 양식 포함');
  });

  await t.test('진행 중 추가 지시는 새 업무를 만들지 않고 다음 단계에 반영', async () => {
    runner.delayMs = 60;
    const r = await call('POST', '/api/chat', { text: '[조사] 길게 조사', newTask: true });
    const id = r.data.taskId;
    await waitFor(() => (app.company.task(id).current || {}).role === 'pm');
    const r2 = await call('POST', '/api/chat', { text: '보안 쪽도 봐줘' });
    assert.strictEqual(r2.data.taskId, id);
    assert.strictEqual(r2.data.created, false);
    await waitFor(doneOrParked(app, id));
    const p = runner.calls.find((c) => c.role === 'analyst' && c.prompt.includes(id));
    assert.match(p.prompt, /추가 지시:\n- 보안 쪽도 봐줘/);
    runner.delayMs = 5;
  });

  await t.test('긴급: 하던 업무를 멈추고 긴급 처리 후 원래 업무 재개', async () => {
    runner.delayMs = 80;
    const a = (await call('POST', '/api/chat', { text: '[조사] 원래 업무', newTask: true })).data.taskId;
    await waitFor(() => (app.company.task(a).current || {}).role === 'analyst', { label: 'A 기획 단계' });
    const b = (await call('POST', '/api/chat', { text: '[조사] 긴급 업무', urgent: true })).data.taskId;
    await waitFor(() => app.company.task(a).status === 'paused', { label: 'A 일시 정지' });
    await waitFor(doneOrParked(app, b), { label: 'B 완료' });
    await waitFor(doneOrParked(app, a), { label: 'A 재개 후 완료' });
    const A = app.company.task(a);
    const B = app.company.task(b);
    assert.ok(B.finishedAt < A.finishedAt, '긴급 업무가 먼저 끝남');
    const aAnalyst = runner.calls.filter((c) => c.role === 'analyst' && c.prompt.includes(a)).length;
    assert.strictEqual(aAnalyst, 2, '중단된 기획 단계를 다시 실행');
    const again = runner.calls.filter((c) => c.role === 'analyst' && c.prompt.includes(a)).pop();
    assert.match(again.prompt, /긴급 업무 때문에 멈췄던 이 단계를 다시 하는 중\. 중복 접수가 아님/);
    assert.strictEqual(A.stages.some((x) => x.rerun), false, '다 끝나면 표시를 지움');
    runner.delayMs = 5;
  });

  await t.test('빠른 작업: 업무 미등록, 질문한 시점 프로젝트에 고정', async () => {
    runner.delayMs = 60;
    const before = app.store.state.tasks.length;
    const p2 = (await call('POST', '/api/projects', { name: '두번째' })).data;
    const r = await call('POST', '/api/chat', { text: '@기획 nginx 설정 봐줘' });
    assert.deepStrictEqual(r.data.quick, ['analyst']);
    await call('POST', `/api/projects/${p2.id}/select`);
    const reply = await waitFor(() => app.store.state.messages.find((m) => m.from === 'analyst' && m.kind === '빠른 작업'));
    assert.strictEqual(reply.projectId, 'P-0001');
    assert.strictEqual(app.store.state.tasks.length, before);
    const c = runner.calls.find((x) => x.prompt.includes('[빠른 작업]'));
    assert.match(c.prompt, /P-0001[\s\S]*quick/);
    assert.ok(fs.existsSync(path.join(app.paths.shared, 'P-0001', 'quick')));
    const scoped = await call('GET', '/api/messages?scope=P-0001&tags=' + encodeURIComponent('빠른 작업'));
    assert.strictEqual(scoped.data.length, 2);
    await call('POST', '/api/projects/P-0001/select');
    runner.delayMs = 5;
  });

  await t.test('첨부: 업로드 → 지시문에 파일 경로, 메신저에 파일 정보', async () => {
    const up = await fetch(`${s.base}/api/upload?name=${encodeURIComponent('도면.png')}`, { method: 'POST', body: Buffer.from('fakepng') }).then((x) => x.json());
    assert.match(up.rel, /^uploads\/\d{4}-\d{2}-\d{2}\/[0-9a-f]{8}-도면\.png$/);
    const r = await call('POST', '/api/chat', { text: '', attachments: [up], newTask: true });
    const id = r.data.taskId;
    await waitFor(doneOrParked(app, id));
    const m = app.store.state.messages.find((x) => x.taskId === id && x.from === 'ceo');
    assert.strictEqual(m.text, '첨부 파일 확인 부탁함');
    assert.strictEqual(m.attachments[0].name, '도면.png');
    const p = runner.calls.find((c) => c.role === 'pm' && c.prompt.includes(id));
    assert.ok(p.prompt.includes(path.join(app.paths.shared, up.rel)));
    const dl = await fetch(`${s.base}${up.url}`);
    assert.strictEqual(await dl.text(), 'fakepng');
    const tooMany = await call('POST', '/api/chat', { text: 'x', attachments: Array(11).fill(up) });
    assert.strictEqual(tooMany.status, 400);
  });

  await t.test('프로젝트 삭제: 산출물 유지, 진행 중 업무 취소, 기록 유지', async () => {
    const p = (await call('POST', '/api/projects', { name: '지울 것' })).data;
    await call('POST', `/api/projects/${p.id}/select`);
    const id = (await call('POST', '/api/chat', { text: '[단순] 지울 프로젝트 업무' })).data.taskId;
    await waitFor(doneOrParked(app, id, ['waiting_approval']));
    assert.strictEqual((await call('GET', `/api/projects/${p.id}/open-tasks`)).data.count, 1);
    const d = await call('DELETE', `/api/projects/${p.id}`);
    assert.strictEqual(d.data.cancelled, 1);
    const ts = taskOf(app, id);
    assert.strictEqual(ts.status, 'cancelled');
    assert.strictEqual(ts.projectDeleted, true);
    assert.ok(fs.existsSync(path.join(app.paths.shared, p.id, id)), '산출물 폴더 유지');
    assert.notStrictEqual(app.store.state.activeProjectId, p.id);
  });

  await t.test('기억 초기화: 개별·전체', async () => {
    assert.ok(app.store.staff('analyst').sessionId);
    assert.strictEqual((await call('POST', '/api/agents/analyst/reset-memory')).status, 200);
    assert.strictEqual(app.store.staff('analyst').sessionId, undefined);
    const all = await call('POST', '/api/memory/reset-all');
    assert.deepStrictEqual(all.data.skipped, []);
  });

  await t.test('데이터 초기화: 고른 항목만 지움', async () => {
    const r = await call('POST', '/api/reset', { tasks: true, memory: true, outputs: true, usage: false });
    assert.deepStrictEqual(r.data.cleared, ['업무 기록', '직원 기억', '업무 산출물']);
    assert.strictEqual(app.store.state.tasks.length, 0);
    assert.strictEqual(app.store.state.messages.length, 0);
    assert.deepStrictEqual(fs.readdirSync(app.paths.shared), []);
    assert.ok(Object.keys(app.store.state.usage).length > 0, '사용량은 남음');
    assert.ok(app.store.state.projects.length > 0, '프로젝트는 남음');
    assert.match(app.paths.shared, /data[\\/]mock[\\/]shared$/, 'MOCK 산출물은 따로');
  });
});

test('재시작 시 진행 중이던 업무는 중단됨으로 표시', () => {
  const { root } = makeRoot();
  const store = new Store(path.join(root, 'data', 'mock'));
  store.state.tasks.push(
    { id: 'T-0001', status: 'running', stages: [{ kind: 'plan', role: 'pm' }, { kind: 'work', role: 'analyst' }], stageIndex: 1, current: { role: 'analyst', kind: 'work' } },
    { id: 'T-0002', status: 'waiting_approval', stages: [], stageIndex: 0 },
  );
  store.state.queue = ['T-0001'];
  store.save();
  const c = new Company({ config: {}, store: new Store(path.join(root, 'data', 'mock')), agents: {}, paths: {}, mode: 'mock' });
  assert.strictEqual(c.task('T-0001').status, 'interrupted');
  assert.match(c.task('T-0001').stages[1].rerun, /서버가 다시 시작되어/, '하던 단계를 다시 한다고 표시');
  assert.strictEqual(c.task('T-0001').current, null);
  assert.strictEqual(c.task('T-0002').status, 'waiting_approval');
  assert.deepStrictEqual(c.state.queue, []);
});
