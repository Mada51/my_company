'use strict';
// git 허용/차단 규칙. 훅(server/hooks/guard.js)과 서버(화면 경고)가 같이 쓴다.
// 원칙: 조회는 자유, 쓰기는 대표가 직접.
//  - 이어 쓴 명령(a && b; c | d)은 하나씩 따로 검사하고, 하나라도 걸리면 전체 차단
//  - cmd /c, bash -c, $(...) 같은 감싼 명령도 안쪽까지 검사
//  - gh, .git 폴더 수정, 결과를 파일로 쓰는 옵션, -c 설정 바꿔치기는 차단

const path = require('path');

const READ_ONLY = new Set([
  'status', 'log', 'diff', 'show', 'blame', 'ls-files', 'ls-tree', 'grep', 'shortlog',
  'describe', 'rev-parse', 'rev-list', 'cat-file', 'show-ref', 'for-each-ref',
  'count-objects', 'whatchanged', 'name-rev', 'merge-base', 'check-ignore', 'var',
  'version', 'help',
]);

// 서브커맨드 앞에 와도 되는 git 전역 옵션 (값을 받는 것은 true)
const GLOBAL_OPTS = {
  '-C': true, '--git-dir': true, '--work-tree': true,
  '--no-pager': false, '-P': false, '--no-replace-objects': false,
  '--literal-pathspecs': false, '--no-optional-locks': false, '--version': false, '--help': false,
};

const GIT_DIR_RE = /(^|[\/\\])\.git([\/\\]|$)/;

const FILE_WRITERS = new Set([
  'rm', 'rmdir', 'mv', 'cp', 'touch', 'tee', 'truncate', 'chmod', 'chown', 'ln', 'dd',
  'install', 'mkdir', 'unlink', 'shred', 'sed', 'perl',
  'del', 'erase', 'rd', 'move', 'copy', 'ren', 'rename',
  'remove-item', 'set-content', 'add-content', 'out-file', 'new-item', 'move-item', 'copy-item',
]);

const WRAPPERS = new Set(['sudo', 'command', 'exec', 'nohup', 'time', 'nice', 'builtin', 'noglob']);

// ---------------------------------------------------------------- 셸 토큰 분리

// 명령 문자열을 세그먼트(토큰 배열) 목록으로 나눈다. $(...)와 `...` 안쪽은 따로 모아 재귀 검사한다.
function splitCommand(cmd) {
  const segments = [];
  const nested = [];
  let tokens = [];
  let cur = '';
  let has = false; // 빈 문자열 인자('')도 토큰으로 남기기 위함
  const push = () => {
    if (has) tokens.push(cur);
    cur = '';
    has = false;
  };
  const endSegment = () => {
    push();
    if (tokens.length) segments.push(tokens);
    tokens = [];
  };

  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === '\\' && i + 1 < cmd.length) {
      cur += cmd[++i];
      has = true;
    } else if (c === "'") {
      const j = cmd.indexOf("'", i + 1);
      const end = j === -1 ? cmd.length : j;
      cur += cmd.slice(i + 1, end);
      has = true;
      i = end;
    } else if (c === '"') {
      i++;
      has = true;
      while (i < cmd.length && cmd[i] !== '"') {
        if (cmd[i] === '\\' && i + 1 < cmd.length) {
          cur += cmd[++i];
        } else if (cmd[i] === '$' && cmd[i + 1] === '(') {
          const { inner, end } = readParens(cmd, i + 1);
          nested.push(inner);
          cur += '$()';
          i = end;
        } else if (cmd[i] === '`') {
          const j = cmd.indexOf('`', i + 1);
          const end = j === -1 ? cmd.length : j;
          nested.push(cmd.slice(i + 1, end));
          i = end;
        } else {
          cur += cmd[i];
        }
        i++;
      }
    } else if (c === '$' && cmd[i + 1] === '(') {
      const { inner, end } = readParens(cmd, i + 1);
      nested.push(inner);
      cur += '$()';
      has = true;
      i = end;
    } else if (c === '`') {
      const j = cmd.indexOf('`', i + 1);
      const end = j === -1 ? cmd.length : j;
      nested.push(cmd.slice(i + 1, end));
      i = end;
    } else if (c === '(' || c === ')' || c === '{' && !has || c === '}' && !has) {
      endSegment();
    } else if (c === ';' || c === '\n' || c === '\r' || c === '|' || c === '&') {
      // 2>&1, >&2 같은 리다이렉트의 &는 연산자가 아님
      if (c === '&' && (cmd[i - 1] === '>' || cmd[i - 1] === '<')) {
        cur += c;
        has = true;
        continue;
      }
      endSegment();
      if ((c === '|' || c === '&') && cmd[i + 1] === c) i++;
    } else if (c === '>' || c === '<') {
      // 리다이렉트는 별도 토큰으로: "2>" ">>" ">|"
      let op = c;
      if (/^\d+$/.test(cur)) {
        op = cur + op;
        cur = '';
        has = false;
      } else {
        push();
      }
      while (cmd[i + 1] === '>' || cmd[i + 1] === '|' && op.endsWith('>')) op += cmd[++i];
      tokens.push(op);
    } else if (c === ' ' || c === '\t') {
      push();
    } else {
      cur += c;
      has = true;
    }
  }
  endSegment();
  return { segments, nested };
}

