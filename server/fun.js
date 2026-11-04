'use strict';
// 사무실 놀이 대사: 책장 책 추천, 테이블 스몰톡을 사적 대화 모델로 짧게 만든다.
// 화면은 최대 1.5초만 기다리고, 늦거나 실패하면 준비된 대사를 쓴다.

const fs = require('fs');
const path = require('path');

const TOPICS = [
  '주말에 한 일', '요즘 빠진 음식', '최근 본 드라마', '출근길에 생긴 일', '다음 휴가 계획', '고양이랑 강아지',
  '편의점 신상', '운동 작심삼일', '최애 카페 메뉴', '어릴 때 꿈', '요즘 듣는 노래', '이사 고민',
  '비 오는 날 하는 일', '퇴근 후 루틴', '첫 월급으로 산 것', '최근 산 물건 후기',
];

function bookPrompt(role) {
  return [
    `너는 ${role.title} 담당 ${role.name}(${role.toneMemo || '20대 직원'})이야.`,
    '자료실 책장 앞에서 동료에게 책 한 권을 추천하는 한마디를 해.',
    '실제로 있는 책 제목을 넣고, 40자 이내 한 줄, 해요체, 영어 금지. 대사만 출력해.',
  ].join('\n');
}

function smalltalkPrompt(a, b) {
  const topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
  return {
    topic,
    prompt: [
      `회사 탕비실 테이블에서 ${a.name}(${a.title}, ${a.toneMemo || ''})와 ${b.name}(${b.title}, ${b.toneMemo || ''})가 나누는 잡담 6줄을 써.`,
      `주제: ${topic}. 업무 얘기 금지. 영어 금지. 유행어는 전체에서 많아야 한 번.`,
      `두 사람이 번갈아 말하고 ${a.name}가 먼저 시작해. 각 줄 35자 이내.`,
      `형식은 줄마다 "이름: 대사" 만 출력해.`,
    ].join('\n'),
  };
}

// "이름: 대사" 줄을 [{ role, text }]로. 이름이 안 맞으면 번갈아 배정.
function parseSmalltalk(text, a, b) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const out = [];
  for (const l of lines) {
    const m = l.match(/^\**([^:：*]{1,12})\**\s*[:：]\s*(.+)$/);
    if (!m) continue;
    const who = m[1].includes(b.name) ? b.id : m[1].includes(a.name) ? a.id : (out.length % 2 ? b.id : a.id);
    out.push({ role: who, text: m[2].replace(/^["“]|["”]$/g, '').slice(0, 60) });
    if (out.length === 6) break;
  }
  return out.length >= 4 ? out : null;
}

// 복사기: 최근에 만든 산출물 파일 이름 (첨부 폴더 제외)
function recentFiles(sharedDir, limit = 5) {
  const files = [];
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!(depth === 0 && e.name === 'uploads') && depth < 3) walk(p, depth + 1);
      } else if (!e.name.startsWith('.')) {
        try {
          files.push({ name: e.name, mtime: fs.statSync(p).mtimeMs });
        } catch {}
      }
    }
  };
  walk(sharedDir, 0);
  return files.sort((x, y) => y.mtime - x.mtime).slice(0, limit).map((f) => f.name);
}

module.exports = { bookPrompt, smalltalkPrompt, parseSmalltalk, recentFiles, TOPICS };
