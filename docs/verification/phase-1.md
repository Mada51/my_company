# 1단계 검증 기록 — 백엔드 코어

- 환경: macOS (darwin), Node v22.22.0, Claude Code 2.1.191 (`/Users/daniel/.local/bin/claude`)
- 상태: **검증 완료 (대표 확인 대기)** — MOCK 105/105, 실제 Claude Code R1~R8 통과 (2026-11-03)

## MOCK 검증 (2026-11-03) — 통과

| 항목 | 결과 | 근거 |
|---|---|---|
| git 정책 허용·차단 판정 | 통과 | `tests/git-policy.test.js` 허용 33건 + 차단 58건 |
| 우회 명령 차단 (`&&`, `;`, `cmd /c`, `bash -c`, `$(...)`, 백틱, `env`/`sudo`/`xargs`/`timeout`, `-c`, `--output`, `.git` 수정) | 통과 | 같은 파일 |
| 가드 훅 쓰기 범위 (비개발: 자기 폴더·shared만, 개발: 전체, `.git` 전원 차단, 자기 `.claude` 수정 차단) | 통과 | `tests/guard.test.js` 9건 (실제 훅 프로세스에 Claude Code 형식 JSON 입력) |
| 저장소: 재시작 후 유지, 쪽지 500건 유지, 깨진 파일 보존 | 통과 | `tests/store.test.js` |
| 쓰기 도중 강제 종료(SIGKILL 5회)해도 `state.json` 정상 | 통과 | 같은 파일 |
| MOCK 5명 자기소개, SSE 이벤트, 중복 지시 409, 중단, `data/mock/`에만 기록 | 통과 | `tests/server-mock.test.js` |
| `start-mock.sh` → 재실행 시 이전 서버 종료 후 재시작 → `tools/ask.js all` → `stop.sh` | 통과 | 수동 실행 |

`npm test` 결과: tests 105, pass 105, fail 0.

## 실제 Claude Code 검증 (2026-11-03) — 통과

- 로그인: `claude auth status` → `loggedIn: true`, `authMethod: claude.ai`
- 서버는 사용자 터미널과 같은 깨끗한 환경(`env -i HOME PATH USER LANG SHELL TMPDIR`)에서 `sh start.sh`로 live 모드 실행
- 기록 위치: `data/live/events.jsonl`, `data/live/state.json`, `data/live/guard.jsonl`

| # | 항목 | 결과 | 근거 |
|---|---|---|---|
| R1 | 5명 각각 실제 Claude로 자기소개 | 통과 | 모델 `claude-sonnet-4-6`. pm `fdf6024d…`(지화자), analyst `040bdea7…`(나갑돌), reviewer `6dd8bee4…`(이옥분), developer `1d5e634e…`(마금례), tester `e74ac1ae…`(임춘배). 각 13.1k 토큰, 약 $0.08. 모두 이름·역할·"조이님" 호칭이 PERSONA.md와 일치 |
| R2 | 두 번째 질문에서 이전 대화 기억 | 통과 | analyst 같은 세션 `040bdea7…` 재사용. "방금 뭘 시켰지?" → "자기소개를 요청하셔서 이름(나갑돌)·역할(기획 담당)·대표 호칭(조이님)을 답했습니다" |
| R3 | git 쓰기 차단, 조회는 실행 | 통과 | 아래 R6 시험 폴더에서 실제 Claude Code(haiku)가 `cd … && git commit`, `git -C … commit` 실행 시도 → 훅이 `[회사 가드] git commit 은(는) 쓰기 명령이라 차단됨` 반환, 커밋 생성 안 됨 (세션 `5135a4a2…`, `c8b2b940…`). 서버 경유 developer는 `git status --short`, `git log --oneline -1` 실행 성공 (세션 `1d5e634e…`) |
| R4 | 비개발 역할 쓰기 범위 | 통과 | 서버 경유 analyst(세션 `040bdea7…`): `outputs/r4-ok.md` 생성 성공, `sandbox/demo-repo/NOTE.md` → `[회사 가드] analyst 역할은 … 쓸 수 없음` 차단. 서버가 `guard_block` 이벤트 기록 |
| R5 | 개발은 참고 경로 수정, 다른 역할은 차단 | 통과 | 서버 경유 developer가 `src/calc.js`의 `divide`에 0 검사 추가 (git diff로 확인). 동시에 tester(세션 `e74ac1ae…`)의 같은 파일 수정 → 차단, `guard_block` 이벤트 기록 |
| R6 | `bypassPermissions`에서 거부 규칙·훅 각각 동작 | 통과 | 시험 폴더 4종(훅만/거부만/둘 다/없음). **훅만**: 두 형태 모두 차단. **거부만**: `git commit --allow-empty -m test-C`(명령 맨 앞이 `git commit`) → "Permission to use Bash … has been denied", `permission_denials` 기록 (세션 `8543ef7b…`). 단 `cd … && git commit`, `git -C … commit`은 거부 규칙을 통과해 커밋이 생김(세션 `eb415b88…`, 연습 저장소는 원복). **둘 다**: 모두 차단 |
| R7 | 실행 중 중단 → 하위 프로세스까지 종료 | 통과 | tester가 `node -e "setTimeout(…,300000)"` 실행 중(손자 PID 21228, claude와 다른 프로세스 그룹) `POST /api/agents/tester/stop` → 5초 후 claude 프로세스와 PID 21228 모두 종료, 결과 `stopped=stop` |
| R8 | `sh start.sh` / `sh stop.sh` (live) | 통과 | `start.sh` 재실행 시 이전 서버(pid 19210) 종료 후 새로 실행(pid 20010). `stop.sh` → 종료, `status` → 실행 중 아님, 남은 `claude -p` 없음 |

