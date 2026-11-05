'use strict';
// 직원(역할) 관리: 역할별 실행 상태, 세션 ID, 사용량을 들고 러너를 호출한다.
// 업무 흐름(쪽지, 승인, 되돌림)은 company.js가 이 위에서 처리한다.

const path = require('path');
const { EventEmitter } = require('events');
const { ROLE_IDS } = require('./config');
const { employment, vacationState } = require('./staff');

const TOOL_KINDS = new Set(['read', 'edit', 'command', 'tool', 'blocked']);
const KEEP_SESSIONS = 6; // 직원마다 보관하는 업무 대화 수 (최근 것부터)

class Agents extends EventEmitter {
  constructor({ config, store, runner, paths, mode }) {
    super();
    this.config = config;
    this.store = store;
    this.runner = runner;
    this.paths = paths;
    this.mode = mode;
    this.live = {}; // roleId -> { status, activity: [], run, startedAt, waiting, lock }
    for (const id of ROLE_IDS) {
      this.live[id] = { status: 'idle', activity: [], run: null, startedAt: null, waiting: 0, lock: Promise.resolve() };
    }
  }

  setConfig(config) {
    this.config = config;
  }

  snapshot() {
    return ROLE_IDS.map((id) => {
      const r = this.config.roles[id];
      const l = this.live[id];
      const s = this.store.staff(id);
      const vac = (this.store.state.vacation || {})[id];
      // 마지막으로 쓴 업무 대화의 길이 (대시보드 대화 길이 게이지)
      const last = Object.entries(s.sessions || {}).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at)))[0];
      return {
        id, title: r.title, name: r.name, color: r.color, gender: r.gender || null, character: r.character ?? 0,
        toneMemo: r.toneMemo || '', employment: this.employment(id), vacationSince: vac ? vac.since : null,
        vacationState: vacationState(this.store.state, id),
        // 최근 작업 = 실제 도구 호출 3개 (대시보드 직원 카드), 생각은 따로
        status: l.status, activity: l.activity.filter((a) => TOOL_KINDS.has(a.kind)).slice(-3),
        lastThought: (l.activity.filter((a) => a.kind === 'thinking').pop() || {}).text || null, startedAt: l.startedAt,
        model: this.config.models[id], sessionId: s.sessionId || null,
        chatSessionId: s.chatSessionId || null, lastActiveAt: s.lastActiveAt || null,
        inbox: (this.store.state.inbox[id] || []).length,
        ctx: last ? { key: last[0], tokens: last[1].ctx || 0, at: last[1].at } : null,
      };
    });
  }

  // 'employed' | 'vacation' | 'vacant'
  employment(id) {
    return employment(this.config, this.store.state, id);
  }

  _emit(type, data) {
    const ev = this.store.appendEvent({ type, ...data });
    this.emit('event', ev);
    return ev;
  }

  _setStatus(id, status) {
    this.live[id].status = status;
    this.emit('event', { type: 'status', role: id, status, at: new Date().toISOString() });
  }

  isBusy(id) {
    const l = this.live[id];
    return !!l.run || l.waiting > 0;
  }

  // 한 역할에게 한 번 실행을 맡긴다. 같은 역할은 한 번에 하나씩만 실행한다.
  // opts: { chat: 사적 대화, quick: 빠른 작업, refPath: 참고 경로, tools: 도구 목록 덮어쓰기,
  //         wait: 작업 중이면 기다렸다가 실행(없으면 바로 오류), mockReply, extraDirs,
  //         sessionKey: 업무 대화 구분 (업무 ID, 'quick' 등). 업무마다 대화를 따로 둔다,
  //         taskId: 활동 기록에 남길 업무 ID (다시보기) }
  async ask(id, prompt, opts = {}) {
    if (!ROLE_IDS.includes(id)) throw new Error(`없는 역할: ${id}`);
    const emp = this.employment(id);
    if (emp !== 'employed') {
      const r = this.config.roles[id];
      throw Object.assign(new Error(emp === 'vacant' ? `${r.title} 자리가 비어 있음` : `${r.title} ${r.name} 휴가 중`), { code: 409 });
    }
    const l = this.live[id];
    if (this.isBusy(id) && !opts.wait) throw new Error(`${id} 는 이미 작업 중`);
    const prev = l.lock;
    let release;
    l.lock = new Promise((r) => (release = r));
    l.waiting++;
    try {
      await prev;
    } finally {
      l.waiting--;
    }
    try {
      return await this._run(id, prompt, opts);
    } finally {
      release();
    }
  }

  // 토큰 절약 (참고 저장소 v0.7.0):
  //  - 업무마다 대화를 따로 두고 최근 KEEP_SESSIONS개만 보관한다. 다른 업무의 긴 대화를 다시 읽지 않는다.
  //  - 직전 호출이 읽은 대화 길이가 한도(maxContextK)를 넘으면 새 대화로 시작한다.
  //  설정 sessionPerTask=false면 예전처럼 직원당 대화 하나를 이어 쓴다(길이 한도는 적용).
  _sessionKey(opts) {
    return this.config.sessionPerTask === false ? 'all' : String(opts.sessionKey || 'quick');
  }

  _pickSession(id, staff, key) {
    const s = (staff.sessions ||= {})[key];
    if (!s) return null;
    const limit = (Number(this.config.maxContextK) || 150) * 1000;
    if (s.ctx > limit) {
      delete staff.sessions[key];
      this._emit('session_reset', { role: id, key, reason: 'overflow', ctx: s.ctx, limit });
      return null;
    }
    return s.id;
  }

  _keepSession(staff, key, res) {
    const all = (staff.sessions ||= {});
    all[key] = { id: res.sessionId, ctx: res.ctx || 0, at: new Date().toISOString() };
    const old = Object.keys(all).sort((a, b) => String(all[b].at).localeCompare(String(all[a].at))).slice(KEEP_SESSIONS);
    for (const k of old) delete all[k];
    staff.sessionId = res.sessionId; // 화면 표시용: 마지막으로 쓴 업무 대화
  }

  async _run(id, prompt, opts) {
    const staff = this.store.staff(id);
    const chat = !!opts.chat;
    const key = chat ? null : this._sessionKey(opts);
    const sessionId = chat ? staff.chatSessionId : this._pickSession(id, staff, key);
    const res = await this._once(id, prompt, opts, sessionId);
    if (!res.sessionMissing) return res;
    // 이어갈 대화를 찾지 못함(계정을 바꿨거나 기록이 지워짐) → 새 대화로 한 번 더
    if (chat) delete staff.chatSessionId;
    else delete staff.sessions[key];
    this._emit('session_reset', { role: id, key: key || 'chat', reason: 'missing', sessionId });
    return this._once(id, prompt, opts, null);
  }

  async _once(id, prompt, opts, sessionId) {
    const staff = this.store.staff(id);
    const chat = !!opts.chat;
    const addDirs = [this.paths.shared, ...(opts.extraDirs || [])];
    if (opts.refPath) addDirs.push(opts.refPath);

    const run = this.runner.start({
      prompt,
      cwd: path.join(this.paths.roles, id),
      model: chat ? this.config.chatModel : this.config.models[id],
      sessionId,
      addDirs: chat ? (opts.extraDirs || []) : addDirs,
      tools: opts.tools || (chat ? [] : this.config.agentTools),
      maxSteps: chat ? (opts.tools ? 3 : 1) : (opts.quick ? this.config.maxSteps.quick : this.config.maxSteps.task),
      mockReply: opts.mockReply,
    });

    // 업무 다시보기용: 업무 실행의 활동 기록에 업무 ID를 남긴다
    const tag = opts.taskId ? { taskId: opts.taskId } : {};
    const l = this.live[id];
    l.run = run;
    l.startedAt = new Date().toISOString();
    l.activity = [];
    this._setStatus(id, chat ? 'chatting' : 'thinking');

    run.on('activity', (a) => {
      const item = { ...a, at: new Date().toISOString() };
      l.activity.push(item);
      if (l.activity.length > 20) l.activity.shift();
      if (a.kind === 'read' || a.kind === 'edit' || a.kind === 'command') this._setStatus(id, 'working');
      else if (a.kind === 'thinking' && !chat) this._setStatus(id, 'thinking');
      this._emit(a.kind === 'blocked' ? 'guard_block' : 'activity', { role: id, ...tag, ...item });
    });

    const res = await run.done;
    l.run = null;
    l.startedAt = null;

    if (res.sessionId && !res.sessionMissing) {
      if (chat) staff.chatSessionId = res.sessionId;
      else this._keepSession(staff, this._sessionKey(opts), res);
    }
    staff.lastActiveAt = new Date().toISOString();
    this.store.addUsage(id, { tokens: res.tokens, costUsd: res.costUsd });
    // 마지막으로 받은 사용 한도 정보 (헤더 표시, 한도 대기 판단용)
    if (res.rateLimit) this.store.state.rateLimit = res.rateLimit;
    // 이어갈 대화가 없어 새 대화로 다시 할 실행, 사용 한도에 걸린 실행은 직원 오류로 보이지 않게 한다
    this._setStatus(id, res.error && !res.stopped && !res.sessionMissing && !res.limited ? 'error' : 'idle');
    this._emit('run_done', {
      role: id, ...tag, chat, ok: res.ok, mock: res.mock, model: res.model, sessionId: res.sessionId, ctx: res.ctx || 0,
      tokens: res.tokens, costUsd: res.costUsd, usageEstimated: !!res.usageEstimated, steps: res.steps, stopped: res.stopped,
      error: res.error, text: res.text, retrying: !!res.sessionMissing,
      limited: !!res.limited, limitResetAt: res.limitResetAt || null,
    });
    return res;
  }

  // 놀이 대사용 한 번짜리 실행: 세션·도구 없이 사적 대화 모델로. 직원 상태와 기억에 영향 없음.
  async oneShot(prompt, { mockReply } = {}) {
    const run = this.runner.start({
      prompt,
      cwd: this.paths.data,
      model: this.config.chatModel,
      tools: [],
      maxSteps: 1,
      ephemeral: true,
      mockReply,
    });
    const res = await run.done;
    this.store.addUsage('fun', { tokens: res.tokens, costUsd: res.costUsd });
    return res;
  }

  stop(id, reason = 'stop') {
    const run = this.live[id] && this.live[id].run;
    if (run) run.stop(reason);
    return !!run;
  }

  stopAll() {
    for (const id of ROLE_IDS) this.stop(id);
  }

  resetMemory(id) {
    if (this.isBusy(id)) return false;
    this.forget(id);
    return true;
  }

  // 기억(업무·사적 대화 세션)을 지운다. 채용·해고 때도 쓴다
  forget(id) {
    const s = this.store.staff(id);
    delete s.sessionId;
    delete s.chatSessionId;
    delete s.sessions;
    this.store.save();
    this._emit('memory_reset', { role: id });
  }

  // 전체 기억 초기화: 작업 중인 직원은 건너뛰고 누가 빠졌는지 돌려준다
  resetAllMemory() {
    const skipped = [];
    for (const id of ROLE_IDS) if (!this.resetMemory(id)) skipped.push(id);
    return { skipped };
  }
}

module.exports = { Agents };
