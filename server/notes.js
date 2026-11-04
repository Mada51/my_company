'use strict';
// 직원 답변 해석: 업무 쪽지 블록, 판정 줄, 총괄의 업무 계획(JSON)

const ROLE_ALIASES = {
  pm: 'pm', 총괄: 'pm',
  analyst: 'analyst', 기획: 'analyst',
  reviewer: 'reviewer', 개발검토: 'reviewer',
  developer: 'developer', 개발: 'developer',
  tester: 'tester', 테스트: 'tester',
  designer: 'designer', 디자인: 'designer',
  ceo: 'ceo', 대표: 'ceo',
};
const KINDS = ['요청', '보고', '메모'];

// [쪽지] ... [/쪽지] 블록을 꺼내고, 블록을 뺀 본문을 돌려준다.
// 형식이 깨진 블록은 errors에 담고 본문에 그대로 남긴다.
function parseNotes(text, { resolveName } = {}) {
  const notes = [];
  const errors = [];
  const body = String(text || '').replace(/\[쪽지\]([\s\S]*?)\[\/쪽지\]/g, (whole, inner) => {
    const field = (name) => {
      const m = inner.match(new RegExp(`^\\s*${name}\\s*[:：]\\s*(.+)$`, 'm'));
      return m ? m[1].trim() : null;
    };
    const toRaw = field('받는\\s*사람');
    const kind = field('종류');
    const m = inner.match(/^\s*내용\s*[:：]\s*([\s\S]+)$/m);
    const content = m ? m[1].trim() : null;
    let to = toRaw && (ROLE_ALIASES[toRaw.split(/[\s(]/)[0]] || (resolveName && resolveName(toRaw)));
    if (!to || !content) {
      errors.push({ raw: whole.trim(), reason: !to ? `받는사람 해석 실패: ${toRaw}` : '내용 없음' });
      return whole;
    }
    notes.push({ to, kind: KINDS.includes(kind) ? kind : '메모', text: content });
    return '';
  });
  return { notes, errors, body: body.trim() };
}

const VERDICT_RE = /판정\s*[:：]\s*\**\s*(통과|실패|실행\s*불가|승인|반려)/g;

// 마지막 "판정: X" 줄을 찾는다. 없으면 null.
function parseVerdict(text) {
  let last = null;
  for (const m of String(text || '').matchAll(VERDICT_RE)) last = m[1].replace(/\s+/g, '');
  return last;
}

const TYPES = ['research', 'simple', 'risky'];

// 총괄 답변 속 JSON 계획을 찾는다. ```json 블록 우선, 없으면 첫 { ... } 덩어리.
function parsePlan(text) {
  const s = String(text || '');
  const candidates = [];
  for (const m of s.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) candidates.push(m[1]);
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(s.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const p = JSON.parse(c);
      if (p && TYPES.includes(p.type)) {
        return {
          type: p.type,
          title: String(p.title || '').slice(0, 40),
          review: !!p.review,
          design: !!p.design,
          test: p.test === undefined || p.test === null ? null : !!p.test,
          briefs: p.briefs && typeof p.briefs === 'object' ? p.briefs : {},
          note: typeof p.note === 'string' ? p.note : '',
        };
      }
    } catch {}
  }
  return null;
}

module.exports = { parseNotes, parseVerdict, parsePlan, ROLE_ALIASES };
