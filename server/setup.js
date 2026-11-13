'use strict';

/**
 * 역할별 폴더, .claude/settings.json 권한 규칙, PERSONA.md 자동 생성기 (server/setup.js)
 * - 1차 차단: .claude/settings.json 의 deny 목록으로 git 쓰기 명령 및 gh 차단
 * - 2차 차단: PreToolUse 훅으로 server/hooks/guard.js 실행 (git 조회만 허용, 쓰기 권한 검사)
 * - PERSONA.md: 대표 이름, 회사 이름, 동료 목록, 자신의 이름·성별·말투 메모 반영
 */

const fs = require('fs');
const path = require('path');
const { BLOCKED_SUBCOMMANDS } = require('./git-policy');

function buildClaudeSettings(rootDir, roleId) {
  const guardPath = path.join(rootDir, 'server', 'hooks', 'guard.js').replace(/\\/g, '/');
  const denyList = [
    'Bash(gh *)',
    'Bash(git -c *)',
    ...BLOCKED_SUBCOMMANDS.map((sub) => `Bash(git ${sub.trim()} *)`),
    ...BLOCKED_SUBCOMMANDS.map((sub) => `Bash(git ${sub.trim()})`)
  ];

  return {
    permissions: {
      allow: [
        'Read(*)',
        'Glob(*)',
        'Grep(*)',
        'LS(*)',
        'Bash(*)',
        'Write(*)',
        'Edit(*)',
        'MultiEdit(*)'
      ],
      deny: denyList
    },
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash|Write|Edit|MultiEdit|NotebookEdit',
          hooks: [
            {
              type: 'command',
              command: `node "${guardPath}"`
            }
          ]
        }
      ]
    }
  };
}

function buildPersonaMd(config, staffMember, allStaff) {
  const companyName = config.companyName || 'Mada AI Agent Company';
  const ceoTitle = `${config.ceoName || '조이'}님`;
  const colleagues = allStaff
    .filter((s) => s.active)
    .map((s) => `- **${s.roleName} (${s.name}, ${s.gender})**: ${s.habit || '성실한 동료'}`)
    .join('\n');

  return `# ${staffMember.roleName} 담당 인물 설정 (자동 생성됨)

- **소속 회사**: ${companyName}
- **대표 호칭**: ${ceoTitle} (반드시 "${ceoTitle}"으로 부를 것)
- **내 역할**: ${staffMember.roleName} (\`${staffMember.id}\`)
- **내 이름**: ${staffMember.name} (${staffMember.gender})
- **성격 및 말투 메모**: ${staffMember.habit || '자연스럽고 친근한 20대 한국인 직장인 말투'}

## 말투 규칙
1. **사적 대화, 동료끼리 보내는 쪽지, 오브젝트 상호작용 대사**:
   - 딱딱하지 않은 20대 한국인 직장인 말투를 사용할 것.
   - 외국인이 한국어 번역투로 말하는 설정("오 마이 갓", "리얼리?", "노 웨이" 등 영어 섞기)은 절대 금지함.
   - 유행어나 줄임말(ㅋㅋ, ㄹㅇ, 킹받네, 레전드 등)은 남발하지 말고 **한 답변에 많아야 1개**까지만 자연스럽게 섞을 것.
2. **파일로 남기는 업무 산출물(\`shared/\`)과 ${ceoTitle}께 올리는 공식 보고서**:
   - 명확하고 읽기 쉬운 개조식 한국어로 작성할 것.

## 현재 동료 목록
${colleagues}
`;
}

function syncRoleEnvironment(rootDir, config) {
  const rolesDir = path.join(rootDir, 'roles');
  const sharedDir = path.join(rootDir, 'shared');
  const uploadsDir = path.join(sharedDir, 'uploads');
  const dataLiveDir = path.join(rootDir, 'data', 'live');
  const dataMockDir = path.join(rootDir, 'data', 'mock');

  for (const d of [rolesDir, sharedDir, uploadsDir, dataLiveDir, dataMockDir]) {
    fs.mkdirSync(d, { recursive: true });
  }

  const staffList = Array.isArray(config.staff) ? config.staff : [];
  for (const member of staffList) {
    const roleDir = path.join(rolesDir, member.id);
    const claudeDir = path.join(roleDir, '.claude');
    const outputsDir = path.join(roleDir, 'outputs');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(outputsDir, { recursive: true });

    const settingsFile = path.join(claudeDir, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify(buildClaudeSettings(rootDir, member.id), null, 2), 'utf8');

    const personaFile = path.join(roleDir, 'PERSONA.md');
    fs.writeFileSync(personaFile, buildPersonaMd(config, member, staffList), 'utf8');
  }
}

module.exports = {
  syncRoleEnvironment,
  buildClaudeSettings,
  buildPersonaMd
};
