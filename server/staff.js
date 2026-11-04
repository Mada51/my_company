'use strict';
// 직원 관리 (SPEC §3.3): 자리 6개마다 재직 / 휴가 / 공석, 채용·해고·휴가, 직원 설정 값 검사.
// 재직 여부·직원 정보는 config.local.json(설정), 휴가는 state.json(state.vacation)에 둔다.

const { ROLE_IDS } = require('./config');

const FIXED = new Set(['pm']); // 총괄은 해고·휴가 불가
const PALETTE = ['#D9706A', '#CF7A50', '#A8862A', '#579970', '#3A9A90', '#4F94D4', '#8A7BD6', '#B06FC4', '#D46A92', '#6F86A6'];
const CHARACTERS = 12;
const GENDERS = ['여', '남'];

function err(code, message) {
  return Object.assign(new Error(message), { code });
}

function isEmployed(config, id) {
  const r = config.roles[id];
  return !!(r && r.employed !== false && r.name);
}

// 'employed' | 'vacation' | 'vacant'
function employment(config, state, id) {
  if (!isEmployed(config, id)) return 'vacant';
  if (state.vacation && state.vacation[id]) return 'vacation';
  return 'employed';
}

const employedIds = (config) => ROLE_IDS.filter((id) => isEmployed(config, id));

// 한 직원의 이름·성별·캐릭터·색·말투 메모를 검사한다. 이름은 재직 중인 다른 직원과 겹치면 안 된다.
function cleanProfile(config, id, p = {}, { nameRequired = false, others } = {}) {
  const out = {};
  if (p.name !== undefined || nameRequired) {
    const name = String(p.name || '').trim();
    if (!name) throw err(400, '이름을 입력할 것');
    if (/\s|@/.test(name) || name.length > 12) throw err(400, '이름은 띄어쓰기·@ 없이 12자 이내');
    const taken = (others || employedIds(config).filter((x) => x !== id).map((x) => config.roles[x].name));
    if (taken.includes(name)) throw err(400, `직원 이름이 겹침: ${name}`);
    const titles = ROLE_IDS.map((x) => config.roles[x].title);
    if (titles.includes(name)) throw err(400, `역할 이름과 같은 이름은 쓸 수 없음: ${name}`);
    out.name = name;
  }
  if (p.gender !== undefined) {
    if (!GENDERS.includes(p.gender)) throw err(400, '성별은 여 또는 남');
    out.gender = p.gender;
  }
  if (p.character !== undefined) {
    const n = Number(p.character);
    if (!Number.isInteger(n) || n < 0 || n >= CHARACTERS) throw err(400, `캐릭터는 0~${CHARACTERS - 1}`);
    out.character = n;
  }
  if (p.color !== undefined) {
    if (!PALETTE.includes(String(p.color).toUpperCase())) throw err(400, '이름표 색은 정해진 10색 중 하나');
    out.color = String(p.color).toUpperCase();
  }
  if (p.toneMemo !== undefined) out.toneMemo = String(p.toneMemo).trim().slice(0, 300);
  return out;
}

// 설정 화면의 직원 설정 저장: 재직 여부(employed)는 채용·해고로만 바꾼다
function cleanRolesPatch(config, roles = {}) {
  const out = {};
  const names = {};
  for (const id of employedIds(config)) names[id] = config.roles[id].name;
  for (const [id, p] of Object.entries(roles)) {
    if (!ROLE_IDS.includes(id)) throw err(400, `없는 역할: ${id}`);
    if (p && p.name !== undefined && isEmployed(config, id)) names[id] = String(p.name).trim();
  }
  for (const [id, p] of Object.entries(roles)) {
    const others = Object.entries(names).filter(([x]) => x !== id).map(([, n]) => n);
    const { employed, title, ...rest } = p || {};
    if (!isEmployed(config, id) && rest.name !== undefined) delete rest.name; // 공석 자리 이름은 채용 때 정한다
    out[id] = cleanProfile(config, id, rest, { others });
  }
  return out;
}

