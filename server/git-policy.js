'use strict';

/**
 * Git 명령 정책 검사기 (server/git-policy.js)
 * - 조회(read-only) 명령은 허용: status, log, diff, show, blame, ls-files, grep, reflog, stash list, branch -a/-l, tag -l, remote -v, config --get 등
 * - 쓰기(write) 명령은 차단: commit, push, pull, fetch, checkout, switch, restore, reset, add, rm, mv, merge, rebase, cherry-pick, revert, clean, init, clone, stash (list 제외), tag/branch 생성·삭제, config 변경, -c 옵션, gh CLI, .git 폴더 수정 등
 */

const ALLOWED_SUBCOMMANDS = new Set([
  'status',
  'log',
  'diff',
  'show',
  'blame',
  'ls-files',
  'ls-tree',
  'ls-remote',
  'grep',
  'reflog',
  'rev-parse',
  'rev-list',
  'describe',
  'shortlog',
  'cat-file',
  ' name-rev',
  'for-each-ref',
  'version',
  '--version',
  'help',
  '--help'
]);

const BLOCKED_SUBCOMMANDS = new Set([
  'commit',
  'push',
  'pull',
  'fetch',
  'checkout',
  'switch',
  'restore',
  'reset',
  'add',
  'rm',
  'mv',
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'clean',
  'init',
  'clone',
  'am',
  'apply',
  'bisect',
  ' filter-branch',
  'gc',
  'notes',
  'prune',
  'Repack',
  'replace',
  'submodule',
  'subtree',
  'worktree'
]);

function splitShellSegments(cmd) {
  if (!cmd || typeof cmd !== 'string') return [];
  // 따옴표 외부의 &&, ||, ;, |, 줄바꿈 기준으로 분리
  const segments = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === '\\' && i + 1 < cmd.length) {
        cur += ch + cmd[++i];
        continue;
      }
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ';' || ch === '\n') {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      continue;
    }
    if ((ch === '&' && cmd[i + 1] === '&') || (ch === '|' && cmd[i + 1] === '|')) {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      i++;
      continue;
    }
    if (ch === '|') {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

function tokenize(segment) {
  const tokens = [];
  const re = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|(\S+)/g;
  let m;
  while ((m = re.exec(segment)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3]);
  }
  return tokens;
}

function unwrapCommandTokens(tokens) {
  let idx = 0;
  while (idx < tokens.length) {
    const t = tokens[idx].toLowerCase().replace(/\\/g, '/');
    const base = t.split('/').pop().replace(/\.(exe|cmd|bat)$/i, '');
    if (/^[a-zA-Z_][a-zA-Z0-9_]*=/.test(tokens[idx])) {
      idx++;
      continue;
    }
    if (base === 'env' || base === 'sudo' || base === 'nohup') {
      idx++;
      continue;
    }
    if ((base === 'cmd' || base === 'powershell' || base === 'pwsh' || base === 'sh' || base === 'bash') && idx + 2 <= tokens.length) {
      const next = tokens[idx + 1] ? tokens[idx + 1].toLowerCase() : '';
      if (next === '/c' || next === '-c' || next === '-command') {
        const inner = tokens.slice(idx + 2).join(' ');
        return { delegatedInner: inner };
      }
    }
    break;
  }
  return { tokens: tokens.slice(idx) };
}

