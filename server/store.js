'use strict';
// 기록 저장소. state.json = 화이트보드(현재 상태), events.jsonl = 업무 일지(한 줄에 이벤트 1건).
// state.json은 임시 파일에 먼저 쓰고 바꿔치기해서, 쓰는 도중 꺼져도 깨지지 않게 한다.

const fs = require('fs');
const path = require('path');

const MESSAGE_KEEP = 500;

function emptyState() {
  return {
    version: 1,
    staff: {},        // roleId -> { sessions: { 업무키: { id, ctx, at } }, sessionId(마지막), chatSessionId, lastActiveAt }
    messages: [],     // 최근 쪽지 (전체는 events.jsonl)
    usage: {},        // 'YYYY-MM-DD' -> { tokens, costUsd, runs, byRole: { roleId: { tokens, costUsd, runs } } }
    projects: [],     // { id, name, refPath, deleted, createdAt }
    activeProjectId: null,
    tasks: [],        // company.js 참고
    queue: [],        // 진행 대기 업무 ID (앞에서부터 실행)
    inbox: {},        // roleId -> [받은 쪽지] (다음 실행 때 전달)
    vacation: {},     // roleId -> { since } 휴가 중인 직원 (데이터 초기화로 지우지 않음)
    staffRecords: { current: {}, list: {} }, // 재직 기록: 역할 → 기록 ID, 기록 ID → { role, name, …, firedAt }
    counters: { project: 0, task: 0, message: 0, staff: 0 },
  };
}

function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.stateFile = path.join(dir, 'state.json');
    this.eventsFile = path.join(dir, 'events.jsonl');
    fs.mkdirSync(dir, { recursive: true });
    this.state = this._load();
  }

  _load() {
    try {
      const s = { ...emptyState(), ...JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) };
      s.counters = { ...emptyState().counters, ...s.counters };
      return s;
    } catch (e) {
      if (e.code === 'ENOENT') return emptyState();
      // 깨진 파일은 지우지 않고 옆에 남겨둔 뒤 빈 상태로 시작한다.
      const broken = `${this.stateFile}.broken-${Date.now()}`;
      fs.renameSync(this.stateFile, broken);
      return emptyState();
    }
  }

  save() {
    const tmp = `${this.stateFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.stateFile);
  }

  appendEvent(event) {
    const line = { at: new Date().toISOString(), ...event };
    fs.appendFileSync(this.eventsFile, JSON.stringify(line) + '\n');
    return line;
  }

  nextId(kind, prefix) {
    const n = ++this.state.counters[kind];
    return `${prefix}-${String(n).padStart(4, '0')}`;
  }

  // 그날 쪽지를 events.jsonl에서 찾는다 (메신저 날짜 선택)
  messagesOn(day) {
    let text = '';
    try {
      text = fs.readFileSync(this.eventsFile, 'utf8');
    } catch {
      return [];
    }
    const out = [];
    for (const line of text.split('\n')) {
      if (!line.includes('"type":"message"')) continue;
      try {
        const ev = JSON.parse(line);
        if (ev.type === 'message' && today(new Date(ev.at)) === day) out.push(ev);
      } catch {}
    }
    return out;
  }

  // events.jsonl에서 조건에 맞는 최근 이벤트 (직원 활동 기록 탭)
  recentEvents(filter, limit = 100) {
    let text = '';
    try {
      text = fs.readFileSync(this.eventsFile, 'utf8');
    } catch {
      return [];
    }
    const out = [];
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      if (!lines[i]) continue;
      try {
        const ev = JSON.parse(lines[i]);
        if (filter(ev)) out.push(ev);
      } catch {}
    }
    return out.reverse();
  }

  clearEvents() {
    try {
      fs.writeFileSync(this.eventsFile, '');
    } catch {}
  }

  addMessage(msg) {
    msg = { id: this.nextId('message', 'M'), ...msg };
    const line = this.appendEvent({ type: 'message', ...msg });
    this.state.messages.push(line);
    if (this.state.messages.length > MESSAGE_KEEP) {
      this.state.messages.splice(0, this.state.messages.length - MESSAGE_KEEP);
    }
    this.save();
    return line;
  }

  staff(roleId) {
    if (!this.state.staff[roleId]) this.state.staff[roleId] = {};
    return this.state.staff[roleId];
  }

  addUsage(roleId, { tokens = 0, costUsd = 0 }) {
    const day = (this.state.usage[today()] ||= { tokens: 0, costUsd: 0, runs: 0, byRole: {} });
    const r = (day.byRole[roleId] ||= { tokens: 0, costUsd: 0, runs: 0 });
    for (const t of [day, r]) {
      t.tokens += tokens;
      t.costUsd += costUsd;
      t.runs += 1;
    }
    this.save();
  }
}

module.exports = { Store, emptyState, today };