function readParens(cmd, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < cmd.length; i++) {
    if (cmd[i] === '(') depth++;
    else if (cmd[i] === ')' && --depth === 0) return { inner: cmd.slice(openIdx + 1, i), end: i };
  }
  return { inner: cmd.slice(openIdx + 1), end: cmd.length };
}

function baseName(tok) {
  return path.basename(tok.replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
}

// ---------------------------------------------------------------- 판정

function block(reason, command) {
  return { ok: false, reason, command };
}

const OK = { ok: true };

function checkCommand(cmd, depth = 0) {
  if (typeof cmd !== 'string' || !cmd.trim()) return OK;
  if (depth > 5) return block('명령이 너무 깊게 감싸져 있어 검사할 수 없음', cmd);
  const { segments, nested } = splitCommand(cmd);
  for (const inner of nested) {
    const r = checkCommand(inner, depth + 1);
    if (!r.ok) return r;
  }
  for (const seg of segments) {
    const r = checkSegment(seg, depth);
    if (!r.ok) return r;
  }
  return OK;
}

function checkSegment(tokens, depth) {
  const raw = tokens.join(' ');
  const redirect = checkRedirects(tokens);
  if (!redirect.ok) return { ...redirect, command: raw };

  let t = stripRedirectTargets(tokens);

  // 앞에 붙은 환경 변수 대입, 감싸는 명령 벗기기
  for (;;) {
    while (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) t = t.slice(1);
    if (!t.length) return OK;
    const name = baseName(t[0]);
    if (WRAPPERS.has(name)) {
      t = t.slice(1);
      while (t.length && t[0].startsWith('-')) t = t.slice(1);
      continue;
    }
    if (name === 'env') {
      t = t.slice(1);
      while (t.length && (t[0].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0]))) t = t.slice(1);
      continue;
    }
    if (name === 'xargs') {
      t = t.slice(1);
      while (t.length && t[0].startsWith('-')) t = t.slice(1);
      continue;
    }
    if (name === 'timeout') {
      t = t.slice(1);
      while (t.length && t[0].startsWith('-')) t = t.slice(1);
      t = t.slice(1); // 시간 값
      continue;
    }
    break;
  }
  if (!t.length) return OK;

  const name = baseName(t[0]);
  const args = t.slice(1);

  // 다른 셸로 감싼 명령은 안쪽 문자열을 다시 검사
  if (name === 'cmd') {
    const i = args.findIndex((a) => /^\/[ck]$/i.test(a));
    if (i !== -1) return checkCommand(args.slice(i + 1).join(' '), depth + 1);
    return OK;
  }
  if (['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish'].includes(name)) {
    const i = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
    if (i !== -1 && args[i + 1] !== undefined) return checkCommand(args[i + 1], depth + 1);
    return OK;
  }
  if (name === 'powershell' || name === 'pwsh') {
    const i = args.findIndex((a) => /^-(c|command)$/i.test(a));
    if (i !== -1) return checkCommand(args.slice(i + 1).join(' '), depth + 1);
    return OK;
  }
  if (name === 'eval') return checkCommand(args.join(' '), depth + 1);

  if (name === 'gh') return block('gh 명령은 사용할 수 없음. GitHub 작업은 대표가 직접 함.', raw);
  if (name === 'git') {
    const r = checkGitArgs(args);
    return r.ok ? r : { ...r, command: raw };
  }
  if (FILE_WRITERS.has(name)) {
    const r = checkGitDirWrite(name, args);
    return r.ok ? r : { ...r, command: raw };
  }
  return OK;
}

function isRedirectToken(tok) {
  return /^\d*(>>?|>\||<)&?$/.test(tok);
}

// 리다이렉트 기호와 그 대상 파일을 토큰 목록에서 뺀다.
function stripRedirectTargets(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (isRedirectToken(tokens[i])) {
      if (!tokens[i].endsWith('&')) i++;
      continue;
    }
    out.push(tokens[i]);
  }
  return out;
}

function checkRedirects(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!isRedirectToken(tok) || tok.startsWith('<') || tok.endsWith('&')) continue;
    const target = tokens[i + 1] || '';
    if (GIT_DIR_RE.test(target)) return block('.git 폴더는 수정 금지임.');
  }
  return OK;
}

function checkGitDirWrite(name, args) {
  const files = args.filter((a) => !a.startsWith('-'));
  let targets = files;
  if (name === 'cp' || name === 'install' || name === 'copy' || name === 'copy-item' || name === 'ln') {
    targets = files.slice(-1);
  } else if (name === 'sed' || name === 'perl') {
    if (!args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) return OK;
  }
  if (targets.some((f) => GIT_DIR_RE.test(f))) return block('.git 폴더는 수정 금지임.');
  return OK;
}