function checkSingleGitTokens(tokens, rawSegment) {
  // global git options before subcommand
  let i = 1;
  while (i < tokens.length) {
    const tk = tokens[i];
    if (tk === '-c' || tk.startsWith('-c=')) {
      return { allowed: false, reason: 'git -c 설정 덮어쓰기 옵션은 보안상 차단됨.' };
    }
    if (tk === '-C' || tk === '--git-dir' || tk === '--work-tree' || tk === '--namespace') {
      i += 2;
      continue;
    }
    if (tk.startsWith('--git-dir=') || tk.startsWith('--work-tree=') || tk === '--no-pager' || tk === '-p' || tk === '--paginate' || tk === '--bare') {
      i++;
      continue;
    }
    if (tk.startsWith('-')) {
      if (tk === '--version' || tk === '--help' || tk === '-v' || tk === '-h') {
        return { allowed: true };
      }
      return { allowed: false, reason: `허용되지 않은 git 전역 옵션(${tk}) 차단됨.` };
    }
    break;
  }

  if (i >= tokens.length) {
    return { allowed: true };
  }

  const sub = tokens[i].toLowerCase();
  const rest = tokens.slice(i + 1);

  // 파일 출력 옵션 차단 (--output)
  for (const r of rest) {
    if (r === '--output' || r.startsWith('--output=')) {
      return { allowed: false, reason: 'git 결과를 파일로 직접 쓰는 옵션(--output)은 차단됨.' };
    }
  }

  if (BLOCKED_SUBCOMMANDS.has(sub)) {
    return { allowed: false, reason: `git ${sub} (쓰기/변경 명령)은 금지됨. 조회 명령만 허용됨.` };
  }

  if (sub === 'stash') {
    const stashSub = (rest[0] || '').toLowerCase();
    if (stashSub === 'list' || stashSub === 'show') return { allowed: true };
    return { allowed: false, reason: 'git stash는 list/show 조회만 허용됨.' };
  }

  if (sub === 'branch') {
    // 조회 옵션만 허용: 인자 없음, -a, --all, -r, --remotes, -l, --list, -v, -vv, --contains, --merged, --no-merged, --show-current
    const writeFlags = ['-d', '-D', '--delete', '-m', '-M', '--move', '-c', '-C', '--copy', '-f', '--force', '--set-upstream-to', '-u', '--unset-upstream', '--edit-description'];
    for (const r of rest) {
      if (writeFlags.includes(r) || r.startsWith('--set-upstream-to=')) {
        return { allowed: false, reason: 'git branch 생성/삭제/변경은 금지됨 (조회만 허용).' };
      }
    }
    const nonFlags = rest.filter((r) => !r.startsWith('-'));
    const hasListFlag = rest.some((r) => ['-l', '--list', '-a', '--all', '-r', '--remotes', '--contains', '--merged', '--no-merged', '--show-current', '-v', '-vv'].includes(r));
    if (nonFlags.length > 0 && !hasListFlag) {
      return { allowed: false, reason: `git branch 새 브랜치 생성(${nonFlags[0]})은 금지됨.` };
    }
    return { allowed: true };
  }

  if (sub === 'tag') {
    const writeFlags = ['-a', '-s', '-u', '-d', '--delete', '-f', '--force', '-m', '-F'];
    for (const r of rest) {
      if (writeFlags.includes(r)) {
        return { allowed: false, reason: 'git tag 생성/삭제는 금지됨 (git tag -l 조회만 허용).' };
      }
    }
    const nonFlags = rest.filter((r) => !r.startsWith('-'));
    const hasListFlag = rest.some((r) => r === '-l' || r === '--list' || r === '-n' || r.startsWith('--contains') || r.startsWith('--points-at'));
    if (nonFlags.length > 0 && !hasListFlag) {
      return { allowed: false, reason: `git tag 생성(${nonFlags[0]})은 금지됨.` };
    }
    return { allowed: true };
  }

  if (sub === 'remote') {
    const nonFlags = rest.filter((r) => !r.startsWith('-'));
    if (nonFlags.length === 0) return { allowed: true }; // git remote / git remote -v
    if (nonFlags[0] === 'show' || nonFlags[0] === 'get-url') return { allowed: true };
    return { allowed: false, reason: `git remote 변경(${nonFlags[0]})은 금지됨.` };
  }

  if (sub === 'config') {
    const readFlags = ['--get', '--get-all', '--get-regexp', '--list', '-l', '--show-origin', '--show-scope'];
    const writeFlags = ['--unset', '--unset-all', '--add', '--replace-all', '--rename-section', '--remove-section', '--edit', '-e'];
    if (rest.some((r) => writeFlags.includes(r))) {
      return { allowed: false, reason: 'git config 설정값 변경은 금지됨 (--get, --list 조회만 허용).' };
    }
    if (rest.some((r) => readFlags.includes(r))) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'git config는 --get 또는 --list 조회만 허용됨.' };
  }

  if (ALLOWED_SUBCOMMANDS.has(sub)) {
    return { allowed: true };
  }

  return { allowed: false, reason: `허용 목록에 없는 git 명령(git ${sub})은 안전을 위해 차단됨.` };
}

function checkSegment(segment) {
  // 리다이렉션으로 .git 내부 파일을 덮어쓰는지 검사
  if (/>+\s*["']?([^"'\s]*[\/\\])?\.git([\/\\]|["'\s]|$)/i.test(segment)) {
    return { allowed: false, reason: '.git 폴더로 출력을 리다이렉션하는 명령은 차단됨.' };
  }

  const rawTokens = tokenize(segment);
  if (!rawTokens.length) return { allowed: true };

  const unwrapped = unwrapCommandTokens(rawTokens);
  if (unwrapped.delegatedInner) {
    return checkGitCommand(unwrapped.delegatedInner);
  }

  const tokens = unwrapped.tokens;
  if (!tokens.length) return { allowed: true };

  const first = tokens[0].toLowerCase().replace(/\\/g, '/');
  const bin = first.split('/').pop().replace(/\.(exe|cmd|bat)$/i, '');

  if (bin === 'gh') {
    return { allowed: false, reason: 'gh (GitHub CLI) 명령은 전면 차단됨.' };
  }

  // 파일 삭제/이동/수정 명령이 .git 폴더를 건드리는지 확인 (cat .git/HEAD 등 읽기는 허용)
  const mutatingBins = new Set(['rm', 'del', 'erase', 'rmdir', 'rd', 'mv', 'move', 'cp', 'copy', 'touch', 'chmod', 'chown', 'Set-Content', 'Out-File', 'Remove-Item', 'Move-Item', 'Copy-Item']);
  if (mutatingBins.has(bin) || mutatingBins.has(tokens[0])) {
    for (const tk of tokens.slice(1)) {
      if (/(^|[\/\\])\.git([\/\\]|$)/i.test(tk)) {
        return { allowed: false, reason: '.git 폴더를 직접 삭제하거나 고치는 명령은 차단됨.' };
      }
    }
  }

  if (bin === 'git') {
    return checkSingleGitTokens(tokens, segment);
  }

  return { allowed: true };
}

function checkGitCommand(command) {
  if (!command || typeof command !== 'string') {
    return { allowed: true };
  }
  const segments = splitShellSegments(command);
  for (const seg of segments) {
    const res = checkSegment(seg);
    if (!res.allowed) return res;
  }
  return { allowed: true };
}

module.exports = {
  checkGitCommand,
  ALLOWED_SUBCOMMANDS: Array.from(ALLOWED_SUBCOMMANDS),
  BLOCKED_SUBCOMMANDS: Array.from(BLOCKED_SUBCOMMANDS)
};
