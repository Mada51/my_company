'use strict';
// 업무별 변경 기록: 개발 단계 앞뒤의 참고 경로를 git으로 비교해 바뀐 파일과 패치를 남기고, 되돌릴 수 있게 한다.
//  - 실제 index·HEAD·브랜치는 건드리지 않는다. 임시 index 파일에 지금 작업 폴더를 담아 tree를 만들어 비교한다
//    (그때 만든 blob·tree는 저장소 객체로 남지만 어느 커밋에도 들어가지 않아 git gc가 정리한다).
//  - 참고 경로가 저장소 일부(하위 폴더)면 그 폴더만 본다. .gitignore에 걸린 파일은 보지 않는다.
//  - git 저장소가 아니거나 git이 없으면 기록하지 않는다 (available: false).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PATCH_SHOW_MAX = 60 * 1024;
const FILES_MAX = 200;

function git(cwd, args, { env, input } = {}) {
  return execFileSync('git', args, {
    cwd, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...env },
  });
}

const errText = (e) => (e.code === 'ENOENT' ? 'git을 찾을 수 없음' : String(e.stderr || e.message).trim().split('\n')[0]);

// 참고 경로가 들어 있는 저장소 최상위와, 그 안에서 볼 범위(상대 경로, 최상위면 '.')
function locate(refPath) {
  if (!refPath) return { available: false, reason: '참고 경로가 없음' };
  try {
    const root = git(refPath, ['rev-parse', '--show-toplevel']).trim();
    const scope = path.relative(fs.realpathSync(root), fs.realpathSync(refPath)).split(path.sep).join('/') || '.';
    return { available: true, root, scope };
  } catch (e) {
    const why = errText(e);
    return { available: false, reason: /not a git repository/i.test(why) ? '참고 경로가 git 저장소가 아님' : why };
  }
}

// 지금 작업 폴더(범위 안)를 tree 객체로 만든다
function snapshot(loc) {
  const tmp = path.join(os.tmpdir(), `company-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    // 진짜 index를 복사해 쓰면 바뀌지 않은 파일은 다시 읽지 않아 빠르다
    const real = path.resolve(loc.root, git(loc.root, ['rev-parse', '--git-path', 'index']).trim());
    if (fs.existsSync(real)) fs.copyFileSync(real, tmp);
    const env = { GIT_INDEX_FILE: tmp };
    git(loc.root, ['add', '-A', '--', loc.scope], { env });
    return git(loc.root, ['write-tree'], { env }).trim();
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// 개발 단계 전: 비교 기준을 잡는다
function begin(refPath) {
  const loc = locate(refPath);
  if (!loc.available) return loc;
  try {
    return { ...loc, before: snapshot(loc), after: null, files: [], at: new Date().toISOString() };
  } catch (e) {
    return { available: false, reason: `변경 기록 준비 실패: ${errText(e)}` };
  }
}

// 개발 단계 후(또는 업무가 끝날 때): 기준과 비교해 바뀐 파일과 패치를 남긴다
function record(ch, patchFile) {
  if (!ch || !ch.available || !ch.before) return ch;
  try {
    const after = snapshot(ch);
    const range = [ch.before, after, '--', ch.scope];
    const names = git(ch.root, ['diff', '--name-status', '--no-renames', '-z', ...range]).split('\0').filter(Boolean);
    const files = [];
    for (let i = 0; i + 1 < names.length; i += 2) files.push({ status: names[i], path: names[i + 1] });
    const patch = files.length ? git(ch.root, ['diff', '--binary', '--no-color', '--no-ext-diff', '--no-renames', ...range]) : '';
    fs.mkdirSync(path.dirname(patchFile), { recursive: true });
    if (patch) fs.writeFileSync(patchFile, patch);
    else fs.rmSync(patchFile, { force: true });
    return { ...ch, after, files: files.slice(0, FILES_MAX), count: files.length, error: null, recordedAt: new Date().toISOString() };
  } catch (e) {
    return { ...ch, error: `변경 기록 실패: ${errText(e)}` };
  }
}

// 되돌리기: 패치를 거꾸로 적용한다. 그 뒤에 같은 곳이 또 바뀌었으면 아무것도 바꾸지 않고 거부한다
function revert(ch, patchFile) {
  if (!ch || !ch.available || !ch.count) return { ok: false, reason: '되돌릴 변경이 없음' };
  if (!fs.existsSync(patchFile)) return { ok: false, reason: '패치 파일이 없음' };
  const args = ['apply', '-R', '--binary', '--whitespace=nowarn'];
  try {
    git(ch.root, [...args, '--check', patchFile]);
  } catch (e) {
    return { ok: false, reason: `그 뒤에 바뀐 내용과 겹쳐 되돌릴 수 없음 (${errText(e)})` };
  }
  try {
    git(ch.root, [...args, patchFile]);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: `되돌리기 실패: ${errText(e)}` };
  }
}

// 화면용 패치 내용 (길면 자름)
function readPatch(patchFile) {
  try {
    const s = fs.readFileSync(patchFile, 'utf8');
    return s.length > PATCH_SHOW_MAX ? `${s.slice(0, PATCH_SHOW_MAX)}\n… (이하 생략, 전체는 패치 파일에)` : s;
  } catch {
    return '';
  }
}

module.exports = { locate, begin, record, revert, readPatch };
