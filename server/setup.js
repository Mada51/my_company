'use strict';
// 서버 시작 시 역할 폴더를 준비한다.
//  - roles/<역할>/.claude/settings.json : 1차 거부 규칙 + 2차 검사 훅 등록 (PC마다 경로가 달라 git 제외)
//  - roles/<역할>/PERSONA.md            : 설정의 이름·말투로 자동 생성 (git 제외)
//  - roles/<역할>/outputs/, shared/

const fs = require('fs');
const path = require('path');
const { ROLE_IDS } = require('./config');
const { DENY_RULES } = require('./git-policy');
const { isEmployed } = require('./staff');

function hookCommand(root, role) {
  const q = (s) => JSON.stringify(s);
  const guard = path.join(root, 'server', 'hooks', 'guard.js');
  const log = path.join(root, 'data', 'live', 'guard.jsonl');
  return `${q(process.execPath)} ${q(guard)} --role ${role} --root ${q(root)} --log ${q(log)}`;
}

function roleSettings(root, role) {
  return {
    permissions: { deny: DENY_RULES },
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit',
          hooks: [{ type: 'command', command: hookCommand(root, role) }],
        },
      ],
    },
  };
}

function personaText(config, role) {
  const r = config.roles[role];
  if (!isEmployed(config, role)) return `# 인물 설정 (자동 생성)\n\n- ${r.title} 자리는 공석. 채용하면 다시 만들어진다.\n`;
  const ceo = `${config.ceoName}님`;
  const lines = [
    '# 인물 설정 (자동 생성 — 직접 고치지 말고 설정에서 바꿀 것)',
    '',
    `- 회사: ${config.companyName}`,
    `- 대표: ${ceo} (대표를 부를 때는 항상 "${ceo}")`,
    `- 나: ${r.title} 담당 ${r.name}`,
  ];
  if (r.gender) lines.push(`- 성별: ${r.gender}`);
  if (r.toneMemo) lines.push(`- 성격·말투: ${r.toneMemo} (입버릇은 가끔만, 한 답변에 많아야 한 번)`);
  lines.push('', '## 동료');
  for (const id of ROLE_IDS) {
    if (id === role || !isEmployed(config, id)) continue;
    const o = config.roles[id];
    lines.push(`- ${o.title}: ${o.name} (역할 ID ${id})`);
  }
  return lines.join('\n') + '\n';
}

function writeIfChanged(file, text) {
  try {
    if (fs.readFileSync(file, 'utf8') === text) return false;
  } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

function setupRoles(root, config) {
  fs.mkdirSync(path.join(root, 'shared'), { recursive: true });
  for (const role of ROLE_IDS) {
    const dir = path.join(root, 'roles', role);
    fs.mkdirSync(path.join(dir, 'outputs'), { recursive: true });
    writeIfChanged(path.join(dir, '.claude', 'settings.json'), JSON.stringify(roleSettings(root, role), null, 2) + '\n');
    writeIfChanged(path.join(dir, 'PERSONA.md'), personaText(config, role));
  }
}

module.exports = { setupRoles, roleSettings, personaText };
