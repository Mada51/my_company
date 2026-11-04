'use strict';
// 직원(역할) 관리: 역할별 실행 상태, 세션 ID, 사용량을 들고 러너를 호출한다.
// 업무 흐름(쪽지, 승인, 되돌림)은 company.js가 이 위에서 처리한다.

const path = require('path');
const { EventEmitter } = require('events');
const { ROLE_IDS } = require('./config');
const { employment } = require('./staff');

const TOOL_KINDS = new Set(['read', 'edit', 'command', 'tool', 'blocked']);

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
      return {
        id, title: r.title, name: r.name, color: r.color, gender: r.gender || null, character: r.character ?? 0,
        toneMemo: r.toneMemo || '', employment: this.employment(id), vacationSince: vac ? vac.since : null,
        // 최근 작업 = 실제 도구 호출 3개 (대시보드 직원 카드), 생각은 따로
        status: l.status, activity: l.activity.filter((a) => TOOL_KINDS.has(a.kind)).slice(-3),
        lastThought: (l.activity.filter((a) => a.kind === 'thinking').pop() || {}).text || null, startedAt: l.startedAt,
        model: this.config.models[id], sessionId: s.sessionId || null,
        chatSessionId: s.chatSessionId || null, lastActiveAt: s.lastActiveAt || null,
        inbox: (this.store.state.inbox[id] || []).length,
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
  //         wait: 작업 중이면 기다렸다가 실행(없으면 바로 오류), mockReply, extraDirs }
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

  async _run(id, prompt, opts) {
    const staff = this.store.staff(id);
    const chat = !!opts.chat;
    const addDirs = [this.paths.shared, ...(opts.extraDirs || [])];
    if (opts.refPath) addDirs.push(opts.refPath);

    const run = this.runner.start({
      prompt,
      cwd: path.join(this.paths.roles, id),
      model: chat ? this.config.chatModel : this.config.models[id],
      sessionId: chat ? staff.chatSessionId : staff.sessionId,
      addDirs: chat ? (opts.extraDirs || []) : addDirs,
      tools: opts.tools || (chat ? [] : this.config.agentTools),
      maxSteps: chat ? (opts.tools ? 3 : 1) : (opts.quick ? this.config.maxSteps.quick : this.config.maxSteps.task),
      mockReply: opts.mockReply,
    });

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
      this._emit(a.kind === 'blocked' ? 'guard_block' : 'activity', { role: id, ...item });
    });

    const res = await run.done;
    l.run = null;
    l.startedAt = null;

    if (res.sessionId) {
      if (chat) staff.chatSessionId = res.sessionId;
      else staff.sessionId = res.sessionId;
    }
    staff.lastActiveAt = new Date().toISOString();
    this.store.addUsage(id, { tokens: res.tokens, costUsd: res.costUsd });
    this._setStatus(id, res.error && !res.stopped ? 'error' : 'idle');
    this._emit('run_done', {
      role: id, chat, ok: res.ok, mock: res.mock, model: res.model, sessionId: res.sessionId,
      tokens: res.tokens, costUsd: res.costUsd, usageEstimated: !!res.usageEstimated, steps: res.steps, stopped: res.stopped,
      error: res.error, text: res.text,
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