function optName(a) {
  const eq = a.indexOf('=');
  return eq === -1 ? a : a.slice(0, eq);
}

function checkGitArgs(args) {
  let i = 0;
  // 전역 옵션
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    const n = optName(a);
    if (n === '-c' || n === '--config-env' || a.startsWith('-c')) {
      return block('git -c 로 설정을 바꿔치기하는 것은 금지임.');
    }
    if (n === '--exec-path' && a.includes('=')) return block('git --exec-path 변경은 금지임.');
    if (!(n in GLOBAL_OPTS)) return block(`git 전역 옵션 ${n} 은 허용되지 않음.`);
    i += GLOBAL_OPTS[n] && !a.includes('=') ? 2 : 1;
  }
  const sub = args[i];
  if (sub === undefined) return OK; // `git`, `git --version`
  const rest = args.slice(i + 1);

  if (rest.some((a) => optName(a) === '--output')) {
    return block('결과를 파일로 쓰는 --output 옵션은 금지임.');
  }

  const writeMsg = `git ${sub} 은(는) 쓰기 명령이라 차단됨. 조회(status, log, diff, show, blame 등)만 가능. 쓰기는 대표가 직접 함.`;

  if (READ_ONLY.has(sub)) {
    if (sub === 'grep' && rest.some((a) => /^(-O|--open-files-in-pager)/.test(a))) {
      return block('git grep -O 는 외부 프로그램을 실행하므로 금지임.');
    }
    return OK;
  }

  switch (sub) {
    case 'reflog':
      return rest.length === 0 || rest[0] === 'show' || rest[0].startsWith('-') ? OK : block(writeMsg);
    case 'stash':
      return rest[0] === 'list' || rest[0] === 'show' ? OK : block(writeMsg);
    case 'branch':
      return checkListing(rest, {
        listFlags: ['-a', '--all', '-r', '--remotes', '-l', '--list', '--show-current', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at'],
        valueFlags: ['--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format', '--color', '--column', '--abbrev'],
        safeFlags: ['-v', '-vv', '--verbose', '-i', '--ignore-case', '--no-color', '--no-column', '-q', '--quiet', '--omit-empty'],
      }) ? OK : block('브랜치 생성·삭제·이름변경은 금지임. 목록 조회(git branch -a)만 가능.');
    case 'tag':
      return checkListing(rest, {
        listFlags: ['-l', '--list', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at'],
        valueFlags: ['--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format', '--color', '--column'],
        safeFlags: ['-i', '--ignore-case', '--no-color', '--no-column', '--omit-empty'],
        extra: (a) => /^-n\d*$/.test(a),
      }) ? OK : block('태그 생성·삭제는 금지임. 목록 조회(git tag -l)만 가능.');
    case 'remote': {
      const r = rest.filter((a) => a !== '-v' && a !== '--verbose');
      if (r.length === 0 || r[0] === 'show' || r[0] === 'get-url') return OK;
      return block('원격 저장소 설정 변경은 금지임. 조회(git remote -v)만 가능.');
    }
    case 'config': {
      const readFlags = ['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l', '--get-color', '--get-colorbool'];
      if (rest[0] === 'get' || rest[0] === 'list') return OK;
      if (rest.some((a) => readFlags.includes(optName(a)))) return OK;
      return block('git config 값 변경은 금지임. 조회(git config --get)만 가능.');
    }
    case 'fetch':
      return block('git fetch 는 로컬 저장소 기록을 바꾸므로 차단됨. 최신 내용이 필요하면 대표에게 pull/fetch를 요청할 것.');
    default:
      return block(writeMsg);
  }
}

// branch/tag: 플래그 없이 이름이 오면 "만들기"로 보고 차단, 목록 모드면 이름은 패턴으로 허용
function checkListing(rest, { listFlags, valueFlags, safeFlags, extra }) {
  let listMode = rest.length === 0;
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const n = optName(a);
    if (a.startsWith('-')) {
      if (listFlags.includes(n)) listMode = true;
      else if (!(valueFlags.includes(n) || safeFlags.includes(n) || (extra && extra(a)))) return false;
      if (valueFlags.includes(n) && !a.includes('=') && i + 1 < rest.length && !rest[i + 1].startsWith('-')) i++;
    } else {
      positional.push(a);
    }
  }
  if (positional.length === 0) return true;
  return listMode;
}

function isGitDirPath(p) {
  return GIT_DIR_RE.test(p);
}

// settings.json의 거부 목록(1차 차단). 훅(2차)이 우회 경로까지 막는다.
const DENY_RULES = [
  'commit', 'push', 'pull', 'fetch', 'checkout', 'switch', 'restore', 'reset', 'add', 'rm', 'mv',
  'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'apply', 'clean', 'init', 'clone', 'gc',
  'prune', 'update-ref', 'symbolic-ref', 'worktree', 'submodule', 'notes', 'filter-branch',
].map((s) => `Bash(git ${s}:*)`).concat(['Bash(gh:*)']);

module.exports = { checkCommand, isGitDirPath, splitCommand, DENY_RULES };
