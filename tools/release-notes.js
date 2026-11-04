#!/usr/bin/env node
'use strict';
// 릴리스 노트 도구 (SPEC §13)
//   node tools/release-notes.js --check v0.1.0   태그와 package.json 버전이 같은지, CHANGELOG에 그 버전이 배포 상태로 있는지 확인
//   node tools/release-notes.js v0.1.0           CHANGELOG에서 그 버전 본문만 출력 (gh release create --notes-file 용)
//   --root <폴더>                                 회사 폴더 (기본: 이 파일 기준 상위 폴더)

const fs = require('fs');
const path = require('path');

function args(argv) {
  const out = { check: false, tag: null, root: path.resolve(__dirname, '..') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--check') out.check = true;
    else if (argv[i] === '--root') out.root = path.resolve(argv[++i]);
    else out.tag = argv[i];
  }
  return out;
}

// "## [0.1.0] - 2026-11-04" 또는 "## [0.1.0] - 미배포" 단위로 나눈다
function sections(text) {
  const out = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^##\s+\[(\d+\.\d+\.\d+)\](.*)$/);
    if (m) {
      cur = { version: m[1], title: m[2].trim(), body: [] };
      out.push(cur);
    } else if (cur) cur.body.push(line);
  }
  return out.map((s) => ({ ...s, body: s.body.join('\n').trim(), unreleased: /미배포/.test(s.title) }));
}

function run(argv) {
  const a = args(argv);
  if (!a.tag || !/^v\d+\.\d+\.\d+$/.test(a.tag)) return { code: 2, err: '사용법: node tools/release-notes.js [--check] v<부>.<수>.<수>' };
  const version = a.tag.slice(1);
  const pkg = JSON.parse(fs.readFileSync(path.join(a.root, 'package.json'), 'utf8'));
  let changelog = '';
  try {
    changelog = fs.readFileSync(path.join(a.root, 'CHANGELOG.md'), 'utf8');
  } catch {
    return { code: 1, err: 'CHANGELOG.md 없음' };
  }
  const sec = sections(changelog).find((s) => s.version === version);
  if (a.check) {
    if (pkg.version !== version) return { code: 1, err: `태그 ${a.tag}와 package.json 버전 ${pkg.version}이 다름` };
    if (!sec) return { code: 1, err: `CHANGELOG.md에 [${version}] 항목이 없음` };
    if (sec.unreleased) return { code: 1, err: `CHANGELOG.md의 [${version}]이 아직 '미배포'. 날짜로 바꾼 뒤 태그를 다시 붙일 것` };
    if (!sec.body) return { code: 1, err: `CHANGELOG.md의 [${version}] 본문이 비어 있음` };
    return { code: 0, out: `확인 완료: ${a.tag} = package.json ${pkg.version}, CHANGELOG [${version}] ${sec.title.replace(/^-\s*/, '')}` };
  }
  if (!sec) return { code: 1, err: `CHANGELOG.md에 [${version}] 항목이 없음` };
  return { code: 0, out: sec.body };
}

if (require.main === module) {
  const r = run(process.argv.slice(2));
  if (r.out) console.log(r.out);
  if (r.err) console.error(r.err);
  process.exit(r.code);
}

module.exports = { run, sections };
