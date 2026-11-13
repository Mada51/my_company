#!/usr/bin/env node
'use strict';

/**
 * Antigravity 대화 세션 & 아티팩트 내보내기 도구 (tools/export-session.js)
 * - 현재 기기(~/.gemini/antigravity/brain/*)에서 이 프로젝트(agent_company / my_company)와 관련된
 *   Antigravity 대화 기록(transcript_full.jsonl / transcript.jsonl)과 아티팩트(.html/.md)를 찾아
 *   .agents/sessions/ 폴더로 추출함.
 * - OS별 절대 경로 링크(file:///...)를 저장소 상대 경로(../../...)로 자동 치환하여
 *   맥북(macOS)과 윈도우(Windows) 양쪽 Antigravity에서 클릭 시 바로 파일이 열리도록 변환함.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, '.agents', 'sessions');
const ARTIFACTS_OUT_DIR = path.join(OUT_DIR, 'artifacts');

function normalizeLinksAndMask(text) {
  const rootForward = ROOT.replace(/\\/g, '/').replace(/\/+$/, '');
  const escapedRoot = rootForward.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const currentRootRegex = new RegExp(`file:///?${escapedRoot}/`, 'gi');

  return String(text || '')
    .replace(/gh[pousr]_[A-Za-z0-9_]{16,}/g, 'gho_***REDACTED***')
    .replace(/sk-ant-[A-Za-z0-9_-]{16,}/g, 'sk-ant-***REDACTED***')
    .replace(/AIza[0-9A-Za-z_-]{25,}/g, 'AIza***REDACTED***')
    .replace(currentRootRegex, '../../')
    .replace(/file:\/\/\/?[a-zA-Z]:\/WorkEUN\/MyProject\/agent_company\//gi, '../../');
}

function extractUserText(raw) {
  const s = String(raw || '');
  const m = s.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
  if (m) return m[1].trim();
  if (s.includes('<SYSTEM_MESSAGE>') && !s.includes('<USER_REQUEST>')) return '';
  return s
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g, '')
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/g, '')
    .trim();
}

function formatKst(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
  } catch {
    return iso;
  }
}

function findMatchingTranscripts() {
  const brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  if (!fs.existsSync(brainDir)) return [];

  const results = [];
  for (const convId of fs.readdirSync(brainDir)) {
    const convDir = path.join(brainDir, convId);
    const logsDir = path.join(convDir, '.system_generated', 'logs');
    const fullPath = path.join(logsDir, 'transcript_full.jsonl');
    const compactPath = path.join(logsDir, 'transcript.jsonl');
    const target = fs.existsSync(fullPath) ? fullPath : (fs.existsSync(compactPath) ? compactPath : null);
    if (!target) continue;

    try {
      const fd = fs.openSync(target, 'r');
      const buf = Buffer.alloc(120 * 1024);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const head = buf.slice(0, bytesRead).toString('utf8');
      if (head.includes('agent_company') || head.includes('my_company') || head.includes('Mada AI Agent Company')) {
        const stat = fs.statSync(target);
        results.push({ convId, convDir, filePath: target, mtimeMs: stat.mtimeMs });
      }
    } catch {}
  }

  return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function copySessionArtifacts(convDir, shortId) {
  const copied = [];
  if (!fs.existsSync(convDir)) return copied;
  for (const entry of fs.readdirSync(convDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(html|md|svg)$/i.test(entry.name)) continue;
    const dstDir = path.join(ARTIFACTS_OUT_DIR, shortId);
    fs.mkdirSync(dstDir, { recursive: true });
    const src = path.join(convDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    fs.copyFileSync(src, dst);
    copied.push(`./artifacts/${shortId}/${entry.name}`);
  }
  return copied;
}

function exportTranscript({ convId, convDir, filePath }) {
  const rawLines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  const turns = [];
  let firstTime = null;
  let lastTime = null;

  for (const line of rawLines) {
    if (!line.trim()) continue;
    try {
      const step = JSON.parse(line);
      if (step.created_at) {
        if (!firstTime) firstTime = step.created_at;
        lastTime = step.created_at;
      }

      if (step.type === 'USER_INPUT') {
        const txt = extractUserText(step.content);
        if (txt) {
          turns.push({ role: 'user', time: step.created_at, text: normalizeLinksAndMask(txt) });
        }
      } else if (step.type === 'PLANNER_RESPONSE' && step.content && String(step.content).trim()) {
        turns.push({ role: 'assistant', time: step.created_at, text: normalizeLinksAndMask(String(step.content).trim()) });
      }
    } catch {}
  }

  if (turns.length === 0) return null;

  const shortId = convId.slice(0, 8);
  const copiedArtifacts = copySessionArtifacts(convDir, shortId);
  const platformName = process.platform === 'darwin' ? 'MacBook (macOS)' : process.platform === 'win32' ? 'Windows PC' : 'Linux VM';

  const mdLines = [
    `# 💬 Antigravity 작업 세션 대화록 (${shortId})`,
    ``,
    `- **세션 ID**: \`${convId}\``,
    `- **추출 기기**: ${platformName}`,
    `- **기간**: ${formatKst(firstTime)} ~ ${formatKst(lastTime)}`,
    `- **총 대화 수**: ${turns.length}턴`,
    ...(copiedArtifacts.length
      ? [`- **첨부 아티팩트**: ${copiedArtifacts.map((p) => `[${path.basename(p)}](${p})`).join(', ')}`]
      : []),
    ``,
    `> 💡 **맥북 / 다른 기기 Antigravity에서 이 세션을 보며 이어서 작업하는 법**:`,
    `> 1. 에디터 탭에 이 파일(\`.agents/sessions/latest-session.md\`)을 열어두면 이전 대화 전체 내용을 그대로 보실 수 있습니다 (\`Cmd+Shift+V\`로 마크다운 미리보기).`,
    `> 2. 새 채팅창에서 \`@.agents/sessions/latest-session.md 이어서 작업하자\` 라고 한 줄만 입력하면 이전 세션의 모든 맥락을 100% 이어받습니다!`,
    ``,
    `---`,
    ``
  ];

  let turnNo = 0;
  for (const t of turns) {
    if (t.role === 'user') {
      turnNo += 1;
      mdLines.push(`## 🙋‍♂️ 질문 #${turnNo} (${formatKst(t.time)})`);
      mdLines.push('');
      mdLines.push(t.text);
      mdLines.push('');
    } else {
      mdLines.push(`### 🤖 Antigravity 답변 (${formatKst(t.time)})`);
      mdLines.push('');
      mdLines.push(t.text);
      mdLines.push('');
      mdLines.push('---');
      mdLines.push('');
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const archiveFile = path.join(OUT_DIR, `session-${shortId}.md`);
  const content = mdLines.join('\n');
  fs.writeFileSync(archiveFile, content, 'utf8');
  return { convId, shortId, archiveFile, turnsCount: turns.length, content };
}

function exportAllProjectSessions() {
  const matches = findMatchingTranscripts();
  if (matches.length === 0) {
    console.log('[session:export] 현재 기기에서 프로젝트 관련 Antigravity 세션을 찾지 못했습니다.');
    return [];
  }

  const exported = [];
  for (const m of matches) {
    const out = exportTranscript(m);
    if (out) exported.push(out);
  }

  if (exported.length > 0) {
    const latest = exported[0];
    fs.writeFileSync(path.join(OUT_DIR, 'latest-session.md'), latest.content, 'utf8');
    console.log(`✅ [session:export] ${exported.length}개 세션 및 아티팩트 추출 완료! 최신 세션(${latest.shortId}, ${latest.turnsCount}턴) -> .agents/sessions/latest-session.md`);
  }
  return exported;
}

if (require.main === module) {
  exportAllProjectSessions();
}

module.exports = { exportAllProjectSessions };
