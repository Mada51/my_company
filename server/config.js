'use strict';
// 설정 로딩: config.json(기본, git 추적) 위에 config.local.json(PC별, git 제외)을 덮어쓴다.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// 역할 자리 6개 고정. 디자인(designer)은 기본 공석 (SPEC §3.3)
const ROLE_IDS = ['pm', 'analyst', 'reviewer', 'developer', 'tester', 'designer'];

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error(`${path.basename(file)} 읽기 실패: ${e.message}`);
  }
}

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, over) {
  if (!isPlainObject(base) || !isPlainObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(base[k], v);
  return out;
}

function loadConfig(root = ROOT) {
  const base = readJson(path.join(root, 'config.json'), {});
  const local = readJson(path.join(root, 'config.local.json'), {});
  return deepMerge(base, local);
}

function paths(root, mode) {
  return {
    root,
    roles: path.join(root, 'roles'),
    // MOCK 산출물은 실제 산출물과 섞이지 않게 따로 둔다
    shared: mode === 'mock' ? path.join(root, 'data', 'mock', 'shared') : path.join(root, 'shared'),
    data: path.join(root, 'data', mode),
    logs: path.join(root, 'logs'),
    web: path.join(root, 'web'),
  };
}

module.exports = { ROOT, ROLE_IDS, loadConfig, deepMerge, paths, readJson };
