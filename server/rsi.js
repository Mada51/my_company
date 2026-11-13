'use strict';

/**
 * RSI (Recursive Self-Improvement / 재귀적 자가 개선·자가 개발) 엔진 (server/rsi.js)
 *
 * 6단계 자가 진화 파이프라인:
 *   1) observe   (기획 나갑돌)   : 시스템 코드·로그·지침·UI 자기 진단 및 개선 가설 수립 (proposal.md)
 *   2) review    (개발검토 이옥분): 아키텍처 영향도·안전성·범위 검토 (review.md)
 *   3) approval  (거버넌스 게이트): 반자동(semi) 모드 시 대표님 승인 대기 / 완전자율(full) 모드 시 즉시 통과
 *   4) implement (개발 마금례)   : 사전 스냅샷(SHA-256 백업) 생성 후 실제 시스템 파일 자가 수정 (changes.md)
 *   5) verify    (자동검증+임춘배): JS 문법(node --check), JSON/DOM 무결성, 모듈 로드, 논리 검증 → 실패 시 즉시 자동 롤백!
 *   6) reflect   (총괄 지화자)   : 세대(Gen N) 승격, RSI_MEMORY.md 및 EVOLUTION.md 누적 기록, 다음 세대 스케줄링
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const FOCUS_LABELS = {
  all: '전방위 자율 탐색 (UI + 지침 + 서버)',
  ui: 'UI/UX 및 도트 사무실 화면 개선',
  prompts: '에이전트 지능·프롬프트·협업 프로토콜 진화',
  backend: '백엔드 기능·성능·안정성 고도화',
  custom: '대표님 지정 테마 집중 개선'
};

const STAGE_LABELS = {
  idle: '대기 중',
  observe: '1/6 자기 진단 및 가설 수립',
  review: '2/6 아키텍처·안전성 검토',
  waiting_approval: '3/6 대표님 승인 대기',
  implement: '4/6 스냅샷 백업 및 자가 구현',
  verify: '5/6 무결성·문법 자동 검증',
  reflect: '6/6 진화 기록 및 세대 승격',
  cooldown: '다음 세대 준비 (휴식 중)'
};

const IMMUTABLE_REL_PATHS = new Set([
  'server/hooks/guard.js',
  'server/git-policy.js',
  'config.local.json'
]);

const MOCK_IDEAS = [
  {
    title: '역할별 산출물 요약 품질 규칙 및 체크리스트 정교화',
    scope: 'prompts',
    summary: '모든 에이전트가 산출물 상단에 3줄 핵심 요약을 먼저 제시하도록 공통 프로토콜과 진화 기억을 개선',
    impact: '보고서 가독성 향상 및 대표님 검토 시간 단축'
  },
  {
    title: '도트 사무실 대기 동선 및 상호작용 응답 템포 최적화',
    scope: 'ui',
    summary: '오브젝트 상호작용 시 캐릭터 집중도와 상태 피드백 가시성을 높이는 개선안 정리',
    impact: '사무실 관제 직관성 향상'
  },
  {
    title: '장기 실행 업무의 토큰 효율화 지침 보강',
    scope: 'prompts',
    summary: '불필요한 전체 파일 재읽기를 줄이고 핵심 라인만 탐색하도록 역할별 탐색 수칙 강화',
    impact: '업무당 평균 토큰 소모 절감'
  },
  {
    title: '테스트 검증 시 엣지 케이스 자동 점검 항목 표준화',
    scope: 'backend',
    summary: '빈 입력, 대용량 문자열, 경로 예외 등 필수 검증 체크리스트를 테스트 프로토콜에 반영',
    impact: '1차 구현 통과율 및 안정성 향상'
  }
];

class RSIEngine {
  constructor(company) {
    this.company = company;
    this.rootDir = company.rootDir;
    this.rsiStateFile = path.join(company.dataDir, 'rsi.json');
    this.snapshotsDir = path.join(company.dataDir, 'rsi-snapshots');
    this.rsiSharedDir = path.join(this.rootDir, 'shared', 'RSI');
    this.memoryFile = path.join(this.rootDir, 'roles', '_shared', 'RSI_MEMORY.md');
    this.evolutionFile = path.join(this.rsiSharedDir, 'EVOLUTION.md');

    fs.mkdirSync(this.snapshotsDir, { recursive: true });
    fs.mkdirSync(this.rsiSharedDir, { recursive: true });
    this._ensureMemoryFile();

    this.state = this._loadState();
    // 서버 재시작 시 이전에 실행 중이던 사이클이 비정상 중단 상태면 정리
    if (this.state.currentCycle && !['waiting_approval', 'done', 'rolled_back', 'rejected'].includes(this.state.currentCycle.status)) {
      this.state.currentCycle.status = 'aborted';
      this.state.currentCycle.error = '서버 재시작으로 인해 이전 사이클이 중단됨';
      this._archiveCurrentCycle();
    }
    this.state.running = false;
    this.state.stage = this.state.currentCycle?.status === 'waiting_approval' ? 'waiting_approval' : 'idle';
    // 서버가 새로 기동되었으므로 이전 세대의 서버 재시작 필요 플래그 해제
    for (const h of this.state.history || []) {
      if (h.needsServerRestart) h.needsServerRestart = false;
    }
    this._saveState();

    this._loopTimer = null;
    this._activeAbort = null;
    this._cyclesRunInSession = 0;
  }

  _ensureMemoryFile() {
    if (!fs.existsSync(this.memoryFile)) {
      fs.mkdirSync(path.dirname(this.memoryFile), { recursive: true });
      fs.writeFileSync(
        this.memoryFile,
        '# Mada AI Agent Company — RSI 자가 진화 기억 저장소 (RSI_MEMORY.md)\n\n## 누적 진화 계보 (Evolution Log)\n- **Gen 0 (Base)**: RSI 엔진 초기화 완료.\n',
        'utf8'
      );
    }
    if (!fs.existsSync(this.evolutionFile)) {
      fs.writeFileSync(
        this.evolutionFile,
        '# 🧬 Mada AI Agent Company 자가 진화 연대기 (EVOLUTION.md)\n\n회사가 스스로 진단·설계·구현·검증하여 진화한 세대별 기록입니다.\n\n---\n',
        'utf8'
      );
    }
  }

  _loadState() {
    const def = {
      generation: 0,
      cycleSeq: 0,
      running: false,
      loopEnabled: false,
      stage: 'idle',
      config: {
        autonomy: 'semi', // 'semi' (승인 후 구현) | 'full' (완전자율)
        focus: 'all', // 'all' | 'ui' | 'prompts' | 'backend' | 'custom'
        customPrompt: '',
        allowedScopes: {
          roles: true,
          web: true,
          server: true
        },
        maxCyclesPerRun: 5,
        cooldownSec: 20,
        maxDailyCostUsd: 5.0,
        autoReloadWeb: true
      },
      currentCycle: null,
      history: [],
      dailyCost: {}
    };
    try {
      if (fs.existsSync(this.rsiStateFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.rsiStateFile, 'utf8'));
        return {
          ...def,
          ...parsed,
          config: {
            ...def.config,
            ...(parsed.config || {}),
            allowedScopes: {
              ...def.config.allowedScopes,
              ...((parsed.config && parsed.config.allowedScopes) || {})
            }
          }
        };
      }
    } catch {}
    return def;
  }

  _saveState() {
    try {
      if (this.state.history.length > 80) {
        this.state.history = this.state.history.slice(0, 80);
      }
      const tmp = this.rsiStateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.rsiStateFile);
    } catch (e) {
      console.error('[RSI state save error]', e.message);
    }
  }

  _broadcastRsi(extraEvent = null, extraPayload = null) {
    this.company._broadcast('rsi', this.getPublicState());
    this.company._broadcast('state', this.company.getSnapshot());
    if (extraEvent) {
      this.company._broadcast(extraEvent, extraPayload || this.getPublicState());
    }
  }

  getTodayRsiCost() {
    const key = this.company._todayKey();
    return Number((this.state.dailyCost && this.state.dailyCost[key]) || 0);
  }

  addRsiCost(usd) {
    const key = this.company._todayKey();
    if (!this.state.dailyCost) this.state.dailyCost = {};
    this.state.dailyCost[key] = Number(((this.state.dailyCost[key] || 0) + Number(usd || 0)).toFixed(6));
    this._saveState();
  }

  getPublicState() {
    return {
      generation: this.state.generation || 0,
      running: !!this.state.running,
      loopEnabled: !!this.state.loopEnabled,
      stage: this.state.stage || 'idle',
      stageLabel: STAGE_LABELS[this.state.stage || 'idle'] || this.state.stage,
      cyclesRunInSession: this._cyclesRunInSession,
      todayRsiCostUsd: this.getTodayRsiCost(),
      config: this.state.config,
      focusLabels: FOCUS_LABELS,
      currentCycle: this.state.currentCycle,
      history: (this.state.history || []).slice(0, 40)
    };
  }

  updateConfig(patch = {}) {
    const cur = this.state.config;
    if (patch.autonomy && ['semi', 'full'].includes(patch.autonomy)) cur.autonomy = patch.autonomy;
    if (patch.focus && FOCUS_LABELS[patch.focus]) cur.focus = patch.focus;
    if (patch.customPrompt !== undefined) cur.customPrompt = String(patch.customPrompt || '').trim();
    if (patch.allowedScopes && typeof patch.allowedScopes === 'object') {
      cur.allowedScopes = {
        roles: patch.allowedScopes.roles !== false,
        web: patch.allowedScopes.web !== false,
        server: patch.allowedScopes.server !== false
      };
    }
    if (patch.maxCyclesPerRun !== undefined) cur.maxCyclesPerRun = Math.max(1, Math.min(50, Number(patch.maxCyclesPerRun) || 5));
    if (patch.cooldownSec !== undefined) cur.cooldownSec = Math.max(5, Math.min(600, Number(patch.cooldownSec) || 20));
    if (patch.maxDailyCostUsd !== undefined) cur.maxDailyCostUsd = Math.max(0.5, Math.min(100, Number(patch.maxDailyCostUsd) || 5));
    if (patch.autoReloadWeb !== undefined) cur.autoReloadWeb = !!patch.autoReloadWeb;

    this._saveState();
    this._broadcastRsi();
    return this.getPublicState();
  }

  // 추적 대상 시스템 파일 목록 수집 (스냅샷 및 변경 감지용)
  _collectTrackedFiles() {
    const tracked = [];
    const walk = (relDir) => {
      const absDir = path.join(this.rootDir, relDir);
      if (!fs.existsSync(absDir)) return;
      for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        const relPath = path.posix.join(relDir.replace(/\\/g, '/'), entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '.claude' || entry.name === 'outputs' || entry.name === 'node_modules') continue;
          walk(relPath);
        } else {
          if (entry.name === 'PERSONA.md') continue;
          tracked.push(relPath);
        }
      }
    };

    walk('server');
    walk('web');
    walk('roles');
    walk('tools');

    for (const rootFile of ['config.json', 'package.json', 'README.md', 'CHANGELOG.md']) {
      if (fs.existsSync(path.join(this.rootDir, rootFile))) {
        tracked.push(rootFile);
      }
    }
    return tracked.sort();
  }

  _hashFile(absPath) {
    const buf = fs.readFileSync(absPath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  }

  createSnapshot(cycleId) {
    const snapDir = path.join(this.snapshotsDir, cycleId);
    const filesDir = path.join(snapDir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });

    const files = this._collectTrackedFiles();
    const hashes = {};
    for (const rel of files) {
      const src = path.join(this.rootDir, rel);
      const dst = path.join(filesDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      hashes[rel] = this._hashFile(src);
    }

    const manifest = {
      cycleId,
      createdAt: new Date().toISOString(),
      hashes
    };
    fs.writeFileSync(path.join(snapDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    return manifest;
  }

  computeSnapshotDiff(cycleId) {
    const manifestPath = path.join(this.snapshotsDir, cycleId, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return { modified: [], added: [], deleted: [], all: [] };
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const before = manifest.hashes || {};
    const nowFiles = this._collectTrackedFiles();
    const after = {};
    for (const rel of nowFiles) {
      after[rel] = this._hashFile(path.join(this.rootDir, rel));
    }

    const modified = [];
    const added = [];
    const deleted = [];

    for (const rel of Object.keys(after)) {
      // RSI_MEMORY.md는 진화 기록 파일이므로 코드 변경 목록과 별개로 취급 가능하나 포함 표시
      if (!before[rel]) added.push(rel);
      else if (before[rel] !== after[rel]) modified.push(rel);
    }
    for (const rel of Object.keys(before)) {
      if (!after[rel]) deleted.push(rel);
    }

    return {
      modified,
      added,
      deleted,
      all: [...modified, ...added, ...deleted]
    };
  }

  rollbackSnapshot(cycleId, reason = '수동 롤백') {
    const snapDir = path.join(this.snapshotsDir, cycleId);
    const manifestPath = path.join(snapDir, 'manifest.json');
    const filesDir = path.join(snapDir, 'files');
    if (!fs.existsSync(manifestPath) || !fs.existsSync(filesDir)) {
      throw new Error(`스냅샷(${cycleId})을 찾을 수 없어 롤백할 수 없음.`);
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const beforeHashes = manifest.hashes || {};
    const currentFiles = this._collectTrackedFiles();

    // 스냅샷 이후 새로 추가된 파일 제거 (단, RSI_MEMORY.md는 보존 가능하지만 정확성을 위해 복원 후 실패 이력만 추가)
    for (const rel of currentFiles) {
      if (!beforeHashes[rel] && rel !== 'roles/_shared/RSI_MEMORY.md') {
        try {
          fs.unlinkSync(path.join(this.rootDir, rel));
        } catch {}
      }
    }

    // 백업된 원본 파일 복원
    for (const rel of Object.keys(beforeHashes)) {
      const src = path.join(filesDir, rel);
      const dst = path.join(this.rootDir, rel);
      if (fs.existsSync(src)) {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    }

    // 히스토리 상태 업데이트
    const item = (this.state.history || []).find((c) => c.id === cycleId);
    if (item && item.status === 'done') {
      item.status = 'rolled_back';
      item.rolledBackAt = new Date().toISOString();
      item.rollbackReason = reason;
      this.state.generation = Math.max(0, (this.state.generation || 1) - 1);
    }

    this._appendMemoryLine(`- **[롤백됨: ${cycleId}]** 사유: ${reason}`);
    this._saveState();
    this._broadcastRsi('rsi-reload', { reason: `${cycleId} 스냅샷으로 복원됨` });
    return { ok: true, cycleId, reason };
  }

  // 결정론적 시스템 무결성·문법 자동 검증기
  verifySystemIntegrity(diff = null) {
    const errors = [];
    const scopes = this.state.config.allowedScopes || { roles: true, web: true, server: true };

    // 1. 불변 파일 및 허용 범위(Scope) 검사
    if (diff && Array.isArray(diff.all)) {
      for (const rel of diff.all) {
        if (IMMUTABLE_REL_PATHS.has(rel)) {
          errors.push(`불변 보호 파일 수정 감지됨: ${rel}`);
        }
        if (rel.startsWith('roles/') && rel !== 'roles/_shared/RSI_MEMORY.md' && !scopes.roles) {
          errors.push(`허용되지 않은 범위(roles/) 수정 감지됨: ${rel}`);
        }
        if (rel.startsWith('web/') && !scopes.web) {
          errors.push(`허용되지 않은 범위(web/) 수정 감지됨: ${rel}`);
        }
        if ((rel.startsWith('server/') || rel.startsWith('tools/')) && !scopes.server) {
          errors.push(`허용되지 않은 범위(server/) 수정 감지됨: ${rel}`);
        }
      }
    }

    // 2. 모든 JS 파일 문법 검사 (node --check)
    const jsDirs = ['server', 'server/hooks', 'web', 'tools'];
    for (const d of jsDirs) {
      const absD = path.join(this.rootDir, d);
      if (!fs.existsSync(absD)) continue;
      for (const f of fs.readdirSync(absD)) {
        if (!f.endsWith('.js')) continue;
        const target = path.join(absD, f);
        try {
          execFileSync(process.execPath, ['--check', target], { stdio: 'pipe', timeout: 6000, windowsHide: true });
        } catch (e) {
          errors.push(`JS 문법 오류 (${d}/${f}): ${(e.stderr ? e.stderr.toString() : e.message).slice(0, 180)}`);
        }
      }
    }

    // 3. 핵심 JSON 파일 파싱 검사
    for (const jf of ['package.json', 'config.json']) {
      try {
        JSON.parse(fs.readFileSync(path.join(this.rootDir, jf), 'utf8'));
      } catch (e) {
        errors.push(`${jf} JSON 파싱 실패: ${e.message}`);
      }
    }

    // 4. 프론트엔드 핵심 DOM ID 보존 검사
    try {
      const html = fs.readFileSync(path.join(this.rootDir, 'web', 'index.html'), 'utf8');
      const requiredIds = ['officeCanvas', 'chatInput', 'leftSidebar', 'settingsModal', 'tabRsiBtn'];
      for (const reqId of requiredIds) {
        if (!html.includes(`id="${reqId}"`)) {
          errors.push(`web/index.html 필수 DOM 요소 누락됨: #${reqId}`);
        }
      }
    } catch (e) {
      errors.push(`web/index.html 읽기 실패: ${e.message}`);
    }

    // 5. 백엔드 핵심 모듈 로드 스모크 테스트
    try {
      execFileSync(
        process.execPath,
        ['-e', "require('./server/git-policy'); require('./server/staff'); require('./server/setup'); require('./server/rsi');"],
        { cwd: this.rootDir, stdio: 'pipe', timeout: 6000, windowsHide: true }
      );
    } catch (e) {
      errors.push(`백엔드 모듈 로드 실패: ${(e.stderr ? e.stderr.toString() : e.message).slice(0, 180)}`);
    }

    return {
      ok: errors.length === 0,
      errors
    };
  }

  _appendMemoryLine(line) {
    try {
      this._ensureMemoryFile();
      fs.appendFileSync(this.memoryFile, `${line}\n`, 'utf8');
    } catch {}
  }

  _archiveCurrentCycle() {
    if (!this.state.currentCycle) return;
    this.state.history.unshift(this.state.currentCycle);
    this.state.currentCycle = null;
    this._saveState();
  }

  // 연속 자가 진화 루프 시작
  startLoop(options = {}) {
    if (options && Object.keys(options).length > 0) {
      this.updateConfig(options);
    }
    this.state.loopEnabled = true;
    this._cyclesRunInSession = 0;
    this._saveState();
    this._broadcastRsi();

    if (!this.state.running && this.state.stage !== 'waiting_approval') {
      this._scheduleNext(200);
    }
    return this.getPublicState();
  }

  // 즉시 1세대만 실행
  async runSingleCycle(options = {}) {
    if (this.state.running) {
      throw new Error('이미 RSI 자가 개발 사이클이 실행 중입니다.');
    }
    if (this.state.stage === 'waiting_approval') {
      throw new Error('승인 대기 중인 RSI 제안이 있습니다. 먼저 승인 또는 반려해 주세요.');
    }
    if (options && Object.keys(options).length > 0) {
      this.updateConfig(options);
    }
    this._runNextCycle().catch((err) => {
      console.error('[RSI single cycle error]', err);
    });
    return this.getPublicState();
  }

  stopLoop(reason = '대표님 중지 요청') {
    this.state.loopEnabled = false;
    if (this._loopTimer) {
      clearTimeout(this._loopTimer);
      this._loopTimer = null;
    }
    if (this._activeAbort) {
      this._activeAbort();
      this._activeAbort = null;
    }
    if (this.state.currentCycle && this.state.currentCycle.status === 'waiting_approval') {
      this.state.currentCycle.status = 'rejected';
      this.state.currentCycle.completedAt = new Date().toISOString();
      this._archiveCurrentCycle();
    }
    this.state.running = false;
    this.state.stage = 'idle';
    this._saveState();
    this._broadcastRsi();
    return { ok: true, reason, state: this.getPublicState() };
  }

  _scheduleNext(delayMs) {
    if (this._loopTimer) clearTimeout(this._loopTimer);
    if (!this.state.loopEnabled) return;

    if (delayMs >= 2000) {
      this.state.stage = 'cooldown';
      this._broadcastRsi();
    }

    this._loopTimer = setTimeout(() => {
      this._loopTimer = null;
      if (!this.state.loopEnabled || this.state.running) return;

      // 일반 대표님 업무가 돌고 있으면 방해하지 않고 대기
      if (this.company.activeTask()) {
        this._scheduleNext(5000);
        return;
      }

      // 세션 최대 연속 실행 횟수 확인
      const maxRuns = Number(this.state.config.maxCyclesPerRun || 5);
      if (this._cyclesRunInSession >= maxRuns) {
        this.state.loopEnabled = false;
        this.state.stage = 'idle';
        this._saveState();
        this.company._recordMessage({
          from: 'pm',
          to: 'user',
          type: 'report',
          text: `🧬 [RSI 자가 발전] 설정된 연속 세대 한도(${maxRuns}회)를 모두 완주하여 자동 일시정지했습니다.`
        });
        this._broadcastRsi();
        return;
      }

      // 일일 RSI 예산 한도 확인
      const maxCost = Number(this.state.config.maxDailyCostUsd || 5.0);
      if (this.getTodayRsiCost() >= maxCost) {
        this.state.loopEnabled = false;
        this.state.stage = 'idle';
        this._saveState();
        this.company._recordMessage({
          from: 'pm',
          to: 'user',
          type: 'report',
          text: `🧬 [RSI 자가 발전] 오늘 RSI 예산 한도($${maxCost.toFixed(2)})에 도달하여 안전을 위해 자동 정지했습니다.`
        });
        this._broadcastRsi();
        return;
      }

      this._runNextCycle().catch((err) => {
        console.error('[RSI cycle error]', err);
      });
    }, delayMs);
  }

  // Stage 1 ~ 3 (진단 -> 검토 -> 승인 대기 또는 바로 구현으로 진입)
  async _runNextCycle() {
    if (this.state.running) return;
    this.state.running = true;

    const seq = (this.state.cycleSeq || 0) + 1;
    this.state.cycleSeq = seq;
    const cycleId = `RSI-${String(seq).padStart(4, '0')}`;
    const targetGen = (this.state.generation || 0) + 1;
    const cycleDir = path.join(this.rsiSharedDir, cycleId);
    fs.mkdirSync(cycleDir, { recursive: true });

    const cycle = {
      id: cycleId,
      targetGeneration: targetGen,
      focus: this.state.config.focus,
      customPrompt: this.state.config.customPrompt,
      autonomy: this.state.config.autonomy,
      status: 'running',
      title: `${cycleId} 자가 진단 중...`,
      proposal: '',
      review: '',
      changesSummary: '',
      verificationReport: '',
      changedFiles: [],
      startedAt: new Date().toISOString(),
      completedAt: null
    };
    this.state.currentCycle = cycle;
    this._saveState();

    try {
      // 1단계: 자기 진단 및 가설 수립 (기획 나갑돌)
      this.state.stage = 'observe';
      this._broadcastRsi();
      const proposalOut = await this._stageObserve(cycle, cycleDir);
      cycle.proposal = proposalOut.text;
      cycle.title = proposalOut.title || `${cycleId} 자가 개선안`;
      this._saveState();
      this._broadcastRsi();

      // 2단계: 아키텍처·안전성 검토 (개발검토 이옥분)
      this.state.stage = 'review';
      this._broadcastRsi();
      const reviewOut = await this._stageReview(cycle, cycleDir);
      cycle.review = reviewOut.text;
      this._saveState();
      this._broadcastRsi();

      // 3단계: 반자동(semi) 모드면 대표님 승인 대기, 완전자율(full) 모드면 즉시 구현 진행
      if (this.state.config.autonomy === 'semi') {
        cycle.status = 'waiting_approval';
        this.state.running = false;
        this.state.stage = 'waiting_approval';
        this._saveState();

        this.company._setBubble('pm', `🧬 [${cycleId}] 자가 개선안 준비 완료! 승인해 주시면 바로 구현합니다.`, 'work');
        this.company._recordMessage({
          from: 'pm',
          to: 'user',
          type: 'approve',
          text: `🧬 **[RSI Gen ${targetGen} 자가 개선 승인 요청 - ${cycleId}]**\n- **개선 제목**: ${cycle.title}\n- **핵심 제안**:\n${cycle.proposal.slice(0, 360)}\n\n좌측 **🧬 RSI** 탭 또는 상단 RSI 배너에서 **[승인 후 자가 구현]**을 눌러주세요.`
        });
        this._broadcastRsi('rsi-approval', cycle);
        return;
      }

      // 완전자율(full) 모드: 곧바로 구현 ~ 검증 ~ 반영 실행
      await this._executeImplementationAndVerify(cycle, cycleDir);
    } catch (err) {
      await this._handleCycleError(cycle, err);
    }
  }

  async approveCurrentCycle(comment = '') {
    const cycle = this.state.currentCycle;
    if (!cycle || cycle.status !== 'waiting_approval') {
      throw new Error('현재 승인 대기 중인 RSI 사이클이 없습니다.');
    }
    if (comment) cycle.ceoComment = comment;
    cycle.status = 'running';
    this.state.running = true;
    const cycleDir = path.join(this.rsiSharedDir, cycle.id);
    this._broadcastRsi();

    this._executeImplementationAndVerify(cycle, cycleDir).catch((err) => {
      this._handleCycleError(cycle, err);
    });
    return this.getPublicState();
  }

  rejectCurrentCycle(reason = '') {
    const cycle = this.state.currentCycle;
    if (!cycle || cycle.status !== 'waiting_approval') {
      throw new Error('현재 반려할 RSI 사이클이 없습니다.');
    }
    cycle.status = 'rejected';
    cycle.error = reason || '대표님 반려(건너뛰기)';
    cycle.completedAt = new Date().toISOString();
    this._appendMemoryLine(`- **[반려됨: ${cycle.id}]** "${cycle.title}" — 사유: ${cycle.error}`);
    this._archiveCurrentCycle();

    this.state.running = false;
    this.state.stage = 'idle';
    this._saveState();
    this._broadcastRsi();

    if (this.state.loopEnabled) {
      this._scheduleNext((this.state.config.cooldownSec || 20) * 1000);
    }
    return this.getPublicState();
  }

  // Stage 4 ~ 6 (스냅샷 백업 -> 자가 구현 -> 자동 검증/롤백 -> 회고 및 세대 승격)
  async _executeImplementationAndVerify(cycle, cycleDir) {
    let snapshotCreated = false;
    try {
      // 4단계: 스냅샷 생성 후 자가 구현 (개발 마금례)
      this.state.stage = 'implement';
      this._broadcastRsi();
      this.createSnapshot(cycle.id);
      snapshotCreated = true;

      const implOut = await this._stageImplement(cycle, cycleDir);
      cycle.changesSummary = implOut.text;

      const diff = this.computeSnapshotDiff(cycle.id);
      cycle.changedFiles = diff.all;

      // 5단계: 결정론적 무결성·문법 검증 + 테스트 담당 검증
      this.state.stage = 'verify';
      this._broadcastRsi();

      const sysCheck = this.verifySystemIntegrity(diff);
      if (!sysCheck.ok) {
        const errDetail = sysCheck.errors.join(' / ');
        this.rollbackSnapshot(cycle.id, `자동 무결성 검증 실패: ${errDetail}`);
        cycle.status = 'rolled_back';
        cycle.error = `자동 검증 실패로 즉시 롤백됨: ${errDetail}`;
        cycle.completedAt = new Date().toISOString();
        this._archiveCurrentCycle();
        this.state.running = false;
        this.state.stage = 'idle';
        this._saveState();

        this.company._recordMessage({
          from: 'tester',
          to: 'user',
          type: 'report',
          text: `⚠️ **[RSI ${cycle.id} 자동 롤백 완료]**\n자가 구현 중 무결성/문법 오류(${errDetail})가 감지되어 직전 스냅샷으로 안전하게 복원했습니다.`
        });
        this._broadcastRsi();
        if (this.state.loopEnabled) {
          this._scheduleNext((this.state.config.cooldownSec || 20) * 1000);
        }
        return;
      }

      const testOut = await this._stageVerifyAgent(cycle, cycleDir, diff);
      cycle.verificationReport = testOut.text;
      if (!testOut.passed) {
        this.rollbackSnapshot(cycle.id, `테스트 에이전트 반려: ${testOut.reason}`);
        cycle.status = 'rolled_back';
        cycle.error = `테스트 검증 반려로 롤백됨: ${testOut.reason}`;
        cycle.completedAt = new Date().toISOString();
        this._archiveCurrentCycle();
        this.state.running = false;
        this.state.stage = 'idle';
        this._saveState();

        this.company._recordMessage({
          from: 'tester',
          to: 'user',
          type: 'report',
          text: `⚠️ **[RSI ${cycle.id} 검증 반려 및 자동 롤백]**\n사유: ${testOut.reason}`
        });
        this._broadcastRsi();
        if (this.state.loopEnabled) {
          this._scheduleNext((this.state.config.cooldownSec || 20) * 1000);
        }
        return;
      }

      // 6단계: 세대 승격 및 진화 기억 기록 (총괄 지화자)
      this.state.stage = 'reflect';
      this._broadcastRsi();
      await this._stageReflect(cycle, cycleDir, diff);

      this.state.generation = cycle.targetGeneration;
      this._cyclesRunInSession += 1;
      cycle.status = 'done';
      cycle.completedAt = new Date().toISOString();

      const filesLabel = cycle.changedFiles.length ? cycle.changedFiles.join(', ') : '문서/프로토콜 점검';
      this._appendMemoryLine(`- **Gen ${this.state.generation} (${cycle.id})**: ${cycle.title} [변경 파일: ${filesLabel}]`);
      this._appendEvolutionDoc(cycle);

      const touchedWeb = cycle.changedFiles.some((f) => f.startsWith('web/'));
      const touchedServer = cycle.changedFiles.some((f) => f.startsWith('server/'));
      cycle.needsServerRestart = touchedServer;

      this._archiveCurrentCycle();
      this.state.running = false;
      this.state.stage = 'idle';
      this._saveState();

      this.company._setBubble('pm', `🧬 Gen ${this.state.generation} 자가 진화 완료! (${cycle.title})`, 'work');
      this.company._recordMessage({
        from: 'pm',
        to: 'user',
        type: 'report',
        text: [
          `🧬 **[RSI Gen ${this.state.generation} 자가 진화 완료 — ${cycle.id}]**`,
          `- **적용 항목**: ${cycle.title}`,
          `- **변경된 시스템 파일(${cycle.changedFiles.length}개)**: ${filesLabel}`,
          touchedServer ? `- **안내**: 백엔드(\`server/\`) 코드가 개선되었습니다. RSI 탭의 **[서버 핫 재시작]** 버튼을 누르면 새 서버 코드가 반영됩니다.` : '',
          touchedWeb ? `- **안내**: 프론트엔드(\`web/\`) 화면이 개선되었습니다.` : ''
        ].filter(Boolean).join('\n')
      });

      this._broadcastRsi();
      if (touchedWeb && this.state.config.autoReloadWeb) {
        this._broadcastRsi('rsi-reload', { generation: this.state.generation, title: cycle.title });
      }

      if (this.state.loopEnabled) {
        this._scheduleNext((this.state.config.cooldownSec || 20) * 1000);
      }
    } catch (err) {
      if (snapshotCreated) {
        try {
          this.rollbackSnapshot(cycle.id, `실행 중 예외 발생: ${err.message}`);
        } catch {}
      }
      await this._handleCycleError(cycle, err);
    }
  }

  async _handleCycleError(cycle, err) {
    if (cycle) {
      cycle.status = 'rolled_back';
      cycle.error = err.message || '알 수 없는 오류';
      cycle.completedAt = new Date().toISOString();
      this._archiveCurrentCycle();
    }
    this.state.running = false;
    this.state.stage = 'idle';
    this._saveState();
    this._broadcastRsi();

    if (this.state.loopEnabled) {
      this._scheduleNext((this.state.config.cooldownSec || 20) * 1000);
    }
  }

  _appendEvolutionDoc(cycle) {
    try {
      const entry = [
        `\n## Gen ${cycle.targetGeneration} (${cycle.id}) — ${cycle.title}`,
        `- **일시**: ${new Date().toLocaleString('ko-KR')}`,
        `- **집중 분야**: ${FOCUS_LABELS[cycle.focus] || cycle.focus}`,
        `- **변경된 파일**: ${cycle.changedFiles.length ? cycle.changedFiles.map((f) => `\`${f}\``).join(', ') : '없음'}`,
        `- **요약**:\n${(cycle.changesSummary || cycle.proposal || '').slice(0, 500)}\n`
      ].join('\n');
      fs.appendFileSync(this.evolutionFile, entry, 'utf8');
    } catch {}
  }

  _allowedScopeDescription() {
    const s = this.state.config.allowedScopes || {};
    const parts = [];
    if (s.roles !== false) parts.push('`roles/` (에이전트 지침서 및 공통 프로토콜)');
    if (s.web !== false) parts.push('`web/` (프론트엔드 UI/CSS/오피스 렌더러)');
    if (s.server !== false) parts.push('`server/` (백엔드 기능·성능, 단 guard.js와 git-policy.js는 절대 수정 금지)');
    return parts.join(', ') || '`roles/_shared/`';
  }

  // --- 각 단계별 에이전트 실행 ---

  async _stageObserve(cycle, cycleDir) {
    const focusDesc = FOCUS_LABELS[cycle.focus] || FOCUS_LABELS.all;
    const customNote = cycle.customPrompt ? `\n- **대표님 특별 지시 테마**: "${cycle.customPrompt}"` : '';

    if (this.company.mode === 'mock') {
      const idea = MOCK_IDEAS[(cycle.targetGeneration - 1) % MOCK_IDEAS.length];
      const title = cycle.customPrompt ? `${cycle.customPrompt} 자가 개선` : idea.title;
      const md = `# [${cycle.id}] RSI 개선 가설 (proposal.md)\n\nTITLE: ${title}\n\n## 1. 진단 배경\n- 집중 영역: ${focusDesc}\n- ${idea.summary}\n\n## 2. 기대 효과\n- ${idea.impact}\n`;
      await this.company.runRsiMockStep('analyst', `[🧬 Gen ${cycle.targetGeneration}] 자기 진단 및 가설 수립 중`, 1100);
      fs.writeFileSync(path.join(cycleDir, 'proposal.md'), md, 'utf8');
      return { title, text: md };
    }

    const prompt = [
      `[🧬 RSI 자가 발전 모드 — 1단계: 자기 진단 및 개선 가설 수립 (${cycle.id}, 목표 세대: Gen ${cycle.targetGeneration})]`,
      `우리 회사(Mada AI Agent Company) 스스로의 시스템 코드와 지침을 점검하여 **작고 확실하며 체감 가치가 높은 개선안 딱 1가지**를 제안할 것.`,
      `- 집중 영역: ${focusDesc}${customNote}`,
      `- 수정 허용 범위: ${this._allowedScopeDescription()}`,
      `- 반드시 먼저 \`roles/_shared/RSI_MEMORY.md\`를 읽어 이미 적용된 개선이나 실패한 시도를 중복 제안하지 말 것.`,
      `- 관련 파일(\`web/\`, \`server/\`, \`roles/\`) 중 필요한 부분만 빠르게 확인한 뒤 \`shared/RSI/${cycle.id}/proposal.md\`에 1페이지 이내로 저장할 것.`,
      `- 답변 첫 줄에 반드시 \`TITLE: <한 줄 개선 제목>\` 형식을 적고 핵심 가설과 수정 대상 파일을 요약할 것.`
    ].join('\n');

    const res = await this.company.runRsiLiveStep('analyst', {
      cycleId: cycle.id,
      gen: cycle.targetGeneration,
      stageLabel: '자기 진단 중',
      prompt,
      readonlySystem: true,
      onAbortRegister: (fn) => { this._activeAbort = fn; }
    });
    this.addRsiCost(res.costUsd);

    const fileText = fs.existsSync(path.join(cycleDir, 'proposal.md'))
      ? fs.readFileSync(path.join(cycleDir, 'proposal.md'), 'utf8')
      : res.text;
    const m = (res.text + '\n' + fileText).match(/TITLE:\s*([^\r\n]+)/i);
    const title = m ? m[1].replace(/[*#`]/g, '').trim().slice(0, 70) : `${cycle.id} 시스템 자가 개선`;
    if (!fs.existsSync(path.join(cycleDir, 'proposal.md'))) {
      fs.writeFileSync(path.join(cycleDir, 'proposal.md'), fileText, 'utf8');
    }
    return { title, text: fileText || res.text };
  }

  async _stageReview(cycle, cycleDir) {
    if (this.company.mode === 'mock') {
      const md = `# [${cycle.id}] 아키텍처·안전성 검토 (review.md)\n- 검토 결과: 적합 (불변 보안 파일 미침범 확인)\n- 기존 DOM 및 API 하위 호환성 유지 가능\n`;
      await this.company.runRsiMockStep('reviewer', `[🧬 Gen ${cycle.targetGeneration}] 안전성 및 호환성 검토 중`, 1000);
      fs.writeFileSync(path.join(cycleDir, 'review.md'), md, 'utf8');
      return { text: md };
    }

    const prompt = [
      `[🧬 RSI 자가 발전 모드 — 2단계: 아키텍처 및 안전성 검토 (${cycle.id})]`,
      `기획 담당이 작성한 \`shared/RSI/${cycle.id}/proposal.md\`("${cycle.title}")를 읽고 실제 코드와 대조해 안전성과 구현 방향을 검토할 것.`,
      `- 절대 불변 보호 파일(\`server/hooks/guard.js\`, \`server/git-policy.js\`, \`config.local.json\`, \`data/\`)을 건드리지 않는지 확인할 것.`,
      `- 수정 허용 범위(${this._allowedScopeDescription()}) 안에서 가장 안전하고 깔끔하게 고칠 구체적인 파일 경로와 함수/위치를 지정해 \`shared/RSI/${cycle.id}/review.md\`에 저장할 것.`,
      `- 핵심 검토 요약을 5줄 이내로 답할 것.`
    ].join('\n');

    const res = await this.company.runRsiLiveStep('reviewer', {
      cycleId: cycle.id,
      gen: cycle.targetGeneration,
      stageLabel: '안전성 검토 중',
      prompt,
      readonlySystem: true,
      onAbortRegister: (fn) => { this._activeAbort = fn; }
    });
    this.addRsiCost(res.costUsd);

    const fileText = fs.existsSync(path.join(cycleDir, 'review.md'))
      ? fs.readFileSync(path.join(cycleDir, 'review.md'), 'utf8')
      : res.text;
    if (!fs.existsSync(path.join(cycleDir, 'review.md'))) {
      fs.writeFileSync(path.join(cycleDir, 'review.md'), fileText, 'utf8');
    }
    return { text: fileText || res.text };
  }

  async _stageImplement(cycle, cycleDir) {
    if (this.company.mode === 'mock') {
      await this.company.runRsiMockStep('developer', `[🧬 Gen ${cycle.targetGeneration}] 자가 코드/지침 반영 중`, 1300);
      // MOCK 모드에서도 실제로 안전한 프로토콜 보조 메모를 shared/RSI 및 roles/_shared/RSI_TIPS.md에 반영해 실제 변경 추적 시연
      const tipsFile = path.join(this.rootDir, 'roles', '_shared', 'RSI_TIPS.md');
      const prev = fs.existsSync(tipsFile) ? fs.readFileSync(tipsFile, 'utf8') : '# RSI 자율 축적 업무 팁 (RSI_TIPS.md)\n\n';
      fs.writeFileSync(tipsFile, prev + `- **[Gen ${cycle.targetGeneration} - ${cycle.id}]** ${cycle.title}\n`, 'utf8');
      const md = `# [${cycle.id}] 자가 구현 내역 (changes.md)\n- 적용 항목: ${cycle.title}\n- 반영 파일: \`roles/_shared/RSI_TIPS.md\`\n`;
      fs.writeFileSync(path.join(cycleDir, 'changes.md'), md, 'utf8');
      return { text: md };
    }

    const ceoExtra = cycle.ceoComment ? `\n- 대표님 승인 코멘트: "${cycle.ceoComment}"` : '';
    const prompt = [
      `[🧬 RSI 자가 발전 모드 — 4단계: 자가 코드/지침 구현 (${cycle.id}, Gen ${cycle.targetGeneration})]`,
      `\`shared/RSI/${cycle.id}/proposal.md\`와 \`shared/RSI/${cycle.id}/review.md\`를 바탕으로 우리 회사의 실제 시스템 파일을 직접 수정해 "${cycle.title}" 개선을 구현할 것.${ceoExtra}`,
      `- 수정 허용 범위: ${this._allowedScopeDescription()}`,
      `- 주의사항:`,
      `  1. \`server/hooks/guard.js\`, \`server/git-policy.js\`, \`config.local.json\`, \`data/\`는 절대 수정 금지.`,
      `  2. \`web/index.html\` 수정 시 기존 필수 ID(\`#officeCanvas\`, \`#chatInput\`, \`#leftSidebar\`, \`#settingsModal\`, \`#tabRsiBtn\`)를 절대 지우지 말 것.`,
      `  3. 수정 후 반드시 \`node --check\` 등으로 문법 이상이 없는지 확인하고, 변경 내역을 \`shared/RSI/${cycle.id}/changes.md\`에 적을 것.`
    ].join('\n');

    const res = await this.company.runRsiLiveStep('developer', {
      cycleId: cycle.id,
      gen: cycle.targetGeneration,
      stageLabel: '자가 구현 중',
      prompt,
      readonlySystem: false,
      onAbortRegister: (fn) => { this._activeAbort = fn; }
    });
    this.addRsiCost(res.costUsd);

    const fileText = fs.existsSync(path.join(cycleDir, 'changes.md'))
      ? fs.readFileSync(path.join(cycleDir, 'changes.md'), 'utf8')
      : res.text;
    if (!fs.existsSync(path.join(cycleDir, 'changes.md'))) {
      fs.writeFileSync(path.join(cycleDir, 'changes.md'), fileText, 'utf8');
    }
    return { text: fileText || res.text };
  }

  async _stageVerifyAgent(cycle, cycleDir, diff) {
    if (this.company.mode === 'mock') {
      await this.company.runRsiMockStep('tester', `[🧬 Gen ${cycle.targetGeneration}] 무결성 및 회귀 검증 중`, 950);
      const md = `# [${cycle.id}] 검증 리포트 (verification.md)\n- 자동 문법 및 무결성 검사: PASS\n- 변경된 파일(${diff.all.length}개): ${diff.all.join(', ')}\n- 최종 판정: [VERDICT: PASS]\n`;
      fs.writeFileSync(path.join(cycleDir, 'verification.md'), md, 'utf8');
      return { passed: true, text: md };
    }

    const prompt = [
      `[🧬 RSI 자가 발전 모드 — 5단계: 변경 코드 검증 (${cycle.id})]`,
      `개발 담당이 수정한 파일 목록: ${diff.all.length ? diff.all.join(', ') : '(시스템 파일 변경 없음)'}`,
      `\`shared/RSI/${cycle.id}/changes.md\`와 실제 변경된 파일을 확인하여 기존 기능을 망가뜨리거나 치명적 버그가 없는지 검증할 것.`,
      `- 결과를 \`shared/RSI/${cycle.id}/verification.md\`에 기록할 것.`,
      `- 문제가 없으면 답변 맨 마지막 줄에 \`[VERDICT: PASS]\`를 적고, 롤백해야 할 치명적 결함이 있으면 \`[VERDICT: FAIL] 사유\`를 적을 것.`
    ].join('\n');

    const res = await this.company.runRsiLiveStep('tester', {
      cycleId: cycle.id,
      gen: cycle.targetGeneration,
      stageLabel: '자가 검증 중',
      prompt,
      readonlySystem: true,
      onAbortRegister: (fn) => { this._activeAbort = fn; }
    });
    this.addRsiCost(res.costUsd);

    const failMatch = res.text.match(/\[VERDICT:\s*FAIL\]\s*(.*)/i);
    if (failMatch) {
      return { passed: false, reason: failMatch[1].trim() || '테스트 검증 불통과', text: res.text };
    }
    return { passed: true, text: res.text };
  }

  async _stageReflect(cycle, cycleDir, diff) {
    if (this.company.mode === 'mock') {
      await this.company.runRsiMockStep('pm', `[🧬 Gen ${cycle.targetGeneration}] 진화 계보 기록 중`, 700);
      return;
    }
    this.company._recordActivity('pm', `[🧬 Gen ${cycle.targetGeneration}] 진화 완료 승인 (${diff.all.length}개 파일 반영)`);
  }
}

module.exports = { RSIEngine, FOCUS_LABELS, STAGE_LABELS };
