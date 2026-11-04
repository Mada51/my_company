'use strict';
// 에이전트 러너: 역할별 Claude Code를 헤드리스(`claude -p`)로 한 번 실행하고 결과를 돌려준다.
// stream-json 출력을 한 줄씩 읽어 화면용 활동 이벤트(생각 중/파일 읽기/수정/명령 실행)로 바꾼다.
// MockRunner는 같은 이벤트 형식으로 가짜 응답을 낸다(mock: true 표시).

const { spawn, spawnSync } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

const GUARD_MARK = '[회사 가드]';
const DENIED_RE = /^Permission to use \S+ .*has been denied/;

function toolTarget(name, input = {}) {
  if (input.file_path) return path.basename(input.file_path);
  if (input.notebook_path) return path.basename(input.notebook_path);
  if (input.command) return String(input.command).slice(0, 80);
  if (input.url) return input.url;
  if (input.query) return input.query;
  if (input.pattern) return input.pattern;
  return '';
}

function toolKind(name) {
  if (['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch'].includes(name)) return 'read';
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return 'edit';
  if (name === 'Bash' || name === 'PowerShell') return 'command';
  return 'tool';
}

// 이번 호출이 읽은 대화 길이 (새 입력 + 캐시 읽기 + 캐시 쓰기). 대화 길이 한도 판단에 쓴다
function contextTokens(u = {}) {
  return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
}

// 다른 계정(CLAUDE_CONFIG_DIR)이나 지워진 세션을 --resume 하면 나오는 오류
const SESSION_MISSING_RE = /No conversation found/i;

// 사용 한도: Claude Code 2.1.x는 stream-json에 rate_limit_event를 낸다 (2.1.191에서 확인).
//   {"type":"rate_limit_event","rate_limit_info":{"status":"allowed|allowed_warning|rejected","resetsAt":<초>,"rateLimitType":"five_hour",...}}
// 한도에 걸리면 status가 rejected이고 결과는 오류로 끝난다. 이벤트가 없을 때를 대비해 오류 문장·429도 본다.
const LIMIT_RE = /usage limit reached|hit your (?:usage |session |weekly |monthly )?limit|out of usage credits|rate.?limited/i;

// 실행 결과에 limited / limitResetAt(ms) / rateLimit(마지막 한도 정보)을 채운다
function detectLimit(result, extraText = '') {
  const rl = result.rateLimit;
  const text = `${result.error || ''}\n${result.ok ? '' : result.text || ''}\n${extraText}`;
  result.limited = !result.ok && !result.stopped
    && ((rl && rl.status === 'rejected') || result.apiErrorStatus === 429 || LIMIT_RE.test(text));
  const at = rl && rl.status === 'rejected' && Number(rl.resetsAt);
  result.limitResetAt = result.limited && at ? (at < 1e12 ? at * 1000 : at) : null;
  return result;
}

function sumTokens(u = {}) {
  return (u.input_tokens || 0) + (u.output_tokens || 0) +
    (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
}

// 프로세스와 그 하위 프로세스까지 종료
function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try { child.kill('SIGTERM'); } catch {}
    }
    setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }, 3000).unref();
  }
}

// 실행 중인 직원 프로세스 목록 (pid 파일). 서버가 강제로 꺼지면 직원 프로세스는 따로 남아 계속 일하므로
// 다음 서버 시작 때 이 목록으로 남은 프로세스를 정리한다.
class ChildList {
  constructor(file) {
    this.file = file;
  }

  _read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }

  _write(list) {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(list));
    } catch {}
  }

  add(pid, info) {
    if (!this.file || !pid) return;
    const list = this._read();
    list[pid] = { ...info, at: new Date().toISOString() };
    this._write(list);
  }

  remove(pid) {
    if (!this.file || !pid) return;
    const list = this._read();
    delete list[pid];
    this._write(list);
  }

  // 지난 서버가 남긴 직원 프로세스를 끈다. 같은 pid를 다른 프로그램이 쓰고 있으면 건드리지 않는다
  cleanup() {
    if (!this.file) return [];
    const killed = [];
    for (const [pid, info] of Object.entries(this._read())) {
      const n = Number(pid);
      if (!alive(n) || !isClaude(n)) continue;
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', pid, '/T', '/F'], { stdio: 'ignore' });
      else {
        try { process.kill(-n, 'SIGKILL'); } catch { try { process.kill(n, 'SIGKILL'); } catch {} }
      }
      killed.push({ pid: n, ...info });
    }
    this._write({});
    return killed;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function isClaude(pid) {
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    return /claude|node/i.test(r.stdout || '');
  }
  const r = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  return /claude/.test(r.stdout || '');
}

class Run extends EventEmitter {
  constructor() {
    super();
    this.stopped = null; // 'stop' | 'step_limit'
    this.child = null;
  }

