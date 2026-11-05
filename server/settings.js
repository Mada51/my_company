'use strict';
// PC별 설정 저장: config.local.json (git 제외). 다른 PC로 폴더를 복사해도 그 PC 설정을 덮어쓰지 않는다.
// 화면의 설정 창(6페이지)에서 페이지마다 저장한다. 저장하면 다음 작업부터 바로 적용(서버 재시작 불필요).

const fs = require('fs');
const path = require('path');
const { readJson, deepMerge } = require('./config');

// 화면에서 바꿀 수 있는 항목만 받는다
const ALLOWED = new Set([
  'projectRoot', 'claudeBin', 'companyName', 'ceoName', 'roles', 'models', 'chatModel',
  'maxSteps', 'testRetries', 'funLLM', 'ui', 'accounts', 'activeAccount', 'sessionPerTask', 'maxContextK',
  'dailyLimit',
]);
const UI_KEYS = { idleDelaySec: [5, 600], defaultZoom: [0.5, 3] };
const SPEEDS = ['slow', 'normal', 'fast'];

const bad = (msg) => Object.assign(new Error(msg), { code: 400 });

function intIn(v, lo, hi, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${name}은(는) ${lo}~${hi} 사이 정수`);
  return n;
}

function model(v, name) {
  const m = String(v || '').trim();
  if (!/^[a-z0-9][a-z0-9.\-\[\]]{1,60}$/i.test(m)) throw bad(`${name} 모델 이름 형식 오류: ${v}`);
  return m;
}

function validate(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!ALLOWED.has(k)) throw Object.assign(new Error(`바꿀 수 없는 설정: ${k}`), { code: 400 });
    out[k] = v;
  }
  if ('projectRoot' in out && out.projectRoot) out.projectRoot = path.resolve(String(out.projectRoot));
  if ('testRetries' in out) out.testRetries = intIn(out.testRetries, 0, 20, '테스트 되돌림 횟수');
  for (const k of ['companyName', 'ceoName']) {
    if (k in out) {
      out[k] = String(out[k] || '').trim();
      if (!out[k] || out[k].length > 30) throw bad(`${k === 'companyName' ? '회사' : '대표'} 이름은 1~30자`);
    }
  }
  if ('claudeBin' in out) out.claudeBin = String(out.claudeBin || '').trim() || 'claude';
  if ('chatModel' in out) out.chatModel = model(out.chatModel, '사적 대화');
  if ('models' in out) {
    out.models = Object.fromEntries(Object.entries(out.models || {}).map(([id, m]) => [id, model(m, id)]));
  }
  if ('maxSteps' in out) {
    const m = {};
    if (out.maxSteps.task !== undefined) m.task = intIn(out.maxSteps.task, 1, 200, '업무 최대 단계 수');
    if (out.maxSteps.quick !== undefined) m.quick = intIn(out.maxSteps.quick, 1, 200, '빠른 작업 최대 단계 수');
    out.maxSteps = m;
  }
  if ('funLLM' in out) out.funLLM = !!out.funLLM;
  // 하루 사용 상한: 0이면 끔. 금액은 Claude Code가 알려주는 API 요금 기준(구독 계정은 추정치)
  if ('dailyLimit' in out) {
    const d = out.dailyLimit || {};
    const cost = Number(d.costUsd || 0);
    if (!Number.isFinite(cost) || cost < 0 || cost > 10000) throw bad('하루 사용 상한 금액은 0~10000 달러');
    out.dailyLimit = { tokens: intIn(d.tokens || 0, 0, 1e9, '하루 사용 상한 토큰'), costUsd: Math.round(cost * 100) / 100 };
  }
  if ('sessionPerTask' in out) out.sessionPerTask = !!out.sessionPerTask;
  if ('maxContextK' in out) out.maxContextK = intIn(out.maxContextK, 20, 800, '대화 길이 한도(k 토큰)');
  if ('ui' in out) {
    const u = {};
    for (const [k, v] of Object.entries(out.ui || {})) {
      if (['messengerCollapsed', 'notifySound', 'notifyDesktop', 'voiceInput'].includes(k)) u[k] = !!v;
      else if (k === 'bubbleSpeed') {
        if (!SPEEDS.includes(v)) throw bad('말풍선 넘김 속도는 slow / normal / fast');
        u[k] = v;
      } else if (UI_KEYS[k]) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < UI_KEYS[k][0] || n > UI_KEYS[k][1]) throw bad(`${k}은(는) ${UI_KEYS[k][0]}~${UI_KEYS[k][1]}`);
        u[k] = n;
      } else throw bad(`없는 UI 설정: ${k}`);
    }
    out.ui = u;
  }
  return out;
}

function saveLocal(root, patch) {
  const file = path.join(root, 'config.local.json');
  const next = deepMerge(readJson(file, {}), validate(patch));
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return next;
}

// 경로 확인: 하위 폴더 목록 (숨김 폴더 제외)
function listDirs(dir) {
  const abs = path.resolve(String(dir || ''));
  let entries;
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true });
  } catch (e) {
    throw Object.assign(new Error(`폴더를 열 수 없음: ${abs}`), { code: 400 });
  }
  return {
    path: abs,
    dirs: entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort().slice(0, 300),
  };
}

module.exports = { saveLocal, listDirs, ALLOWED };
