'use strict';

/**
 * Claude 다중 계정 관리 모듈 (server/accounts.js)
 * - 구독 로그인 계정: 계정별 전용 폴더(CLAUDE_CONFIG_DIR)로 분리
 * - API 키 계정: ANTHROPIC_API_KEY 환경 변수 주입
 * - 연결 확인 및 OS별 로그인 터미널 열기 지원
 */

const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

class AccountManager {
  constructor(rootDir, getConfig, saveLocalConfig) {
    this.rootDir = rootDir;
    this.getConfig = getConfig;
    this.saveLocalConfig = saveLocalConfig;
    this.accountsDir = path.join(rootDir, 'data', 'accounts');
    fs.mkdirSync(this.accountsDir, { recursive: true });
  }

  listAccounts() {
    const cfg = this.getConfig();
    const activeId = cfg.activeAccountId || 'default';
    const custom = Array.isArray(cfg.accounts) ? cfg.accounts : [];
    const defaultAcc = {
      id: 'default',
      name: '기본 Claude 계정 (PC 기본 로그인)',
      type: 'subscription',
      isDefault: true
    };
    const all = [defaultAcc, ...custom];
    return all.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type || 'subscription',
      isDefault: !!a.isDefault,
      active: a.id === activeId,
      maskedKey: a.type === 'apiKey' && a.apiKey ? `${a.apiKey.slice(0, 8)}...${a.apiKey.slice(-4)}` : undefined,
      configDir: a.type === 'subscription' && !a.isDefault ? path.join(this.accountsDir, a.id) : undefined
    }));
  }

  getActiveAccountEnv() {
    const cfg = this.getConfig();
    const activeId = cfg.activeAccountId || 'default';
    if (activeId === 'default') return {};

    const custom = Array.isArray(cfg.accounts) ? cfg.accounts : [];
    const acc = custom.find((a) => a.id === activeId);
    if (!acc) return {};

    if (acc.type === 'apiKey' && acc.apiKey) {
      return { ANTHROPIC_API_KEY: acc.apiKey };
    }
    if (acc.type === 'subscription') {
      const dir = path.join(this.accountsDir, acc.id);
      fs.mkdirSync(dir, { recursive: true });
      return { CLAUDE_CONFIG_DIR: dir };
    }
    return {};
  }

  addAccount({ name, type, apiKey }) {
    if (!name || !name.trim()) throw new Error('계정 이름을 입력해 주세요.');
    const cfg = this.getConfig();
    const custom = Array.isArray(cfg.accounts) ? [...cfg.accounts] : [];
    const id = 'acc_' + Date.now().toString(36);
    const acc = {
      id,
      name: name.trim(),
      type: type === 'apiKey' ? 'apiKey' : 'subscription'
    };
    if (acc.type === 'apiKey') {
      if (!apiKey || !apiKey.trim()) throw new Error('API 키를 입력해 주세요.');
      acc.apiKey = apiKey.trim();
    } else {
      const dir = path.join(this.accountsDir, id);
      fs.mkdirSync(dir, { recursive: true });
    }
    custom.push(acc);
    this.saveLocalConfig({ accounts: custom, activeAccountId: id });
    return this.listAccounts();
  }

  selectAccount(id) {
    this.saveLocalConfig({ activeAccountId: id || 'default' });
    return this.listAccounts();
  }

  removeAccount(id) {
    if (id === 'default') throw new Error('기본 계정은 삭제할 수 없음.');
    const cfg = this.getConfig();
    const custom = (cfg.accounts || []).filter((a) => a.id !== id);
    const activeAccountId = cfg.activeAccountId === id ? 'default' : cfg.activeAccountId;
    this.saveLocalConfig({ accounts: custom, activeAccountId });
    return this.listAccounts();
  }

  checkConnection(id) {
    const cfg = this.getConfig();
    const targetId = id || cfg.activeAccountId || 'default';
    const custom = Array.isArray(cfg.accounts) ? cfg.accounts : [];
    const acc = targetId === 'default' ? { id: 'default', type: 'subscription', isDefault: true } : custom.find((a) => a.id === targetId);
    if (!acc) return { ok: false, message: '계정을 찾을 수 없음.' };

    const env = { ...process.env };
    if (acc.type === 'apiKey' && acc.apiKey) {
      env.ANTHROPIC_API_KEY = acc.apiKey;
    } else if (acc.type === 'subscription' && !acc.isDefault) {
      const dir = path.join(this.accountsDir, acc.id);
      fs.mkdirSync(dir, { recursive: true });
      env.CLAUDE_CONFIG_DIR = dir;
    }

    const bin = cfg.claudeBin || 'claude';
    try {
      const ver = execFileSync(bin, ['--version'], { env, encoding: 'utf8', timeout: 8000, windowsHide: true }).trim();
      return { ok: true, message: `연결 확인됨 (${ver})` };
    } catch (e) {
      return { ok: false, message: `실행 실패: ${e.message}` };
    }
  }

  openLoginTerminal(id) {
    const cfg = this.getConfig();
    const targetId = id || cfg.activeAccountId || 'default';
    const custom = Array.isArray(cfg.accounts) ? cfg.accounts : [];
    const acc = targetId === 'default' ? { id: 'default', type: 'subscription', isDefault: true } : custom.find((a) => a.id === targetId);
    if (!acc) throw new Error('계정을 찾을 수 없음.');

    const env = { ...process.env };
    if (acc.type === 'subscription' && !acc.isDefault) {
      const dir = path.join(this.accountsDir, acc.id);
      fs.mkdirSync(dir, { recursive: true });
      env.CLAUDE_CONFIG_DIR = dir;
    }

    const bin = cfg.claudeBin || 'claude';
    if (process.platform === 'win32') {
      const setDir = env.CLAUDE_CONFIG_DIR ? `set "CLAUDE_CONFIG_DIR=${env.CLAUDE_CONFIG_DIR}" && ` : '';
      spawn('cmd.exe', ['/c', 'start', 'cmd.exe', '/k', `${setDir}"${bin}"`], {
        env,
        detached: true,
        stdio: 'ignore'
      }).unref();
    } else if (process.platform === 'darwin') {
      const exportDir = env.CLAUDE_CONFIG_DIR ? `export CLAUDE_CONFIG_DIR='${env.CLAUDE_CONFIG_DIR}'; ` : '';
      spawn('osascript', ['-e', `tell application "Terminal" to do script "${exportDir}${bin}"`], {
        env,
        detached: true,
        stdio: 'ignore'
      }).unref();
    } else {
      spawn('x-terminal-emulator', ['-e', bin], { env, detached: true, stdio: 'ignore' }).unref();
    }
    return { ok: true, message: '로그인 터미널 창을 열었음. 로그인 완료 후 창을 닫으면 됨.' };
  }
}

module.exports = { AccountManager };