  stop(reason = 'stop') {
    this.stopped ||= reason;
    killTree(this.child);
  }
}

// 서버를 Claude Code 안(데스크톱 앱 터미널 등)에서 켰을 때 따라오는 그 세션의 변수는 직원에게 넘기지 않는다.
// 사용자가 직접 정하는 설정 변수(Bedrock·Vertex·OAuth 토큰 등)는 남긴다.
const SESSION_VAR = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_|CLAUDE_PREVIEW_|CLAUDE_CODE_)/;
const KEEP_VARS = new Set([
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_SKIP_BEDROCK_AUTH', 'CLAUDE_CODE_SKIP_VERTEX_AUTH',
  'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_GIT_BASH_PATH', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
]);

function baseEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (SESSION_VAR.test(k) && !KEEP_VARS.has(k)) delete env[k];
  return env;
}

// 기본 환경 변수 위에 덮어쓴다. 값이 null이면 그 변수를 지운다 (계정 전환 시 API 키를 빼는 경우 등)
function buildEnv(...layers) {
  const env = baseEnv();
  for (const layer of layers) {
    for (const [k, v] of Object.entries(layer || {})) {
      if (v === null || v === undefined) delete env[k];
      else env[k] = String(v);
    }
  }
  return env;
}

class ClaudeRunner {
  // envFn: 실행할 때마다 부르는 함수 (사용 중인 AI 계정의 환경 변수)
  // pidFile: 실행 중인 직원 프로세스 목록 (서버 재시작 때 남은 프로세스 정리용)
  constructor({ claudeBin, env = {}, envFn = null, pidFile = null }) {
    this.claudeBin = claudeBin;
    this.env = env;
    this.envFn = envFn;
    this.children = new ChildList(pidFile);
  }

