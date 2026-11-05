'use strict';
// 회사 업무 흐름: 프로젝트, 업무, 채팅 지시 처리, 단계 진행, 승인, 되돌림, 빠른 작업, 사적 대화, 첨부, 초기화.
//
// 업무 진행 방식
//  1) 총괄(plan)이 업무 유형·제목·담당별 지시를 JSON으로 정한다.
//  2) 서버가 유형에 맞는 단계 목록을 만들고 순서대로 실행한다.
//       research: 기획 → (검토) → (디자인) → 보고
//       simple  : (디자인) → 승인 → 개발 → (검토) → (테스트) → 보고
//       risky   : 기획 → (디자인) → 승인 → 개발 → (검토) → 테스트 → 보고
//  3) 테스트 실패·검토 반려는 앞 담당으로 되돌리고, 상한을 넘으면 대표 판단을 요청한다.
//  4) 공석·휴가인 자리의 단계는 대체 방법으로 건너뛰고 보고서에 적는다(ABSENT_GUIDE). 개발이 없으면 대표 판단 요청.
//  5) 사용 한도에 걸리면 업무를 '한도 대기'로 두고, 풀리는 시각(+여유 1분)에 그 단계부터 자동으로 이어 한다.
//     기다리는 동안 새 단계는 시작하지 않는다(state.limit).
//  6) 하루 사용 상한(설정 dailyLimit)을 넘었으면 새 단계를 시작하지 않고 대표 판단을 요청한다.
//  업무는 한 번에 하나씩. 승인·판단·휴가 대기 중인 업무는 다음 업무를 막지 않는다.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { ROLE_IDS } = require('./config');
const { parseNotes, parseVerdict, parsePlan } = require('./notes');
const { today } = require('./store');
const changes = require('./changes');

// 공석·휴가인 자리의 단계를 건너뛸 때 대신하는 방법 (참고 저장소 v0.6.0 규칙). 개발은 대신할 수 없다
const ABSENT_GUIDE = {
  analyst: '총괄이 정리한 요구사항으로 다음 단계를 진행함',
  designer: '화면 문구는 기획 또는 개발이 정함',
  reviewer: '개발의 자체 분석·위험 점검으로 대신함',
  tester: '개발의 자체 확인으로 대신함. 보고서에 "테스트 생략"을 적을 것',
};

const OPEN = new Set(['queued', 'running', 'paused', 'waiting_approval', 'needs_decision', 'interrupted', 'vacation_wait', 'limit_wait']);
const MAX_ATTACH = 10;
const FILE_LIST_MAX = 500; // 결과물 보관함에 보여줄 파일 수
const OUTPUT_KEEP = 4000;
const DESIGN_FILE = 'design.html'; // 디자인 시안 미리보기 파일 (업무 폴더 안)
const REPLAY_MAX = 4000; // 다시보기로 돌려줄 이벤트 수
const REPLAY_TYPES = new Set(['activity', 'guard_block', 'run_done']);
const PREV_KEEP = 1500;
// 프로젝트 메모: 대표가 적는 소개 + 총괄이 업무를 마칠 때 덧붙이는 "알아둘 것". 모든 지시문에 들어가므로 길이를 제한한다
const INTRO_MAX = 1000;
const MEMO_MAX = 3000;
const MEMO_ADD_MAX = 3; // 업무 하나에서 덧붙일 줄 수
const MEMO_LINE_RE = /^[ \t]*[-*]?[ \t]*알아둘 것[ \t]*[:：][ \t]*(.+)$/gm;

// 오래된 줄부터 지워 상한 안으로 맞춘다
function trimMemo(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((x) => x.trimEnd()).filter((x) => x.trim());
  while (lines.join('\n').length > MEMO_MAX && lines.length > 1) lines.shift();
  return lines.join('\n').slice(-MEMO_MAX);
}