class Staff {
  // saveRoles(patch): config.local.json에 roles 부분을 저장하고 설정을 다시 읽는다
  // defaults(): config.json의 역할 기본값 (해고하면 그 자리의 인물 설정을 기본값으로 되돌린다)
  constructor({ getConfig, saveRoles, store, agents, company, defaults = () => ({}) }) {
    this.defaults = defaults;
    this.getConfig = getConfig;
    this.saveRoles = saveRoles;
    this.store = store;
    this.agents = agents;
    this.company = company;
  }

  get config() {
    return this.getConfig();
  }

  status(id) {
    return employment(this.config, this.store.state, id);
  }

  _check(id) {
    if (!ROLE_IDS.includes(id)) throw err(404, `없는 역할: ${id}`);
    return this.config.roles[id];
  }

  _busy(id) {
    const running = this.company.running;
    return this.agents.isBusy(id) || !!(running && running.role === id);
  }

  _label(id) {
    const r = this.config.roles[id];
    return `${r.title} ${r.name}`;
  }

  hire(id, profile = {}) {
    const r = this._check(id);
    if (isEmployed(this.config, id)) throw err(409, `${r.title} 자리에 이미 ${r.name}이(가) 있음`);
    const p = cleanProfile(this.config, id, profile, { nameRequired: true });
    this.agents.forget(id);
    delete this.store.state.inbox[id];
    delete (this.store.state.vacation ||= {})[id];
    this.store.save();
    this.saveRoles({ [id]: { ...p, employed: true } });
    this.company.msg('ceo', id, '메모', `채용: ${this._label(id)} 입사`);
    this.company.staffChanged(id);
    return this.agents.snapshot().find((s) => s.id === id);
  }

  fire(id) {
    const r = this._check(id);
    if (FIXED.has(id)) throw err(409, `${r.title}은 해고할 수 없음`);
    if (!isEmployed(this.config, id)) throw err(409, `${r.title} 자리는 이미 공석`);
    if (this._busy(id)) throw err(409, `${this._label(id)}은(는) 작업 중이라 해고할 수 없음`);
    const label = this._label(id);
    this.agents.forget(id);
    delete this.store.state.inbox[id];
    delete (this.store.state.vacation ||= {})[id];
    this.company.msg('ceo', id, '메모', `해고: ${label}`); // 해고 쪽지는 해고되는 직원의 기록으로 남긴다
    this.company.retireStaff(id);
    const def = this.defaults()[id] || {};
    const reset = {};
    for (const k of ['name', 'gender', 'character', 'color', 'toneMemo']) if (def[k] !== undefined) reset[k] = def[k];
    this.saveRoles({ [id]: { ...reset, employed: false } });
    this.company.staffChanged(id);
    return { ok: true };
  }

  leave(id) {
    const r = this._check(id);
    if (FIXED.has(id)) throw err(409, `${r.title}은 휴가를 보낼 수 없음`);
    const st = this.status(id);
    if (st === 'vacant') throw err(409, `${r.title} 자리는 공석`);
    if (st === 'vacation') throw err(409, `${this._label(id)}은(는) 이미 휴가 중`);
    if (this._busy(id)) throw err(409, `${this._label(id)}은(는) 작업 중이라 휴가를 보낼 수 없음`);
    (this.store.state.vacation ||= {})[id] = { since: new Date().toISOString() };
    this.store.save();
    this.company.msg('ceo', id, '메모', `휴가: ${this._label(id)} 휴가 시작`);
    this.company.staffChanged(id);
    return { ok: true };
  }

  comeBack(id) {
    this._check(id);
    if (this.status(id) !== 'vacation') throw err(409, `${this._label(id)}은(는) 휴가 중이 아님`);
    delete this.store.state.vacation[id];
    this.store.save();
    this.company.msg('ceo', id, '메모', `복귀: ${this._label(id)} 휴가 끝`);
    this.company.staffChanged(id);
    this.company.resumeAfterVacation(id);
    return { ok: true };
  }
}

module.exports = { Staff, employment, isEmployed, employedIds, cleanProfile, cleanRolesPatch, FIXED, PALETTE, CHARACTERS };