  // opts: { prompt, cwd, model, sessionId, addDirs, maxSteps, tools, env }
  // 반환: Run (EventEmitter, 'activity' 이벤트) + run.done (Promise<결과>)
  start(opts) {
    const run = new Run();
    const args = ['-p', '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'bypassPermissions',
      '--setting-sources', 'project,local',
      // 직원 업무에 쓰지 않는 MCP 서버·스킬 정의를 빼서 매 호출의 기본 토큰을 줄인다
      '--strict-mcp-config',
      '--disable-slash-commands'];
    if (opts.model) args.push('--model', opts.model);
    if (opts.sessionId) args.push('--resume', opts.sessionId);
    if (opts.maxSteps) args.push('--max-turns', String(opts.maxSteps));
    if (opts.tools) args.push('--tools', opts.tools.length ? opts.tools.join(',') : '');
    if (opts.ephemeral) args.push('--no-session-persistence');
    for (const d of opts.addDirs || []) args.push('--add-dir', d);

    const result = {
      ok: false, text: '', sessionId: opts.sessionId || null, model: null,
      tokens: 0, costUsd: 0, steps: 0, stopped: null, error: null, mock: false,
      usageEstimated: false, ctx: 0, sessionMissing: false,
      rateLimit: null, apiErrorStatus: null, limited: false, limitResetAt: null,
    };
    // 중간에 멈춰 result 줄이 없을 때를 대비해 응답 메시지별 사용량을 모아둔다 (같은 메시지가 여러 줄로 나뉘어 옴)
    result._msgUsage = new Map();

    run.done = new Promise((resolve) => {
      let child;
      try {
        child = spawn(this.claudeBin, args, {
          cwd: opts.cwd,
          env: buildEnv(this.env, this.envFn ? this.envFn() : null, opts.env),
          detached: process.platform !== 'win32',
          windowsHide: true,
          shell: process.platform === 'win32' && !/\.exe$/i.test(this.claudeBin),
        });
      } catch (e) {
        result.error = `claude 실행 실패: ${e.message}`;
        return resolve(result);
      }
      run.child = child;
      this.children.add(child.pid, { cwd: opts.cwd, model: opts.model || null });
      child.stdin.on('error', () => {});
      child.stdin.end(opts.prompt);

      let buf = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) this._onLine(line, run, result, opts);
        }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', (e) => {
        result.error = e.code === 'ENOENT'
          ? `claude 실행 파일을 찾을 수 없음(${this.claudeBin}). 설정의 claude 실행 파일 경로를 확인할 것.`
          : `claude 실행 실패: ${e.message}`;
      });
      child.on('close', (code) => {
        this.children.remove(child.pid);
        if (buf.trim()) this._onLine(buf.trim(), run, result, opts);
        result.stopped = run.stopped;
        if (!result.gotResult && result._msgUsage.size) {
          // 멈춘 실행: result 줄이 없으므로 받은 메시지 사용량으로 토큰을 채운다 (비용은 알 수 없음)
          result.tokens = [...result._msgUsage.values()].reduce((a, u) => a + sumTokens(u), 0);
          result.usageEstimated = true;
        }
        delete result._msgUsage;
        if (!result.ok && !result.error) {
          result.error = run.stopped ? null : (stderr.trim() || `claude 종료 코드 ${code}`);
        }
        result.sessionMissing = !!opts.sessionId && !result.ok && SESSION_MISSING_RE.test(`${stderr}\n${result.error || ''}`);
        if (!result.sessionMissing) detectLimit(result, stderr);
        resolve(result);
      });
    });
    return run;
  }

  _onLine(line, run, result, opts) {
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }
    if (ev.session_id) result.sessionId = ev.session_id;

    if (ev.type === 'rate_limit_event' && ev.rate_limit_info) {
      result.rateLimit = { ...ev.rate_limit_info, at: new Date().toISOString() };
    } else if (ev.type === 'system' && ev.subtype === 'init') {
      result.model = ev.model;
      run.emit('activity', { kind: 'start', model: ev.model, sessionId: ev.session_id });
    } else if (ev.type === 'assistant' && ev.message) {
      if (ev.message.usage && result._msgUsage) {
        result._msgUsage.set(ev.message.id || result._msgUsage.size, ev.message.usage);
        result.ctx = contextTokens(ev.message.usage);
      }
      for (const c of ev.message.content || []) {
        if (c.type === 'text' && c.text.trim()) {
          run.emit('activity', { kind: 'thinking', text: c.text.trim().slice(0, 240) });
        } else if (c.type === 'tool_use') {
          result.steps++;
          run.emit('activity', { kind: toolKind(c.name), tool: c.name, target: toolTarget(c.name, c.input) });
          if (opts.maxSteps && result.steps > opts.maxSteps) run.stop('step_limit');
        }
      }
    } else if (ev.type === 'user' && ev.message) {
      for (const c of ev.message.content || []) {
        if (c.type !== 'tool_result') continue;
        const text = typeof c.content === 'string' ? c.content
          : (c.content || []).map((x) => x.text || '').join('\n');
        if (text.includes(GUARD_MARK)) {
          const reason = text.slice(text.indexOf(GUARD_MARK) + GUARD_MARK.length).trim().split('\n')[0];
          run.emit('activity', { kind: 'blocked', reason });
        } else if (c.is_error && DENIED_RE.test(text)) {
          // settings.json 거부 규칙(1차 차단)에 걸린 경우
          run.emit('activity', { kind: 'blocked', reason: text.trim().split('\n')[0] });
        }
      }
    } else if (ev.type === 'result') {
      result.gotResult = true;
      result.text = ev.result || '';
      result.costUsd = ev.total_cost_usd || 0;
      result.tokens = sumTokens(ev.usage);
      result.turns = ev.num_turns;
      result.ok = !ev.is_error;
      if (ev.api_error_status) result.apiErrorStatus = ev.api_error_status;
      if (ev.is_error) result.error = ev.result || ev.subtype;
      if (ev.subtype === 'error_max_turns') result.stopped = 'step_limit';
    }
  }
}

class MockRunner {
  constructor({ delayMs = 300 } = {}) {
    this.delayMs = delayMs;
    this.counter = 0;
  }

  start(opts) {
    const run = new Run();
    const sessionId = opts.sessionId || `mock-${Date.now()}-${++this.counter}`;
    const reply = opts.mockReply ? opts.mockReply(opts) : `(MOCK) ${opts.prompt.slice(0, 60)} 확인함.`;
    run.done = new Promise((resolve) => {
      const steps = [
        () => run.emit('activity', { kind: 'start', model: `mock-${opts.model || 'model'}`, sessionId, mock: true }),
        () => run.emit('activity', { kind: 'thinking', text: '잠깐 생각 중…', mock: true }),
        () => run.emit('activity', { kind: 'read', tool: 'Read', target: 'CLAUDE.md', mock: true }),
      ];
      let i = 0;
      const tick = () => {
        if (run.stopped) {
          return resolve({ ok: false, text: '', sessionId, model: `mock-${opts.model}`, tokens: 0, costUsd: 0, steps: i, stopped: run.stopped, error: null, mock: true });
        }
        if (i < steps.length) {
          steps[i++]();
          return setTimeout(tick, this.delayMs);
        }
        resolve({ ok: true, text: reply, sessionId, model: `mock-${opts.model}`, tokens: 0, costUsd: 0, steps: 1, stopped: null, error: null, mock: true, ctx: this.ctx || 0 });
      };
      setTimeout(tick, this.delayMs);
    });
    return run;
  }
}

module.exports = { contextTokens, detectLimit, SESSION_MISSING_RE, ClaudeRunner, MockRunner, ChildList, killTree, buildEnv, baseEnv, GUARD_MARK };