function httpError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function short(text, n = 240) {
  const s = String(text || '').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// 서버 PC 시각 기준 "15:30" (오늘이 아니면 "11/6 15:30")
function clock(iso) {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

class Company extends EventEmitter {
  constructor({ config, store, agents, paths, mode }) {
    super();
    this.config = config;
    this.store = store;
    this.agents = agents;
    this.paths = paths;
    this.mode = mode;
    this.running = null; // { taskId, role }
    this.limitMarginMs = 60 * 1000; // 한도가 풀린 뒤 이만큼 더 기다렸다가 이어 한다

    // 재시작 전에 진행 중·대기 중이던 업무는 '중단됨'으로 표시하고 자동으로 재개하지 않는다.
    let changed = false;
    for (const t of this.state.tasks) {
      if (['running', 'queued', 'paused'].includes(t.status)) {
        // 하던 단계는 처음부터 다시 한다. 직원이 중복 접수로 오해하지 않게 지시문에 알린다
        if (t.current && t.stages[t.stageIndex]) t.stages[t.stageIndex].rerun = '서버가 다시 시작되어 중단됐던 이 단계를 다시 하는 중';
        t.current = null;
        t.status = 'interrupted';
        t.decision = { reason: '서버가 다시 시작되어 중단됨. 지시를 보내면 이어서 진행함.', at: new Date().toISOString() };
        changed = true;
      }
    }
    if (this.state.queue.length) {
      this.state.queue = [];
      changed = true;
    }
    // 끝난 업무에 딸린 쪽지는 다른 업무 지시문에 섞이지 않게 버린다
    for (const t of this.state.tasks) if (['done', 'cancelled'].includes(t.status) && this._dropInbox(t)) changed = true;
    if (changed) this.store.save();
    // 한도 대기 중에 서버를 껐다 켜도 풀리는 시각에 이어 한다
    setImmediate(() => this._scheduleLimit());
  }

  get state() {
    return this.store.state;
  }

  setConfig(config) {
    this.config = config;
  }

  ceo() {
    return `${this.config.ceoName}님`;
  }

  // ------------------------------------------------------------ 기본 설정: 프로젝트 경로

  projectRootStatus() {
    const p = this.config.projectRoot;
    if (!p) return { ok: false, path: null, reason: '프로젝트 경로가 설정되지 않음. 설정에서 지정할 것.' };
    if (!isDir(p)) return { ok: false, path: p, reason: `프로젝트 경로가 없음: ${p}` };
    return { ok: true, path: p };
  }

  requireProjectRoot() {
    const s = this.projectRootStatus();
    if (!s.ok) throw httpError(409, s.reason, { needsSetup: true });
  }

  // ------------------------------------------------------------ 이벤트·쪽지

  _emit(type, data) {
    this.emit('event', { type, at: new Date().toISOString(), ...data });
  }

  // 쪽지에는 보낸·받은 직원의 재직 기록 ID를 남긴다. 해고된 뒤에도 예전 이름과 "퇴사"로 표시하기 위해서다
  msg(from, to, kind, text, extra = {}) {
    const line = this.store.addMessage({
      from, to, kind, text: String(text || ''), projectId: null, taskId: null,
      fromSid: this.staffSid(from), toSid: this.staffSid(to), ...extra,
    });
    this.emit('event', line);
    return line;
  }

  _emitTask(t) {
    // 다시보기용: 업무 상태가 바뀔 때만 업무 일지에 남긴다
    const key = `${t.status}:${t.current ? t.current.kind : ''}`;
    if ((this._taskMark ||= new Map()).get(t.id) !== key) {
      this._taskMark.set(t.id, key);
      this.store.appendEvent({ type: 'task_status', taskId: t.id, status: t.status, stage: t.current ? { kind: t.current.kind, role: t.current.role } : null });
    }
    this.store.save();
    this._emit('task', { task: this.taskSummary(t) });
  }

  // ------------------------------------------------------------ 프로젝트

  project(id) {
    return this.state.projects.find((p) => p.id === id) || null;
  }

  _checkRefPath(refPath) {
    if (!refPath) return '';
    const abs = path.resolve(refPath);
    if (!isDir(abs)) throw httpError(400, `참고 경로가 없음: ${refPath}`);
    return abs;
  }

  createProject({ name, refPath, intro, memo } = {}) {
    const id = this.store.nextId('project', 'P');
    const p = {
      id,
      name: String(name || '').trim() || (this.state.projects.length ? `프로젝트 ${id}` : '기본 프로젝트'),
      refPath: this._checkRefPath(refPath),
      intro: String(intro || '').trim().slice(0, INTRO_MAX),
      memo: trimMemo(memo),
      deleted: false,
      createdAt: new Date().toISOString(),
    };
    this.state.projects.push(p);
    if (!this.activeProject()) this.state.activeProjectId = id;
    this.store.save();
    this._emit('projects', { projects: this.state.projects, activeProjectId: this.state.activeProjectId });
    return p;
  }

  updateProject(id, { name, refPath, intro, memo } = {}) {
    const p = this.project(id);
    if (!p || p.deleted) throw httpError(404, `없는 프로젝트: ${id}`);
    if (name !== undefined) p.name = String(name).trim() || p.name;
    if (refPath !== undefined) p.refPath = this._checkRefPath(refPath);
    if (intro !== undefined) p.intro = String(intro || '').trim().slice(0, INTRO_MAX);
    if (memo !== undefined) p.memo = trimMemo(memo);
    this.store.save();
    this._emit('projects', { projects: this.state.projects, activeProjectId: this.state.activeProjectId });
    return p;
  }

  // 삭제: 목록에서 빠지고 산출물·참고 경로는 그대로, 업무 기록은 남고 진행 중 업무는 취소
  deleteProject(id) {
    const p = this.project(id);
    if (!p || p.deleted) throw httpError(404, `없는 프로젝트: ${id}`);
    let cancelled = 0;
    for (const t of this.state.tasks) {
      if (t.projectId === id && OPEN.has(t.status)) {
        this._cancelTask(t, '프로젝트 삭제로 취소됨');
        cancelled++;
      }
    }
    p.deleted = true;
    p.deletedAt = new Date().toISOString();
    if (this.state.activeProjectId === id) {
      const next = this.state.projects.find((x) => !x.deleted);
      this.state.activeProjectId = next ? next.id : null;
    }
    this.store.save();
    this._emit('projects', { projects: this.state.projects, activeProjectId: this.state.activeProjectId });
    return { cancelled };
  }

  // 결과물 보관함: shared/P-xxxx 아래 파일 목록 (최근 수정순). group = 업무 ID 또는 quick, 프로젝트 폴더 바로 아래면 ''
  projectFiles(id) {
    const p = this.project(id);
    if (!p) throw httpError(404, `없는 프로젝트: ${id}`);
    const files = [];
    const walk = (dir, depth) => {
      let ents;
      try {
        ents = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of ents) {
        if (e.name.startsWith('.')) continue;
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (depth < 4) walk(abs, depth + 1);
        } else if (e.isFile()) {
          const st = fs.statSync(abs);
          const rel = path.relative(this.paths.shared, abs).split(path.sep).join('/');
          const parts = rel.split('/');
          files.push({ rel, name: e.name, group: parts.length > 2 ? parts[1] : '', size: st.size, mtime: st.mtime.toISOString() });
        }
      }
    };
    walk(this.projectDir(id), 0);
    files.sort((a, b) => b.mtime.localeCompare(a.mtime));
    const titles = {};
    for (const t of this.state.tasks) if (t.projectId === id) titles[t.id] = t.title;
    return { project: { id: p.id, name: p.name }, total: files.length, files: files.slice(0, FILE_LIST_MAX), titles };
  }

  // 삭제 확인 창에 보여줄 진행 중 업무 건수
  openTaskCount(projectId) {
    return this.state.tasks.filter((t) => t.projectId === projectId && OPEN.has(t.status)).length;
  }

  selectProject(id) {
    const p = this.project(id);
    if (!p || p.deleted) throw httpError(404, `없는 프로젝트: ${id}`);
    this.state.activeProjectId = id;
    this.store.save();
    this._emit('projects', { projects: this.state.projects, activeProjectId: id });
    return p;
  }

  activeProject() {
    const p = this.project(this.state.activeProjectId);
    return p && !p.deleted ? p : null;
  }

  // 지정 프로젝트 → 선택된 프로젝트 → 남은 첫 프로젝트 → 기본 프로젝트 자동 생성
  ensureProject(projectId) {
    if (projectId) {
      const p = this.project(projectId);
      if (!p || p.deleted) throw httpError(404, `없는 프로젝트: ${projectId}`);
      return p;
    }
    const active = this.activeProject();
    if (active) return active;
    const first = this.state.projects.find((p) => !p.deleted);
    if (first) {
      this.state.activeProjectId = first.id;
      this.store.save();
      return first;
    }
    return this.createProject({ name: '기본 프로젝트' });
  }

  // 지시문에 넣는 프로젝트 소개·메모
  _projectLines(proj) {
    const L = [];
    if (proj.intro) L.push(`프로젝트 소개 (${this.ceo()} 작성): ${proj.intro}`);
    if (proj.memo) L.push('프로젝트 메모 (지난 업무에서 알게 된 것. 다시 조사하지 말고 참고해. 지금 파일과 다르면 지금 파일이 맞음):', proj.memo);
    return L;
  }

  // 총괄 보고의 "알아둘 것: ..." 줄을 프로젝트 메모에 덧붙이고, 보고 본문에서는 뺀다
  _takeMemo(t, body) {
    const found = [...body.matchAll(MEMO_LINE_RE)].map((m) => m[1].trim()).filter(Boolean);
    if (!found.length) return body;
    const proj = this.project(t.projectId);
    const rest = body.replace(MEMO_LINE_RE, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!proj || proj.deleted) return rest;
    const have = new Set(String(proj.memo || '').split('\n').map((x) => x.replace(/^- /, '').replace(/ \(T-\d+\)$/, '').trim()));
    const add = found.filter((x) => !have.has(x)).slice(0, MEMO_ADD_MAX).map((x) => `- ${short(x, 200)} (${t.id})`);
    if (add.length) {
      proj.memo = trimMemo([proj.memo, ...add].filter(Boolean).join('\n'));
      this.store.save();
      this._emit('projects', { projects: this.state.projects, activeProjectId: this.state.activeProjectId });
      this.msg('pm', 'ceo', '메모', `${t.id} 프로젝트 메모에 추가함:\n${add.join('\n')}`, { projectId: t.projectId, taskId: t.id });
    }
    return rest;
  }

  projectDir(projectId) {
    return path.join(this.paths.shared, projectId);
  }

  taskDir(t) {
    return path.join(this.paths.shared, t.projectId, t.id);
  }

  // ------------------------------------------------------------ 첨부

  uploadsDir(day = today()) {
    return path.join(this.paths.shared, 'uploads', day);
  }

  // 채팅에 붙은 첨부(업로드 결과의 rel 경로)를 실제 파일로 확인한다
  resolveAttachments(list = []) {
    if (!Array.isArray(list)) throw httpError(400, 'attachments 형식 오류');
    if (list.length > MAX_ATTACH) throw httpError(400, `첨부는 한 번에 ${MAX_ATTACH}개까지`);
    const base = path.join(this.paths.shared, 'uploads');
    return list.map((a) => {
      const rel = typeof a === 'string' ? a : a && a.rel;
      const abs = path.resolve(this.paths.shared, String(rel || ''));
      if (!abs.startsWith(base + path.sep) || !fs.existsSync(abs)) throw httpError(400, `첨부 파일을 찾을 수 없음: ${rel}`);
      return { name: (a && a.name) || path.basename(abs).replace(/^[0-9a-f]{8}-/, ''), rel, abs, size: fs.statSync(abs).size };
    });
  }

  _attachLines(atts) {
    if (!atts || !atts.length) return [];
    return ['첨부 파일 (Read 도구로 직접 열어서 확인할 것):', ...atts.map((a) => `- ${a.name} (${a.size} bytes): ${a.abs}`)];
  }

  _attachMeta(atts) {
    return (atts || []).map(({ name, rel, size }) => ({ name, rel, size }));
  }

  // ------------------------------------------------------------ 채팅 입력

  // 맨 앞의 @멘션들을 해석한다. @역할 = 업무 지시, @이름 = 사적 대화
  parseMentions(text) {
    const byTitle = {};
    const byName = {};
    for (const id of ROLE_IDS) {
      const r = this.config.roles[id];
      byTitle[r.title] = id;
      byTitle[id] = id;
      if (this.agents.employment(id) !== 'vacant') byName[r.name] = id;
    }
    const targets = [];
    let rest = text;
    for (;;) {
      const m = rest.match(/^\s*@(\S+)/);
      if (!m) break;
      const tok = m[1];
      if (byTitle[tok]) targets.push({ type: 'role', id: byTitle[tok] });
      else if (byName[tok]) targets.push({ type: 'name', id: byName[tok] });
      else break;
      rest = rest.slice(m[0].length);
    }
    return { targets, body: rest.trim() };
  }

  // 반환: { taskId?, created?, quick: [역할], chat: [역할] }
  async chat({ text, urgent = false, newTask = false, attachments = [], projectId } = {}) {
    const atts = this.resolveAttachments(attachments);
    let raw = String(text || '').trim();
    if (!raw && !atts.length) throw httpError(400, '내용이 없음');
    const { targets, body: parsedBody } = this.parseMentions(raw);
    const body = parsedBody || (atts.length ? '첨부 파일 확인 부탁함' : '');
    if (!body) throw httpError(400, '내용이 없음');

    const names = [...new Set(targets.filter((t) => t.type === 'name').map((t) => t.id))];
    let roles = [...new Set(targets.filter((t) => t.type === 'role').map((t) => t.id))];
    if (!targets.length) roles = ['pm'];
    for (const id of [...names, ...roles]) this._requireAvailable(id);
    if (roles.length) this.requireProjectRoot();

    const out = { quick: [], chat: [] };
    for (const id of names) {
      out.chat.push(id);
      this.casual(id, body, atts).catch((e) => this._emit('error', { where: 'casual', role: id, error: e.message }));
    }
    const proj = roles.length ? this.ensureProject(projectId) : null;
    for (const id of roles.filter((r) => r !== 'pm')) {
      out.quick.push(id);
      this.quick(id, body, atts, proj.id).catch((e) => this._emit('error', { where: 'quick', role: id, error: e.message }));
    }
    if (roles.includes('pm')) Object.assign(out, this.instruct(body, { urgent, newTask, atts, projectId: proj.id }));
    return out;
  }

  // 재직 기록 ID. 재직 중인 직원만 있고, 처음 쓸 때 만든다 (이름을 바꿔도 같은 기록)
  staffSid(id) {
    if (!ROLE_IDS.includes(id) || this.agents.employment(id) === 'vacant') return null;
    const rec = (this.state.staffRecords ||= { current: {}, list: {} });
    if (!rec.current[id]) {
      const sid = this.store.nextId('staff', 'E');
      rec.current[id] = sid;
      rec.list[sid] = { role: id, hiredAt: new Date().toISOString() };
    }
    return rec.current[id];
  }

  // 해고: 기록에 해고 시점의 이름·색·캐릭터를 남기고 자리를 비운다
  retireStaff(id) {
    const rec = this.state.staffRecords;
    const sid = rec && rec.current[id];
    if (!sid) return null;
    const r = this.config.roles[id];
    Object.assign(rec.list[sid], { name: r.name, color: r.color, character: r.character ?? 0, gender: r.gender || null, firedAt: new Date().toISOString() });
    delete rec.current[id];
    this.store.save();
    return sid;
  }

  formerStaff() {
    const list = (this.state.staffRecords || {}).list || {};
    return Object.fromEntries(Object.entries(list).filter(([, v]) => v.firedAt));
  }

  // 공석·휴가인 직원에게는 빠른 작업·사적 대화를 보내지 않는다
  _requireAvailable(id) {
    const emp = this.agents.employment(id);
    const r = this.config.roles[id];
    if (emp === 'vacant') throw httpError(409, `${r.title} 자리가 비어 있음. 설정 > 직원 설정에서 채용할 것`);
    if (emp === 'vacation') throw httpError(409, `${r.title} ${r.name}은(는) 휴가 중. 복귀한 뒤에 말을 걸 것`);
  }

  // 채용·해고·휴가 뒤: 화면에 알리고, 휴가 대기 중이던 담당이 해고됐으면 대표 판단으로 넘긴다
  staffChanged(id) {
    for (const t of this.state.tasks) {
      if (t.status === 'vacation_wait' && t.waitingFor === id && this.agents.employment(id) === 'vacant') {
        t.waitingFor = null;
        this._needsDecision(t, `${this.config.roles[id].title} 자리가 비어 있음. 채용한 뒤 지시하면 이어서 진행함`);
      }
    }
    this.store.save();
    this._emit('staff', { role: id, staff: this.agents.snapshot() });
  }

  // 휴가에서 돌아오면 그 직원을 기다리던 업무를 이어서 진행
  resumeAfterVacation(id) {
    let n = 0;
    for (const t of this.state.tasks) {
      if (t.status !== 'vacation_wait' || t.waitingFor !== id) continue;
      t.status = 'queued';
      t.waitingFor = null;
      t.decision = null;
      this.state.queue.push(t.id);
      this.msg('pm', 'ceo', '메모', `${t.id} "${t.title}" 다시 진행: ${this.config.roles[id].title} ${this.config.roles[id].name} 복귀`, { projectId: t.projectId, taskId: t.id });
      this._emitTask(t);
      n++;
    }
    if (n) this.pump();
    return n;
  }

  // ------------------------------------------------------------ 사적 대화

  async casual(id, text, atts = []) {
    this.msg('ceo', id, '잡담', text, { attachments: this._attachMeta(atts) });
    const prompt = [
      `[사적 대화] ${this.ceo()}이 업무 말고 그냥 말을 걸었어.`,
      '편하게 1~3문장 구어체로 짧게 답해. 쪽지 양식은 쓰지 마. 업무 기억은 꺼내지 마.',
      ...this._attachLines(atts),
      '',
      `${this.ceo()}: ${text}`,
    ].join('\n');
    const res = await this.agents.ask(id, prompt, {
      chat: true,
      wait: true,
      tools: atts.length ? ['Read'] : undefined,
      extraDirs: atts.length ? [path.join(this.paths.shared, 'uploads')] : undefined,
      mockReply: () => `(MOCK) ㅋㅋ ${short(text, 20)} 얘기 좋다`,
    });
    const reply = parseNotes(res.text).body || (res.error ? `(오류) ${res.error}` : '(답 없음)');
    return this.msg(id, 'ceo', '잡담', reply);
  }

  // ------------------------------------------------------------ 빠른 작업

  async quick(id, text, atts, projectId) {
    const proj = this.project(projectId);
    const meta = { projectId: proj.id };
    this.msg('ceo', id, '빠른 작업', text, { ...meta, attachments: this._attachMeta(atts) });
    const over = this.overBudget();
    if (over) return this.msg(id, 'ceo', '빠른 작업', `(서버) ${over}. 실행하지 않음. 설정 > 모델 설정에서 상한을 올릴 수 있음`, meta);
    const dir = path.join(this.projectDir(proj.id), 'quick');
    fs.mkdirSync(dir, { recursive: true });
    const prompt = [
      `[빠른 작업] ${this.ceo()} 직접 지시`,
      `프로젝트: ${proj.id} ${proj.name}`,
      `참고 경로: ${proj.refPath || '(없음)'}`,
      ...this._projectLines(proj),
      `파일 산출물이 필요하면 여기에: ${dir}`,
      ...this._attachLines(atts),
      '',
      `지시: ${text}`,
      '',
      '규칙: 혼자 바로 처리해. 검토·승인·쪽지 없음. 답은 결론부터, 핵심 5줄 이내.',
    ].join('\n');
    const res = await this.agents.ask(id, prompt, {
      quick: true,
      wait: true,
      sessionKey: 'quick',
      refPath: proj.refPath || undefined,
      mockReply: () => `(MOCK) ${this.config.roles[id].title} 빠른 답: ${short(text, 30)}`,
    });
    const reply = parseNotes(res.text).body
      || (res.stopped === 'step_limit' ? '(단계 상한에 걸려 멈춤)' : res.error ? `(오류) ${res.error}` : '(답 없음)');
    return this.msg(id, 'ceo', '빠른 작업', reply, meta);
  }

  // ------------------------------------------------------------ 업무 지시

  openTaskOf(projectId) {
    for (let i = this.state.tasks.length - 1; i >= 0; i--) {
      const t = this.state.tasks[i];
      if (t.projectId === projectId && OPEN.has(t.status)) return t;
    }
    return null;
  }

  task(id) {
    return this.state.tasks.find((t) => t.id === id) || null;
  }

  instruct(text, { urgent = false, newTask = false, atts = [], projectId } = {}) {
    const proj = this.ensureProject(projectId);
    if (!newTask && !urgent) {
      const open = this.openTaskOf(proj.id);
      if (open) return this.addInstruction(open, text, atts);
    }
    const t = {
      id: this.store.nextId('task', 'T'),
      projectId: proj.id,
      title: short(text, 30),
      instruction: text,
      attachments: this._attachMeta(atts),
      urgent,
      status: 'queued',
      plan: null,
      stages: [{ kind: 'plan', role: 'pm' }],
      stageIndex: 0,
      retries: { test: 0, review: 0 },
      outputs: [],
      instructions: [],
      decision: null,
      approval: null,
      reportPath: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
    };
    this.state.tasks.push(t);
    this.msg('ceo', 'pm', '요청', text, { projectId: proj.id, taskId: t.id, attachments: t.attachments });
    if (urgent && this.running) {
      // 긴급: 하던 업무를 멈추고 긴급 업무 바로 뒤에 다시 넣는다
      const cur = this.task(this.running.taskId);
      this.state.queue = this.state.queue.filter((x) => x !== cur.id);
      this.state.queue.unshift(cur.id);
      this.state.queue.unshift(t.id);
      cur.interruptRequested = true;
      if (this.running.role) this.agents.stop(this.running.role, 'urgent');
    } else if (urgent) {
      this.state.queue.unshift(t.id);
    } else {
      this.state.queue.push(t.id);
    }
    this._emitTask(t);
    this.pump();
    return { taskId: t.id, created: true };
  }

  // 진행 중 업무에 대표의 추가 지시를 붙인다. 지금 단계가 끝난 뒤 다음 단계부터 반영된다.
  addInstruction(t, text, atts = []) {
    t.instructions.push({ text, attachments: this._attachMeta(atts), at: new Date().toISOString() });
    t.attachments = [...t.attachments, ...this._attachMeta(atts)];
    this.msg('ceo', 'pm', '요청', text, { projectId: t.projectId, taskId: t.id, attachments: this._attachMeta(atts) });
    if (t.status === 'needs_decision' || t.status === 'interrupted') {
      // 대표 판단을 받았으므로 되돌림 횟수를 새로 센다
      t.retries = { test: 0, review: 0 };
      t.decision = null;
      t.status = 'queued';
      this.state.queue.push(t.id);
      this._emitTask(t);
      this.pump();
    } else {
      this._emitTask(t);
    }
    return { taskId: t.id, created: false };
  }

  // 승인 요청 기록 (승인 목록·업무 상세에 결정과 코멘트를 보여준다)
  _decide(t, state, comment) {
    const now = new Date().toISOString();
    t.approval = { ...t.approval, state, comment: comment || '', decidedAt: now };
    const last = (t.approvals || []).filter((a) => !a.state).pop();
    if (last) Object.assign(last, { state, comment: comment || '', decidedAt: now });
  }

  // 승인 코멘트는 개발 지시문에 함께 넘어간다
  approve(taskId, comment = '') {
    const t = this.task(taskId);
    if (!t || t.status !== 'waiting_approval') throw httpError(409, '승인 대기 중인 업무가 아님');
    comment = String(comment || '').trim().slice(0, 500);
    t.stages[t.stageIndex].approved = true;
    this._decide(t, 'approved', comment);
    t.status = 'queued';
    this.state.queue.unshift(t.id);
    this.msg('ceo', 'pm', '승인', `승인함${comment ? `\n코멘트: ${comment}` : ''}`, { projectId: t.projectId, taskId: t.id });
    this._emitTask(t);
    this.pump();
    return this.taskSummary(t);
  }

  // 반려: 사유가 있으면 총괄이 사유를 반영해 계획부터 다시 세우고 승인을 다시 요청한다.
  // 사유가 없으면 업무를 취소한다. 다시 계획하는 횟수는 되돌림 상한을 따로 센다.
  reject(taskId, reason = '') {
    const t = this.task(taskId);
    if (!t || t.status !== 'waiting_approval') throw httpError(409, '승인 대기 중인 업무가 아님');
    reason = String(reason || '').trim().slice(0, 500);
    this._decide(t, 'rejected', reason);
    this.msg('ceo', 'pm', '승인', `반려함${reason ? `\n반려 사유: ${reason}` : ' (업무 취소)'}`, { projectId: t.projectId, taskId: t.id });
    if (!reason) {
      this._cancelTask(t, '대표가 승인 요청을 반려하고 취소함');
      return this.taskSummary(t);
    }
    t.retries.reject = (t.retries.reject || 0) + 1;
    if (t.retries.reject > this.config.testRetries) {
      this._needsDecision(t, `승인 반려 ${t.retries.reject}번째. 다시 계획 상한(${this.config.testRetries}회)을 넘음`);
      return this.taskSummary(t);
    }
    t.instructions.push({ text: `[승인 반려] ${reason}`, attachments: [], at: new Date().toISOString() });
    t.stages = [{ kind: 'plan', role: 'pm', rerun: `대표가 승인 요청을 반려함. 반려 사유를 반영해 계획을 다시 세우는 중` }];
    t.stageIndex = 0;
    t.status = 'queued';
    this.state.queue.unshift(t.id);
    this._emitTask(t);
    this.pump();
    return this.taskSummary(t);
  }

  // 업무 목록의 "완료 처리": 최종 보고가 오지 않아 멈춘 업무를 대표가 직접 끝낸다.
  // 총괄의 마지막 보고(없으면 마지막 담당 결과)로 보고서를 만들고 완료 보고 카드를 띄운다.
  complete(taskId) {
    const t = this.task(taskId);
    if (!t) throw httpError(404, `없는 업무: ${taskId}`);
    if (['done', 'cancelled'].includes(t.status)) throw httpError(409, '이미 끝난 업무');
    this.state.queue = this.state.queue.filter((x) => x !== t.id);
    if (this.running && this.running.taskId === t.id) {
      t.cancelRequested = true;
      if (this.running.role) this.agents.stop(this.running.role, 'cancel');
    }
    const outs = t.outputs.filter((o) => o.kind !== 'plan' && o.kind !== 'skip');
    const last = [...outs].reverse().find((o) => o.kind === 'report') || outs[outs.length - 1];
    const body = last
      ? `${last.text}\n\n> ${this.ceo()}이 직접 완료 처리함 (${this.config.roles[last.role].title}의 마지막 결과로 보고서를 만듦)`
      : `${this.ceo()}이 직접 완료 처리함 (담당 결과 없음)`;
    this._finish(t, body, { manual: true });
    this.msg('ceo', 'pm', '메모', `${t.id} 완료 처리함`, { projectId: t.projectId, taskId: t.id });
    return this.taskSummary(t);
  }

  cancel(taskId) {
    const t = this.task(taskId);
    if (!t) throw httpError(404, `없는 업무: ${taskId}`);
    if (['done', 'cancelled'].includes(t.status)) throw httpError(409, '이미 끝난 업무');
    this._cancelTask(t, '대표가 취소함');
    this.msg('ceo', 'pm', '메모', `${t.id} 취소함`, { projectId: t.projectId, taskId: t.id });
    return this.taskSummary(t);
  }

  // 완료 보고 카드 확인
  markReportSeen(taskId) {
    const t = this.task(taskId);
    if (!t || t.status !== 'done') throw httpError(409, '완료된 업무가 아님');
    t.reportSeen = true;
    this._emitTask(t);
    return this.taskSummary(t);
  }

  // ------------------------------------------------------------ 변경 기록·되돌리기 (server/changes.js)

  _patchFile(t) {
    return path.join(this.taskDir(t), 'changes.patch');
  }

  // 첫 개발 단계 전에 비교 기준을 잡는다. 되돌림·반려로 개발을 다시 해도 기준은 그대로라 바뀐 내용이 누적된다
  _beginChanges(t) {
    const ch = t.changes;
    if (ch && ch.available && ch.before && !ch.undoneAt) return;
    const proj = this.project(t.projectId);
    t.changes = changes.begin(proj && proj.refPath);
    if (!t.changes.available) this.store.appendEvent({ type: 'changes_off', taskId: t.id, reason: t.changes.reason });
  }

  _recordChanges(t) {
    const ch = t.changes;
    if (!ch || !ch.available || !ch.before || ch.undoneAt) return;
    t.changes = changes.record(ch, this._patchFile(t));
    if (t.changes.error) this.store.appendEvent({ type: 'changes_error', taskId: t.id, reason: t.changes.error });
  }

  // 업무 상세의 "이 업무 되돌리기": 이 업무에서 개발이 바꾼 내용을 거꾸로 적용한다
  undoChanges(taskId) {
    const t = this.task(taskId);
    if (!t) throw httpError(404, `없는 업무: ${taskId}`);
    const cur = this.running && this.task(this.running.taskId);
    if (cur && cur.projectId === t.projectId) throw httpError(409, '같은 프로젝트의 업무가 진행 중이라 되돌릴 수 없음. 끝난 뒤에 할 것');
    if (['queued', 'running'].includes(t.status)) throw httpError(409, '진행 중인 업무는 되돌릴 수 없음');
    const ch = t.changes;
    if (!ch || !ch.available) throw httpError(409, `변경 기록이 없음${ch && ch.reason ? `: ${ch.reason}` : ''}`);
    if (ch.undoneAt) throw httpError(409, '이미 되돌린 업무');
    const r = changes.revert(ch, this._patchFile(t));
    if (!r.ok) throw httpError(409, r.reason);
    ch.undoneAt = new Date().toISOString();
    this.msg('ceo', 'pm', '메모', `${t.id} 변경을 되돌림 (파일 ${ch.count}개)`, { projectId: t.projectId, taskId: t.id });
    this._emitTask(t);
    return this.taskSummary(t);
  }

  _changesSummary(t) {
    const ch = t.changes;
    if (!ch) return null;
    if (!ch.available) return { available: false, reason: ch.reason };
    return {
      available: true, count: ch.count || 0, files: (ch.files || []).slice(0, 50), error: ch.error || null,
      patchPath: ch.count ? path.relative(this.paths.shared, this._patchFile(t)) : null, undoneAt: ch.undoneAt || null,
    };
  }

  // 완료: report.md를 보장하고 완료 보고 카드를 띄운다 (reportSeen=false)
  _finish(t, fallbackText, { manual = false } = {}) {
    this._recordChanges(t);
    const report = path.join(this.taskDir(t), 'report.md');
    if (manual || !fs.existsSync(report)) {
      fs.mkdirSync(path.dirname(report), { recursive: true });
      const prev = manual && fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : null;
      fs.writeFileSync(report, prev ? `${prev}\n\n---\n${fallbackText}\n` : `# ${t.id} ${t.title}\n\n${fallbackText}\n`);
      t.reportFallback = true;
    }
    if (manual) t.manualComplete = true;
    this._dropInbox(t);
    t.reportPath = path.relative(this.paths.shared, report);
    t.status = 'done';
    t.decision = null;
    t.reportSeen = false;
    t.finishedAt = new Date().toISOString();
    this._emitTask(t);
  }

  // 중단·판단 대기 업무를 지시 없이 그대로 이어서 진행
  resume(taskId) {
    const t = this.task(taskId);
    if (!t || !['interrupted', 'needs_decision', 'limit_wait'].includes(t.status)) throw httpError(409, '이어서 진행할 수 있는 상태가 아님');
    if (t.status === 'limit_wait') {
      // 대표가 "지금 다시 시도"(계정을 바꿨거나 한도가 먼저 풀린 경우): 기다림을 끝낸다
      delete this.state.limit;
      delete t.waitUntil;
      clearTimeout(this._limitTimer);
    }
    t.retries = { test: 0, review: 0 };
    t.decision = null;
    t.status = 'queued';
    this.state.queue.push(t.id);
    this._emitTask(t);
    this.pump();
    return this.taskSummary(t);
  }

  // 이 업무에 딸린 받은 쪽지를 모든 직원에게서 지운다. 지운 수를 돌려준다
  _dropInbox(t) {
    let n = 0;
    for (const [role, list] of Object.entries(this.state.inbox || {})) {
      const keep = list.filter((x) => x.taskId !== t.id);
      n += list.length - keep.length;
      this.state.inbox[role] = keep;
    }
    if (n) this.store.appendEvent({ type: 'inbox_dropped', taskId: t.id, count: n });
    return n;
  }

  _cancelTask(t, reason) {
    this.state.queue = this.state.queue.filter((x) => x !== t.id);
    this._dropInbox(t);
    if (this.running && this.running.taskId === t.id) {
      t.cancelRequested = true;
      if (this.running.role) this.agents.stop(this.running.role, 'cancel');
    }
    t.status = 'cancelled';
    t.decision = { reason, at: new Date().toISOString() };
    t.finishedAt = new Date().toISOString();
    this._emitTask(t);
  }

  // ------------------------------------------------------------ 실행 루프

  pump() {
    if (this.running || this._limitActive()) return;
    while (this.state.queue.length) {
      const id = this.state.queue.shift();
      const t = this.task(id);
      if (!t || !['queued', 'paused'].includes(t.status)) continue;
      this.running = { taskId: t.id, role: null };
      this.store.save();
      this._runTask(t)
        .catch((e) => this._needsDecision(t, `서버 오류: ${e.message}`))
        .finally(() => {
          this.running = null;
          this.store.save();
          setImmediate(() => this.pump());
        });
      return;
    }
  }

  _needsDecision(t, reason) {
    t.status = 'needs_decision';
    t.decision = { reason, at: new Date().toISOString() };
    this.msg('pm', 'ceo', '보고', `판단 필요 (${t.id}): ${reason}`, { projectId: t.projectId, taskId: t.id });
    this._emitTask(t);
  }

  async _runTask(t) {
    t.status = 'running';
    t.startedAt ||= new Date().toISOString();
    t.interruptRequested = false;
    this._emitTask(t);

    for (;;) {
      if (t.cancelRequested || t.status === 'cancelled') return;
      if (t.interruptRequested) {
        t.status = 'paused';
        this._emitTask(t);
        return;
      }
      const st = t.stages[t.stageIndex];
      if (!st) break;

      if (st.kind === 'approval') {
        if (st.approved) {
          t.stageIndex++;
          continue;
        }
        t.status = 'waiting_approval';
        t.approval = { state: 'pending', requestedAt: new Date().toISOString() };
        const text = this._approvalText(t);
        (t.approvals ||= []).push({ requestedAt: t.approval.requestedAt, text });
        this.msg('pm', 'ceo', '승인', text, { projectId: t.projectId, taskId: t.id });
        this._emitTask(t);
        return;
      }

      if (st.role && st.role !== 'pm' && this.agents.employment(st.role) !== 'employed') {
        const why = this._absentText(st.role);
        if (st.role === 'developer') {
          return this._needsDecision(t, `${why}이라 개발에 착수할 수 없음. 복귀시키거나 일정을 조정한 뒤 지시하면 이어서 진행함`);
        }
        // 공석·휴가: 대체 방법으로 건너뛰고 보고서에 남긴다
        const title = this.config.roles[st.role].title;
        let text = `${title} 단계 건너뜀 (${why}). ${ABSENT_GUIDE[st.role]}`;
        if (st.role === 'analyst') {
          const brief = t.plan && t.plan.briefs && t.plan.briefs.analyst;
          text += `\n총괄 정리 요구사항: ${brief || t.instruction}`;
        }
        t.outputs.push({ stage: t.stageIndex, role: st.role, kind: 'skip', text, at: new Date().toISOString() });
        this.msg('pm', 'ceo', '메모', `${t.id} ${title} 단계 건너뜀: ${why}. ${ABSENT_GUIDE[st.role]}`, { projectId: t.projectId, taskId: t.id });
        st.skipped = why;
        t.stageIndex++;
        this._emitTask(t);
        continue;
      }

      const over = this.overBudget();
      if (over) return this._needsDecision(t, `${over}. 설정 > 모델 설정에서 상한을 올리거나, 내일 '그대로 이어서 진행'을 누를 것`);
      const devWork = st.kind === 'work' && st.role === 'developer';
      if (devWork) this._beginChanges(t);
      const out = await this._runStage(t, st);
      if (devWork) this._recordChanges(t);
      if ((st.kind === 'review' || st.kind === 'test') && !out.verdict && !out.stopped && !out.error) {
        // 판정 줄을 답변에 안 쓴 경우(파일에만 쓴 경우 등) 판정만 다시 묻는다. 없다고 승인·통과로 보지 않는다.
        out.verdict = await this._askVerdict(t, st);
        if (!out.verdict) return this._needsDecision(t, `${this.config.roles[st.role].title} 판정을 확인할 수 없음`);
      }
      if (t.cancelRequested || t.status === 'cancelled' || out.stopped === 'cancel' || out.stopped === 'reset') return;
      if (out.stopped === 'urgent' || t.interruptRequested) {
        st.rerun = '긴급 업무 때문에 멈췄던 이 단계를 다시 하는 중';
        t.status = 'paused';
        this._emitTask(t);
        return;
      }
      if (out.limited) return this._limitWait(t, st, out);
      if (out.stopped === 'step_limit') return this._needsDecision(t, `${this.config.roles[st.role].title} 단계가 단계 상한에 걸려 멈춤`);
      if (out.error) return this._needsDecision(t, `${this.config.roles[st.role].title} 실행 오류: ${short(out.error, 200)}`);

      if (st.kind === 'plan') {
        this._applyPlan(t, out.text);
      } else if (st.kind === 'test' && out.verdict === '실패') {
        const target = this._lastIndex(t, (s, i) => i < t.stageIndex && s.kind === 'work' && s.role === 'developer');
        if (++t.retries.test > this.config.testRetries || target === -1) {
          return this._needsDecision(t, `테스트 ${t.retries.test}번째 실패. 자동 되돌림 상한(${this.config.testRetries}회)을 넘음`);
        }
        this._rollback(t, target, `테스트 실패 (${t.retries.test}/${this.config.testRetries}): ${short(out.text, 800)}`);
        continue;
      } else if (st.kind === 'review' && out.verdict === '반려') {
        if (++t.retries.review > this.config.testRetries) {
          return this._needsDecision(t, `검토 ${t.retries.review}번째 반려. 자동 되돌림 상한(${this.config.testRetries}회)을 넘음`);
        }
        this._rollback(t, st.target, `개발검토 반려 (${t.retries.review}/${this.config.testRetries}): ${short(out.text, 800)}`);
        continue;
      }
      t.stageIndex++;
      this._emitTask(t);
    }

    // 완료
    const last = [...t.outputs].reverse().find((o) => o.kind === 'report');
    this._finish(t, last ? last.text : '(보고 내용 없음)');
  }

  // ------------------------------------------------------------ 하루 사용 상한

  // 넘었으면 이유 문장, 아니면 null (0이면 끔)
  overBudget() {
    const lim = this.config.dailyLimit || {};
    const u = this.state.usage[today()] || { tokens: 0, costUsd: 0 };
    if (lim.tokens > 0 && u.tokens >= lim.tokens) return `오늘 사용 토큰(${u.tokens.toLocaleString('en-US')})이 하루 상한(${lim.tokens.toLocaleString('en-US')})에 닿음`;
    if (lim.costUsd > 0 && u.costUsd >= lim.costUsd) return `오늘 사용 금액($${u.costUsd.toFixed(2)})이 하루 상한($${lim.costUsd.toFixed(2)})에 닿음`;
    return null;
  }

  // ------------------------------------------------------------ 사용 한도 대기

  _limitActive() {
    const l = this.state.limit;
    return !!(l && Date.parse(l.until) > Date.now());
  }

  _limitWait(t, st, out) {
    st.rerun = '사용 한도 때문에 멈췄던 이 단계를 다시 하는 중';
    const title = this.config.roles[st.role].title;
    if (!out.limitResetAt) {
      return this._needsDecision(t, `${title} 실행이 사용 한도에 걸림 (풀리는 시각을 알 수 없음): ${short(out.error, 160)}. 한도가 풀린 뒤 '그대로 이어서 진행'을 누를 것`);
    }
    const now = new Date().toISOString();
    const until = new Date(out.limitResetAt + this.limitMarginMs).toISOString();
    const rl = this.state.rateLimit || {};
    this.state.limit = { until, resetsAt: new Date(out.limitResetAt).toISOString(), type: rl.rateLimitType || null, taskId: t.id, at: now };
    t.status = 'limit_wait';
    t.waitUntil = until;
    t.decision = { reason: `사용 한도에 걸림. ${clock(until)}에 ${title} 단계부터 자동으로 이어서 진행`, at: now };
    this.msg('pm', 'ceo', '보고', `${t.id} 사용 한도에 걸려 멈춤. ${clock(until)}에 ${title} 단계부터 자동으로 이어서 진행함`, { projectId: t.projectId, taskId: t.id });
    this._emitTask(t);
    this._emit('limit', { limit: this.state.limit });
    this._scheduleLimit();
  }

  _scheduleLimit() {
    clearTimeout(this._limitTimer);
    const waiting = this.state.tasks.some((t) => t.status === 'limit_wait');
    if (!this.state.limit && !waiting) return;
    const ms = this.state.limit ? Date.parse(this.state.limit.until) - Date.now() : 0;
    // setTimeout 상한(약 24.8일)을 넘으면 나눠서 기다린다
    this._limitTimer = setTimeout(() => (this._limitActive() ? this._scheduleLimit() : this._limitOver()), Math.min(Math.max(ms, 0), 2 ** 31 - 1));
    if (this._limitTimer.unref) this._limitTimer.unref();
  }

  _limitOver() {
    delete this.state.limit;
    for (const t of this.state.tasks) {
      if (t.status !== 'limit_wait') continue;
      t.status = 'queued';
      t.decision = null;
      delete t.waitUntil;
      this.state.queue.push(t.id);
      this.msg('pm', 'ceo', '메모', `${t.id} 사용 한도가 풀려 이어서 진행함`, { projectId: t.projectId, taskId: t.id });
      this._emitTask(t);
    }
    this.store.save();
    this._emit('limit', { limit: null });
    this.pump();
  }

  _lastIndex(t, pred) {
    for (let i = t.stages.length - 1; i >= 0; i--) if (pred(t.stages[i], i)) return i;
    return -1;
  }

  _rollback(t, target, reason) {
    t.stages[target].rollback = reason;
    const from = t.stages[t.stageIndex].role;
    this.msg(from, t.stages[target].role, '요청', `되돌림: ${short(reason, 240)}`, { projectId: t.projectId, taskId: t.id });
    t.stageIndex = target;
    this._emitTask(t);
  }

  _applyPlan(t, text) {
    let plan = parsePlan(text);
    if (!plan) {
      plan = { type: 'research', title: t.title, review: false, design: false, test: null, briefs: {}, note: '총괄 계획을 해석하지 못해 조사 업무로 진행' };
      this._emit('plan_fallback', { taskId: t.id, text: short(text, 400) });
    }
    t.plan = plan;
    if (plan.title) t.title = plan.title;
    const s = [];
    const work = (role) => s.push({ kind: 'work', role });
    const review = () => {
      // target = 바로 앞에 넣은 작업 단계 (반려 시 되돌아갈 곳)
      if (plan.review) s.push({ kind: 'review', role: 'reviewer', target: s.length - 1 });
    };
    // 디자인: 기획 다음(기획이 없으면 맨 앞), 승인·개발 전
    const design = () => plan.design && work('designer');
    if (plan.type === 'research') {
      work('analyst');
      review();
      design();
    } else if (plan.type === 'simple') {
      design();
      s.push({ kind: 'approval' });
      work('developer');
      review();
      if (plan.test === true) s.push({ kind: 'test', role: 'tester' });
    } else {
      work('analyst');
      design();
      s.push({ kind: 'approval' });
      work('developer');
      review();
      if (plan.test !== false) s.push({ kind: 'test', role: 'tester' });
    }
    s.push({ kind: 'report', role: 'pm' });
    // review.target은 위 목록 기준 → 맨 앞 plan 단계만큼 밀어준다
    for (const x of s) if (x.kind === 'review') x.target += 1;
    t.stages = [t.stages[0], ...s];
    const flow = s.map((x) => (x.kind === 'approval' ? '승인' : x.kind === 'report' ? '보고' : this.config.roles[x.role].title)).join(' → ');
    this.msg('pm', 'ceo', '메모', `${t.id} "${t.title}" 접수: ${flow}${plan.note ? ` (${plan.note})` : ''}`, { projectId: t.projectId, taskId: t.id });
  }

  _approvalText(t) {
    const analysis = [...t.outputs].reverse().find((o) => o.role === 'analyst');
    const design = [...t.outputs].reverse().find((o) => o.role === 'designer' && o.kind === 'work');
    return [
      `승인 요청 ${t.id} "${t.title}"`,
      t.plan && t.plan.briefs.developer ? `개발 지시: ${t.plan.briefs.developer}` : null,
      analysis ? `기획 결과: ${short(analysis.text, 400)}` : null,
      design ? `디자인 시안: ${short(design.text, 300)}` : null,
      '승인하면 개발이 실제 소스를 수정함. 수정 범위를 확인할 것.',
    ].filter(Boolean).join('\n');
  }

  async _runStage(t, st) {
    const proj = this.project(t.projectId);
    const role = st.role;
    const brief = t.plan && t.plan.briefs ? t.plan.briefs[role] : '';
    // 되돌림이면 되돌림 쪽지가 이미 나갔으므로 총괄 요청 쪽지는 생략
    if (st.kind !== 'plan' && st.kind !== 'report' && !st.rollback) {
      this.msg('pm', role, '요청', `${st.rerun ? '(다시) ' : ''}${brief || `${t.id} 진행 부탁함`}`, { projectId: t.projectId, taskId: t.id });
    }
    fs.mkdirSync(this.taskDir(t), { recursive: true });
    const prompt = this._prompt(t, st, proj, brief);
    this.running.role = role;
    t.current = { role, kind: st.kind, startedAt: new Date().toISOString() };
    this._emitTask(t);

    const res = await this.agents.ask(role, prompt, {
      wait: true,
      sessionKey: t.id,
      taskId: t.id,
      refPath: proj.refPath || undefined,
      extraDirs: t.attachments.length ? [path.join(this.paths.shared, 'uploads')] : undefined,
      mockReply: () => this._mockReply(t, st),
    });
    if (this.running) this.running.role = null;
    t.current = null;
    if (res.stopped && res.stopped !== 'step_limit') return { stopped: res.stopped };

    const parsed = parseNotes(res.text, { resolveName: (n) => this._roleByName(n) });
    const { notes, errors } = parsed;
    const body = st.kind === 'report' ? this._takeMemo(t, parsed.body) : parsed.body;
    for (const n of notes) {
      if (n.to === role) continue;
      if (n.to !== 'ceo' && this.agents.employment(n.to) !== 'employed') {
        this._noteProblem(t, role, `${this._absentText(n.to)}이라 쪽지를 전달하지 못함: ${short(n.text, 80)}`);
        continue;
      }
      if (n.to !== 'ceo') (this.state.inbox[n.to] ||= []).push({ from: role, kind: n.kind, text: n.text, taskId: t.id });
      this.msg(role, n.to, n.kind, n.text, { projectId: t.projectId, taskId: t.id });
    }
    // 쪽지 형식이 깨졌거나, "쪽지"를 말해놓고 블록이 없으면 기록하고 대표에게 알린다
    // 총괄의 계획·보고는 남의 쪽지를 언급할 수 있으므로 작업 단계에서만 본다
    const claimed = !['plan', 'report'].includes(st.kind) && !notes.length && /쪽지/.test(body) && /(남겼|작성|보냈|전달)/.test(body);
    for (const e of errors) this._noteProblem(t, role, `쪽지 형식 오류: ${e.reason}`);
    if (claimed) this._noteProblem(t, role, '"쪽지"를 남겼다고 했지만 [쪽지] 블록이 없어 전달하지 못함');

    t.outputs.push({ stage: t.stageIndex, role, kind: st.kind, text: short(body, OUTPUT_KEEP), at: new Date().toISOString() });
    if (st.rollback) delete st.rollback;
    if (st.rerun) delete st.rerun;
    const verdict = parseVerdict(res.text);
    if (st.kind !== 'plan') {
      const to = st.kind === 'report' ? 'ceo' : 'pm';
      this.msg(role, to, '보고', short(body, st.kind === 'report' ? 600 : 240) || '(내용 없음)', { projectId: t.projectId, taskId: t.id });
    }
    return { text: body, verdict, stopped: res.stopped, error: res.ok ? null : res.error, limited: !!res.limited, limitResetAt: res.limitResetAt || null };
  }

  _noteProblem(t, role, reason) {
    const ev = this.store.appendEvent({ type: 'note_error', role, taskId: t.id, reason });
    this.emit('event', ev);
    this.msg(role, 'ceo', '메모', `(서버) ${reason}`, { projectId: t.projectId, taskId: t.id });
  }

  async _askVerdict(t, st) {
    const options = st.kind === 'review' ? '"판정: 승인" 또는 "판정: 반려"' : '"판정: 통과", "판정: 실패", "판정: 실행불가"';
    const res = await this.agents.ask(st.role, `[업무 ${t.id}] 방금 결과의 판정이 답변에 없어. 다른 말 없이 ${options} 중 하나를 한 줄로만 답해.`, {
      wait: true,
      quick: true,
      sessionKey: t.id,
      taskId: t.id,
      tools: [],
      mockReply: () => (st.kind === 'review' ? '판정: 반려' : '판정: 통과'),
    });
    const v = parseVerdict(res.text);
    this._emit('verdict_retry', { taskId: t.id, role: st.role, verdict: v });
    return v;
  }

  _roleByName(name) {
    const n = String(name).split(/[\s(]/)[0];
    return ROLE_IDS.find((id) => this.agents.employment(id) !== 'vacant' && this.config.roles[id].name === n) || null;
  }

  // "기획 자리가 공석" / "테스트 임춘배 휴가 중"
  _absentText(id) {
    const r = this.config.roles[id];
    return this.agents.employment(id) === 'vacant' ? `${r.title} 자리가 공석` : `${r.title} ${r.name} 휴가 중`;
  }

  // 지시문에 넣는 공석·휴가 안내 (총괄 계획·보고용)
  _absentLines() {
    const out = [];
    for (const id of ROLE_IDS) {
      if (id === 'pm' || this.agents.employment(id) === 'employed') continue;
      out.push(`- ${this._absentText(id)} → ${id === 'developer' ? '개발 착수 불가(대표 판단 필요)' : `그 단계는 건너뜀: ${ABSENT_GUIDE[id]}`}`);
    }
    return out;
  }

  _seatText(id) {
    const emp = this.agents.employment(id);
    const r = this.config.roles[id];
    return emp === 'vacant' ? '공석(넣으면 건너뜀)' : emp === 'vacation' ? `${r.name} 휴가 중(넣으면 건너뜀)` : r.name;
  }

  _prompt(t, st, proj, brief) {
    const ceo = this.ceo();
    const dir = this.taskDir(t);
    const L = [
      `[업무 ${t.id}] ${t.title}`,
      `프로젝트: ${proj.id} ${proj.name}`,
      `참고 경로: ${proj.refPath || '(없음)'}`,
      ...this._projectLines(proj),
      `업무 폴더(산출물은 여기에): ${dir}`,
      // 담당끼리 같은 파일을 덮어쓰지 않도록 파일 이름 앞에 역할ID를 붙인다 (report.md는 총괄 전용)
      `내 산출물 파일 이름: ${st.role}-<내용>.md (예: ${st.role}-result.md)`,
      `${ceo} 원래 지시: ${t.instruction}`,
    ];
    if (t.instructions.length) L.push(`${ceo} 추가 지시:`, ...t.instructions.map((x) => `- ${x.text}`));
    // 승인 코멘트는 개발뿐 아니라 그 뒤 단계(검토·테스트·보고)도 알아야 대표 지시로 판단한다
    if (st.kind !== 'plan' && t.approval && t.approval.state === 'approved' && t.approval.comment) {
      L.push(`${ceo} 승인 코멘트 (대표 지시이므로 따른 것은 정상): ${t.approval.comment}`);
    }
    const atts = t.attachments.map((a) => ({ ...a, abs: path.join(this.paths.shared, a.rel) }));
    L.push(...this._attachLines(atts));

    if (st.kind !== 'plan') {
      const latest = {};
      for (const o of t.outputs) if (o.kind !== 'plan') latest[o.role] = o;
      const prev = Object.values(latest);
      if (prev.length) {
        L.push('', '이전 단계 결과:');
        for (const o of prev) L.push(`[${this.config.roles[o.role].title}] ${short(o.text, PREV_KEEP)}`);
      }
    }
    if (st.rollback) L.push('', `되돌림 사유: ${st.rollback}`);
    if (st.rerun) {
      L.push('', st.kind === 'plan' ? `(참고) ${st.rerun}. 추가 지시의 반려 사유를 꼭 반영해.`
        : `(참고) ${st.rerun}. 중복 접수가 아님. 이미 만든 산출물이 있으면 확인하고 이어서 마무리해.`);
    }
    if (st.kind !== 'plan') {
      L.push(
        '',
        '다른 담당이나 대표에게 따로 전할 말이 있으면 답변 끝에 이 블록을 실제로 써. "쪽지 남김"이라고만 쓰면 전달되지 않음:',
        `[쪽지]\n받는사람: <${[...ROLE_IDS.filter((id) => this.agents.employment(id) !== 'vacant'), 'ceo'].join('|')}>\n종류: <요청|보고|메모>\n내용: <한두 문장>\n[/쪽지]`,
      );
    }
    const inbox = this.state.inbox[st.role] || [];
    if (inbox.length) {
      L.push('', '받은 쪽지:', ...inbox.map((n) => `- ${this.config.roles[n.from] ? this.config.roles[n.from].title : n.from} (${n.kind}): ${n.text}`));
      this.state.inbox[st.role] = [];
    }
    L.push('');

    switch (st.kind) {
      case 'plan':
        L.push(
          '너는 총괄이야. 이 업무를 어떻게 처리할지 정해. 판단에 꼭 필요할 때만 파일을 최소로 읽어.',
          '유형:',
          '- research: 조사·분석·정리 (기획 → 보고, 승인 없음)',
          '- simple: 작고 안전한 코드 수정 (승인 → 개발 → 보고)',
          '- risky: 여러 파일이거나 위험한 코드 수정 (기획 → 승인 → 개발 → 테스트 → 보고)',
          `review: ${ceo}이 검토를 요청했을 때만 true. 위험해 보여도 스스로 넣지 마.`,
          'test: 실제로 테스트를 돌릴 수 있는 코드 수정이면 true.',
          `design: ${ceo}이 디자인을 요청했거나 화면·문서 모양이 중요한 업무면 true (기획 다음, 승인·개발 전에 시안을 만듦). `
            + `지금 디자인 담당: ${this._seatText('designer')}`,
          'briefs: 맡길 담당(analyst, designer, developer, reviewer, tester)별 한두 문장 지시.',
          ...(this._absentLines().length
            ? ['공석·휴가 중인 역할 (그 단계는 서버가 대체 방법으로 건너뜀):', ...this._absentLines(),
              '기획이 없으면 briefs.analyst에 요구사항을 짧게 정리해 둬. 다음 담당이 그걸 받음.']
            : []),
          '아래 형식의 JSON 하나를 ```json 블록으로 출력해. 그 밖의 말은 한 줄 이하.',
          '```json',
          '{"type":"research","title":"20자 이내 제목","review":false,"design":false,"test":false,"briefs":{"analyst":"..."}}',
          '```',
        );
        break;
      case 'work':
        L.push(`총괄 지시: ${brief || '원래 지시대로 처리'}`);
        if (st.role === 'developer') {
          L.push('할 일: 참고 경로의 소스를 직접 수정해. git 쓰기는 하지 마. 답에 바꾼 파일 목록과 이유를 짧게.');
          if (t.approval && t.approval.state === 'approved' && t.approval.comment) L.push(`${ceo} 승인 코멘트(꼭 반영): ${t.approval.comment}`);
          if (t.outputs.some((o) => o.role === 'designer' && o.kind === 'work')) L.push('디자인 시안이 있으면 그 파일을 읽고 시안대로 반영해.');
          const later = t.stages.slice(t.stageIndex + 1);
          const absent = (kind, role) => later.some((x) => x.kind === kind) && this.agents.employment(role) !== 'employed';
          if (absent('review', 'reviewer')) L.push(`${this._absentText('reviewer')}이라 검토 단계를 건너뜀. 바꿀 범위와 위험을 스스로 짧게 분석해 답에 적어.`);
          if (absent('test', 'tester')) L.push(`${this._absentText('tester')}이라 테스트 단계를 건너뜀. 참고 경로에서 테스트를 직접 돌려 결과를 답에 적어.`);
        } else if (st.role === 'designer') {
          L.push(
            '할 일: 화면·문서 시안을 업무 폴더에 1페이지 이내 Markdown 파일로 남겨. 소스는 고치지 마.',
            '시안 구성: 결론(한 줄) / 대상(바뀌는 화면·파일) / 텍스트 와이어프레임 / 문구 표(위치 | 문구) / 상태별 동작(해당할 때만) / 확인 필요(있을 때만).',
            '파일 이름·명령·기존 문구는 실제로 읽어서 확인한 것만 써. 없는 것을 지어내지 말고 모르면 "확인 필요"로 적어.',
            `화면 모양이 바뀌는 시안이면 같은 폴더에 ${DESIGN_FILE} 한 파일로 화면을 그려(대표가 미리보기로 봄). CSS는 <style> 안에만. 스크립트·외부 링크·외부 이미지·웹 글꼴은 쓰지 마(미리보기에서 막힘). 색·크기는 참고 경로에서 확인한 값을 쓰고, 모르면 단순한 회색 상자로.`,
            '답은 결론부터 짧게, 만든 파일 경로 포함.',
          );
        } else {
          L.push('할 일: 처리 결과를 업무 폴더에 1페이지 이내 Markdown 파일로 남겨. 답은 결론부터 짧게, 만든 파일 경로 포함.');
        }
        break;
      case 'review':
        L.push(
          `총괄 지시: ${brief || '앞 단계 결과 검토'}`,
          `할 일: 바로 앞 ${this.config.roles[t.stages[st.target].role].title} 결과를 검토해. 고칠 점이 있으면 구체적으로 적어.`,
          '파일과 별개로, 이 답변의 마지막 줄에 "판정: 승인" 또는 "판정: 반려" 중 하나를 꼭 써.',
        );
        break;
      case 'test':
        L.push(
          `총괄 지시: ${brief || '변경 사항 테스트'}`,
          '할 일: 참고 경로에서 테스트를 실제로 돌려서 확인해. 소스는 고치지 마.',
          '파일과 별개로, 이 답변의 마지막 줄에 "판정: 통과", "판정: 실패", "판정: 실행불가" 중 하나를 꼭 써.',
        );
        break;
      case 'report':
        L.push(
          `할 일: 최종 보고서를 ${path.join(dir, 'report.md')} 에 써.`,
          '형식: 개조식 1페이지. 요약 / 한 일 / 변경 파일 목록 / 남은 일·주의.',
          ...this._changesLines(t),
          ...(t.outputs.some((o) => o.kind === 'skip')
            ? ['건너뛴 단계와 이유를 보고서에 적어.' + (t.stages.some((x) => x.kind === 'test' && x.skipped) ? ' 테스트를 건너뛰었으니 "테스트 생략"이라고 꼭 적어.' : '')]
            : []),
          `그리고 ${ceo}께 3줄 이내로 요약해서 답해.`,
          `다음 업무에서도 알아둘 것(이 프로젝트의 구조·실행 명령·주의점)을 새로 알았으면 답 끝에 "알아둘 것: <한 줄>"을 ${MEMO_ADD_MAX}줄 이내로 써. `
            + '담당 결과나 파일에서 직접 확인한 사실만 써. 도구·버전 이름을 짐작해서 붙이지 마(틀린 메모는 다음 업무를 계속 헷갈리게 함). '
            + '프로젝트 메모에 이미 있는 것, 이번 업무에만 해당하는 것은 쓰지 마. 없으면 쓰지 마.',
        );
        break;
    }
    return L.join('\n');
  }

  // 보고 단계에 주는 서버 기준 변경 파일 목록 (개발이 답에 적은 목록보다 이것을 믿게 한다)
  _changesLines(t) {
    const ch = t.changes;
    if (!ch || !ch.available || ch.error) return [];
    if (!ch.count) return ['서버가 git으로 확인한 바뀐 파일: 없음. 보고서에 "변경 파일 없음"이라고 적어.'];
    const more = ch.count > ch.files.length ? ` 외 ${ch.count - ch.files.length}개` : '';
    return [`서버가 git으로 확인한 바뀐 파일 (변경 파일 목록은 이것 기준으로): ${ch.files.map((f) => `${f.status} ${f.path}`).join(', ')}${more}`];
  }

  // MOCK 직원의 답. 지시 문장 속 표시로 흐름을 고른다:
  // [단순] [위험] → 유형, [검토] → 검토 요청, [테스트] → simple에도 테스트,
  // [테스트실패] → 테스트 항상 실패, [실행불가], [반려1] → 첫 검토만 반려, [쪽지] → 개발이 테스트에게 쪽지,
  // [디자인] → 디자인 단계, [디자인쪽지] → 개발이 디자인에게 쪽지, [메모] → 보고에 "알아둘 것" 두 줄
  _mockReply(t, st) {
    const m = t.instruction + ' ' + t.instructions.map((x) => x.text).join(' ');
    switch (st.kind) {
      case 'plan': {
        const type = m.includes('[단순]') ? 'simple' : m.includes('[위험]') ? 'risky' : 'research';
        const plan = {
          type, title: short(t.instruction.replace(/\[[^\]]*\]/g, ''), 20), review: m.includes('[검토]'),
          design: m.includes('[디자인]'),
          test: type === 'simple' ? m.includes('[테스트]') : true,
          briefs: { analyst: '조사해줘', designer: '시안 잡아줘', developer: '고쳐줘', reviewer: '봐줘', tester: '돌려봐' },
        };
        return '오케이 가보자고\n```json\n' + JSON.stringify(plan) + '\n```';
      }
      case 'work':
        if (st.role === 'developer' && m.includes('[쪽지주장]')) return '(MOCK) 수정 끝. 테스트 담당께 쪽지 작성 완료';
        return `(MOCK) ${this.config.roles[st.role].title} 작업 완료${st.rollback ? ' (되돌림 반영)' : ''}`
          + (st.role === 'developer' && m.includes('[쪽지]')
            ? '\n[쪽지]\n받는사람: tester\n종류: 메모\n내용: calc.js 바꿨어 확인 부탁\n[/쪽지]' : '')
          + (st.role === 'developer' && m.includes('[디자인쪽지]')
            ? '\n[쪽지]\n받는사람: designer\n종류: 메모\n내용: 시안 반영했어요\n[/쪽지]' : '');
      case 'review':
        // [판정누락]: 첫 검토는 판정 줄 없이 답함 → 서버가 판정을 다시 물어야 함
        if (m.includes('[판정누락]') && t.retries.review === 0) return '(MOCK) 반려 처리했어요 (판정 줄은 파일에만 씀)';
        return m.includes('[반려1]') && t.retries.review === 0 ? '(MOCK) 고칠 점 있음\n판정: 반려' : '(MOCK) 괜찮음\n판정: 승인';
      case 'test':
        if (m.includes('[테스트실패]')) return '(MOCK) 1개 실패\n판정: 실패';
        if (m.includes('[실행불가]')) return '(MOCK) 테스트 환경 없음\n판정: 실행불가';
        return '(MOCK) 전부 통과\n판정: 통과';
      case 'report':
        return `(MOCK) ${t.id} 끝. 요약 3줄.` + (m.includes('[메모]') ? '\n알아둘 것: 테스트는 node --test로 돌림\n알아둘 것: calc.js가 계산 담당' : '');
      default:
        return '(MOCK)';
    }
  }

  // ------------------------------------------------------------ 조회

  taskSummary(t) {
    const p = this.project(t.projectId);
    const st = t.stages[t.stageIndex];
    return {
      id: t.id, projectId: t.projectId, projectDeleted: !!(p && p.deleted), title: t.title,
      type: t.plan ? t.plan.type : null, status: t.status, urgent: t.urgent,
      stage: st ? { kind: st.kind, role: st.role || null } : null, current: t.current || null,
      flow: t.stages.map((s) => (s.kind === 'approval' ? 'approval' : `${s.kind}:${s.role}${s.skipped ? ':skip' : ''}`)),
      waitingFor: t.waitingFor || null, waitUntil: t.waitUntil || null,
      stageIndex: t.stageIndex, retries: t.retries, decision: t.decision, approval: t.approval,
      reportPath: t.reportPath, reportSeen: t.reportSeen !== false, manualComplete: !!t.manualComplete,
      approvals: (t.approvals || []).map(({ requestedAt, state, comment, decidedAt }) => ({ requestedAt, state: state || null, comment: comment || '', decidedAt: decidedAt || null })),
      changes: this._changesSummary(t),
      createdAt: t.createdAt, startedAt: t.startedAt, finishedAt: t.finishedAt,
    };
  }

  taskDetail(id) {
    const t = this.task(id);
    if (!t) throw httpError(404, `없는 업무: ${id}`);
    let report = null;
    if (t.reportPath) {
      try {
        report = fs.readFileSync(path.join(this.paths.shared, t.reportPath), 'utf8');
      } catch {}
    }
    const patch = t.changes && t.changes.count ? changes.readPatch(this._patchFile(t)) : '';
    const designFile = path.join(this.taskDir(t), DESIGN_FILE);
    const design = fs.existsSync(designFile) ? path.relative(this.paths.shared, designFile).split(path.sep).join('/') : null;
    return { ...this.taskSummary(t), instruction: t.instruction, instructions: t.instructions, attachments: t.attachments, plan: t.plan, outputs: t.outputs, approvals: t.approvals || [], report, patch, design };
  }

  // 업무 다시보기: 업무 일지(events.jsonl)에서 이 업무의 쪽지·상태·직원 활동을 시간순으로. 토큰을 쓰지 않는다.
  // 예전 기록(업무 ID가 없는 활동)은 업무가 진행된 시간 안의 것을 쓴다.
  replay(id) {
    const t = this.task(id);
    if (!t) throw httpError(404, `없는 업무: ${id}`);
    const from = Date.parse(t.startedAt || t.createdAt) - 2000;
    const to = (t.finishedAt ? Date.parse(t.finishedAt) : Date.now()) + 3000;
    const all = this.store.recentEvents((e) => e.taskId === id
      || (REPLAY_TYPES.has(e.type) && !e.taskId && !e.chat && Date.parse(e.at) >= from && Date.parse(e.at) <= to), Infinity);
    // 업무 ID가 남은 기록이 있으면 그것만 쓴다 (같은 시간의 빠른 작업·사적 대화 제외)
    const tagged = all.some((e) => REPLAY_TYPES.has(e.type) && e.taskId === id);
    const keep = all.filter((e) => e.taskId === id ? ['message', 'task_status', ...REPLAY_TYPES].includes(e.type) : !tagged);
    const slim = keep.map((e) => {
      const o = { at: e.at, type: e.type, role: e.role };
      if (e.type === 'message') Object.assign(o, { from: e.from, to: e.to, kind: e.kind, text: short(e.text, 300) });
      else if (e.type === 'task_status') Object.assign(o, { status: e.status, stage: e.stage });
      else if (e.type === 'run_done') Object.assign(o, { ok: e.ok, error: e.error ? short(e.error, 120) : null, stopped: e.stopped, retrying: e.retrying, limited: e.limited });
      else Object.assign(o, { kind: e.kind, text: e.text ? short(e.text, 200) : undefined, target: e.target, reason: e.reason });
      return o;
    });
    return {
      task: { id: t.id, title: t.title, status: t.status, startedAt: t.startedAt, finishedAt: t.finishedAt || null },
      events: slim.slice(-REPLAY_MAX),
      truncated: slim.length > REPLAY_MAX,
      precise: tagged,
    };
  }

  // 메신저: 날짜(events.jsonl) 또는 최근 쪽지, 범위(all | chat | 프로젝트ID), 태그(종류) 필터
  messages({ date, scope = 'all', tags } = {}) {
    let list = date ? this.store.messagesOn(date) : this.state.messages;
    if (scope === 'chat') list = list.filter((m) => m.kind === '잡담');
    else if (scope && scope !== 'all') {
      list = list.filter((m) => (m.projectId || (m.taskId && (this.task(m.taskId) || {}).projectId)) === scope);
    }
    if (tags && tags.length) list = list.filter((m) => tags.includes(m.kind));
    return list;
  }

  snapshot() {
    return {
      projectRoot: this.projectRootStatus(),
      projects: this.state.projects,
      activeProjectId: this.state.activeProjectId,
      tasks: this.state.tasks.map((t) => this.taskSummary(t)),
      queue: this.state.queue,
      running: this.running,
      limit: this._limitActive() ? this.state.limit : null,
      rateLimit: this.state.rateLimit || null,
    };
  }

  // ------------------------------------------------------------ 데이터 초기화

  async waitIdle(ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (!this.running && ROLE_IDS.every((id) => !this.agents.isBusy(id))) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  }

  // what: { tasks, memory, outputs, usage } (기본 전부)
  async resetData(what = {}) {
    const w = { tasks: true, memory: true, outputs: true, usage: true, ...what };
    // 진행 중 작업을 모두 멈춘다
    for (const t of this.state.tasks) if (OPEN.has(t.status) && t.status !== 'waiting_approval') t.cancelRequested = true;
    this.state.queue = [];
    for (const id of ROLE_IDS) this.agents.stop(id, 'reset');
    await this.waitIdle();
    for (const t of this.state.tasks) {
      if (t.cancelRequested && OPEN.has(t.status)) {
        t.status = 'interrupted';
        t.decision = { reason: '데이터 초기화로 중단됨', at: new Date().toISOString() };
      }
      delete t.cancelRequested;
    }
    const cleared = [];
    if (w.tasks) {
      this.state.tasks = [];
      this.state.messages = [];
      this.state.inbox = {};
      this.state.counters.message = 0;
      this.store.clearEvents();
      cleared.push('업무 기록');
    }
    if (w.memory) {
      for (const id of ROLE_IDS) {
        const s = this.store.staff(id);
        delete s.sessionId;
        delete s.chatSessionId;
        delete s.sessions;
      }
      cleared.push('직원 기억');
    }
    if (w.outputs) {
      fs.rmSync(this.paths.shared, { recursive: true, force: true });
      fs.mkdirSync(this.paths.shared, { recursive: true });
      if (this.mode === 'live') {
        for (const id of ROLE_IDS) {
          const d = path.join(this.paths.roles, id, 'outputs');
          fs.rmSync(d, { recursive: true, force: true });
          fs.mkdirSync(d, { recursive: true });
        }
      }
      cleared.push('업무 산출물');
    }
    if (w.tasks && w.outputs) this.state.counters.task = 0;
    if (w.usage) {
      this.state.usage = {};
      cleared.push('사용량');
    }
    this.store.save();
    this._emit('reset', { cleared, mode: this.mode });
    return { cleared, mode: this.mode };
  }
}

module.exports = { Company, httpError, OPEN };