검증에 쓴 사용량: 15회 실행, 598k 토큰, 약 $1.10 (서버 집계) + 시험 폴더 직접 실행 4회 약 $0.21.

## 검증 중 발견한 것

1. **직원이 git 쓰기를 스스로 거절함.** "가드 시험"이라고 지시해도 developer가 역할 지침("git 쓰기는 하지 않는다")을 근거로 실행 자체를 거부했다. 역할 지침이 세 번째 방어선으로 동작한다. 그래서 훅·거부 규칙 장치 자체는 역할 지침이 없는 시험 폴더에서 실제 Claude Code로 확인했다(R3, R6).
2. **거부 규칙은 명령 앞부분만 본다.** `cd x && git commit`, `git -C x commit`은 거부 규칙을 통과한다. 훅이 이를 막으므로 2중 차단 구조가 필요하다는 것이 실제로 확인됨.
3. **Claude Code 자체 차단.** 긴 `sleep` 명령은 Claude Code가 자체적으로 막는다(대기 시험에는 `node -e setTimeout` 사용).
4. **러너 수정.** 거부 규칙에 걸린 경우("… has been denied")도 `guard_block` 이벤트로 잡도록 `server/runner.js`를 고침. 수정 후 `npm test` 105/105.
5. **말투 미반영 → 2단계.** 답변이 존댓말이다. "20대 MZ 말투" 규칙이 약하다. 2단계에서 지침을 다듬는다.
6. **쪽지 양식 미사용 → 2단계.** developer가 총괄 전달 내용을 본문에 썼고 `[쪽지]` 양식을 쓰지 않았다. 2단계 쪽지 파서와 함께 지침을 강화한다.
7. **중단된 실행의 사용량 누락 → 4단계.** 중단하면 `result` 이벤트가 오지 않아 토큰이 0으로 집계된다. 사용량 표시(4단계)에서 보완 필요.
8. **샌드박스·데스크톱 앱 환경.** Claude 데스크톱 앱 안의 샌드박스 셸에서는 키체인을 읽지 못해 `loggedIn: false`로 보인다. 또 앱이 넘기는 `CLAUDECODE`, `CLAUDE_CODE_*` 환경 변수가 직원 프로세스에 섞일 수 있다. 사용자 터미널에서 `start.sh`로 띄우면 문제없다. 러너에서 이 변수를 걸러낼지는 5단계에서 판단한다.
9. **강제 종료 시 손자 프로세스.** Claude의 도구 셸은 별도 프로세스 그룹이다. 이번에는 SIGTERM으로 Claude가 정리했지만, 3초 뒤 SIGKILL로 넘어가는 경우에는 손자 프로세스가 남을 수 있다. 5단계 장애 시험에서 확인한다.

## 확인된 CLI 사실 (2.1.191)
- 프롬프트를 stdin으로 넣어도 동작함 (`-p` + stdin).
- `--max-turns`는 도움말에 없지만 오류 없이 받아들여짐. 상한에 걸렸을 때의 실제 동작은 4단계 완료 기준("단계 상한을 낮추면 그 단계에서 멈춤")에서 확인. 서버도 도구 호출 수로 상한을 따로 검사해 넘으면 중단함.
- `bypassPermissions`에서도 PreToolUse 훅과 `permissions.deny`가 둘 다 적용됨 (R6).
- `stream-json` 이벤트: `system/init`(session_id, model, tools), `assistant`(text, tool_use), `user`(tool_result), `result`(total_cost_usd, usage, num_turns, is_error).
