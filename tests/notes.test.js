'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseNotes, parseVerdict, parsePlan } = require('../server/notes');

test('쪽지 블록 파싱: 역할ID·한글 역할명·이름', () => {
  const text = [
    '수정 끝났어요.',
    '[쪽지]\n받는사람: tester\n종류: 요청\n내용: calc.js 테스트 부탁\n[/쪽지]',
    '[쪽지]\n받는 사람: 총괄\n종류: 보고\n내용: 끝\n[/쪽지]',
    '[쪽지]\n받는사람: 임춘배\n종류: 메모\n내용: 이름으로도 됨\n[/쪽지]',
  ].join('\n');
  const r = parseNotes(text, { resolveName: (n) => (n === '임춘배' ? 'tester' : null) });
  assert.deepStrictEqual(r.notes.map((n) => [n.to, n.kind]), [['tester', '요청'], ['pm', '보고'], ['tester', '메모']]);
  assert.strictEqual(r.body, '수정 끝났어요.');
  assert.deepStrictEqual(r.errors, []);
});

test('깨진 쪽지는 오류로 모으고 본문에 남김', () => {
  const r = parseNotes('[쪽지]\n받는사람: 누구\n내용: x\n[/쪽지]');
  assert.strictEqual(r.notes.length, 0);
  assert.strictEqual(r.errors.length, 1);
  assert.match(r.body, /\[쪽지\]/);
});

test('판정 줄: 마지막 판정을 쓴다', () => {
  assert.strictEqual(parseVerdict('판정: 실패\n다시 해봄\n판정: 통과'), '통과');
  assert.strictEqual(parseVerdict('**판정: 실행 불가**'), '실행불가');
  assert.strictEqual(parseVerdict('판정：반려'), '반려');
  assert.strictEqual(parseVerdict('결과 좋음'), null);
});

test('총괄 계획 JSON 파싱', () => {
  const p = parsePlan('오케이\n```json\n{"type":"risky","title":"이중화","review":true,"briefs":{"analyst":"a"}}\n```');
  assert.strictEqual(p.type, 'risky');
  assert.strictEqual(p.review, true);
  assert.strictEqual(p.test, null);
  assert.strictEqual(parsePlan('{"type":"simple","test":true}').test, true);
  assert.strictEqual(parsePlan('계획 없음'), null);
  assert.strictEqual(parsePlan('```json\n{"type":"weird"}\n```'), null);
});
