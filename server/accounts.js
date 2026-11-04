'use strict';
// AI 계정 연동 (SPEC §11.4)
//  - "이 PC 로그인"(id default): 이 PC 터미널에서 로그인한 claude를 그대로 쓴다. 다른 계정처럼 지우고 다시 추가할 수 있다.
//  - 구독 계정: 계정마다 Claude 설정 폴더(CLAUDE_CONFIG_DIR)를 따로 둔다.
//  - API 키 계정: ANTHROPIC_API_KEY로 실행. 키는 config.local.json에만 저장하고 화면에는 끝 4자리만 보낸다.
//  - `사용`으로 고른 계정(activeAccount)으로 모든 실행을 한다.
// 이 PC에서 검증한 것은 기본 계정뿐이다. 두 번째 계정·API 키·macOS 키체인 분리는 확인 필요(부록 B 14).

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { buildEnv } = require('./runner');

function err(code, message) {
  return Object.assign(new Error(message), { code });
}

const DEFAULT = { id: 'default', name: '이 PC 로그인', type: 'subscription', configDir: null };

// 고정된 기본 계정은 없다(참고 저장소 v0.7.0). 목록이 비어 있을 때만 "이 PC 로그인"으로 시작한다
function accountsOf(config) {
  const list = Array.isArray(config.accounts) && config.accounts.length ? config.accounts : [DEFAULT];
  return list.map((a) => (a.id === 'default' && a.name === '기본 계정' ? { ...a, name: DEFAULT.name } : a));
}

function activeOf(config) {
  const list = accountsOf(config);
  return list.find((a) => a.id === config.activeAccount) || list[0];
}

// 화면용: API 키는 가린다
function publicList(config) {
  const active = activeOf(config).id;
  return accountsOf(config).map(({ apiKey, ...a }) => ({
    ...a, active: a.id === active, apiKeyHint: apiKey ? `…${String(apiKey).slice(-4)}` : null,
  }));
}

function configDirOf(root, a) {
  if (a.type === 'subscription' && a.id === 'default') return a.configDir || null;
  return a.configDir || path.join(root, 'data', 'accounts', a.id);
}

// 실행 환경 변수 (null = 그 변수를 지움)
function envFor(root, a) {
  if (a.type === 'apikey') return { ANTHROPIC_API_KEY: a.apiKey, CLAUDE_CONFIG_DIR: configDirOf(root, a) };
  const dir = configDirOf(root, a);
  if (!dir) return { ANTHROPIC_API_KEY: null };
  return { CLAUDE_CONFIG_DIR: dir, ANTHROPIC_API_KEY: null };
}

function shq(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

class Accounts {
  // save(patch): config.local.json에 저장하고 설정을 다시 읽는다
  constructor({ root, getConfig, save, mock = false }) {
    this.root = root;
    this.getConfig = getConfig;
    this.save = save;
    this.mock = mock;
  }

  get config() {
    return this.getConfig();
  }

  list() {
    return publicList(this.config);
  }

  find(id) {
    const a = accountsOf(this.config).find((x) => x.id === id);
    if (!a) throw err(404, `없는 계정: ${id}`);
    return a;
  }

  env() {
    return envFor(this.root, activeOf(this.config));
  }

  add({ name, type = 'subscription', apiKey } = {}) {
    const list = accountsOf(this.config);
    if (type === 'thispc') {
      // 지운 "이 PC 로그인"을 다시 추가
      if (list.some((a) => a.id === 'default')) throw err(409, '이 PC 로그인 계정이 이미 있음');
      this.save({ accounts: [...list, { ...DEFAULT }] });
      return publicList(this.config).find((x) => x.id === 'default');
    }
    if (!['subscription', 'apikey'].includes(type)) throw err(400, '계정 종류는 subscription 또는 apikey');
    if (type === 'apikey' && !/^sk-ant-\S{10,}$/.test(String(apiKey || '').trim())) throw err(400, 'API 키 형식이 아님 (sk-ant-…)');
    let n = list.length;
    let id;
    do id = `acc-${++n}`; while (list.some((a) => a.id === id));
    const a = { id, name: String(name || '').trim() || (type === 'apikey' ? `API 키 ${n}` : `구독 계정 ${n}`), type, configDir: null };
    if (type === 'apikey') a.apiKey = String(apiKey).trim();
    fs.mkdirSync(configDirOf(this.root, a), { recursive: true });
    this.save({ accounts: [...list, a] });
    return publicList(this.config).find((x) => x.id === id);
  }

  remove(id) {
    const a = this.find(id);
    if (activeOf(this.config).id === id) throw err(409, '사용 중인 계정은 지울 수 없음. 다른 계정을 먼저 사용할 것');
    this.save({ accounts: accountsOf(this.config).filter((x) => x.id !== id) });
    return { ok: true };
  }

  use(id) {
    this.find(id);
    this.save({ activeAccount: id });
    return this.list();
  }

  // 연결 확인: `claude auth status --json` (Claude 사용량이 들지 않음)
  check(id) {
    const a = this.find(id);
    if (this.mock) return Promise.resolve({ ok: true, mock: true, loggedIn: true, authMethod: 'mock' });
    const env = buildEnv(envFor(this.root, a));
    return new Promise((resolve) => {
      let out = '';
      let errOut = '';
      let child;
      try {
        child = spawn(this.config.claudeBin, ['auth', 'status', '--json'], {
          env, windowsHide: true, shell: process.platform === 'win32' && !/\.exe$/i.test(this.config.claudeBin),
        });
      } catch (e) {
        return resolve({ ok: false, error: `claude 실행 실패: ${e.message}` });
      }
      const timer = setTimeout(() => child.kill(), 15000);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (errOut += d));
      child.on('error', (e) => resolve({ ok: false, error: e.code === 'ENOENT' ? `claude 실행 파일을 찾을 수 없음(${this.config.claudeBin})` : e.message }));
      child.on('close', () => {
        clearTimeout(timer);
        let s = null;
        try { s = JSON.parse(out); } catch {}
        if (!s) return resolve({ ok: false, error: (errOut || out).trim().slice(0, 300) || '응답 없음' });
        resolve({
          ok: !!s.loggedIn, loggedIn: !!s.loggedIn, authMethod: s.authMethod || null, email: s.email || null,
          subscriptionType: s.subscriptionType || null, orgName: s.orgName || null,
          configDir: configDirOf(this.root, a),
        });
      });
    });
  }

  loginCommand(id) {
    const a = this.find(id);
    const dir = configDirOf(this.root, a);
    const bin = this.config.claudeBin;
    if (process.platform === 'win32') return `${dir ? `set "CLAUDE_CONFIG_DIR=${dir}" && ` : ''}"${bin}" auth login`;
    return `${dir ? `CLAUDE_CONFIG_DIR=${shq(dir)} ` : ''}${shq(bin)} auth login`;
  }

  // 로그인 창 열기: OS 터미널을 띄워 `claude auth login`을 실행한다. 못 띄우면 명령만 돌려준다
  openLogin(id) {
    const a = this.find(id);
    if (a.type === 'apikey') throw err(400, 'API 키 계정은 로그인이 필요 없음');
    const command = this.loginCommand(id);
    if (this.mock) return { opened: false, command, mock: true };
    let child = null;
    try {
      if (process.platform === 'darwin') {
        const script = command.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        child = spawn('osascript', ['-e', 'tell application "Terminal" to activate', '-e', `tell application "Terminal" to do script "${script}"`], { stdio: 'ignore', detached: true });
      } else if (process.platform === 'win32') {
        child = spawn('cmd', ['/c', 'start', '', 'cmd', '/k', command], { stdio: 'ignore', detached: true, windowsHide: false });
      } else {
        child = spawn('x-terminal-emulator', ['-e', 'sh', '-c', `${command}; exec sh`], { stdio: 'ignore', detached: true });
      }
      child.on('error', () => {});
      child.unref();
    } catch {
      return { opened: false, command };
    }
    return { opened: true, command };
  }
}

module.exports = { Accounts, accountsOf, activeOf, publicList, envFor, configDirOf };
