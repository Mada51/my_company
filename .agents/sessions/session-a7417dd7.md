# 💬 Antigravity 작업 세션 대화록 (a7417dd7)

- **세션 ID**: `a7417dd7-a85f-45ee-8cef-d4ba5598f042`
- **추출 기기**: Windows PC
- **기간**: 2026. 11. 12. 14시 2분 39초 ~ 2026. 11. 12. 14시 12분 54초
- **총 대화 수**: 4턴
- **첨부 아티팩트**: [architecture_diagram.html](./artifacts/a7417dd7/architecture_diagram.html), [sequence_diagram.html](./artifacts/a7417dd7/sequence_diagram.html)

> 💡 **맥북 / 다른 기기 Antigravity에서 이 세션을 보며 이어서 작업하는 법**:
> 1. 에디터 탭에 이 파일(`.agents/sessions/latest-session.md`)을 열어두면 이전 대화 전체 내용을 그대로 보실 수 있습니다 (`Cmd+Shift+V`로 마크다운 미리보기).
> 2. 새 채팅창에서 `@.agents/sessions/latest-session.md 이어서 작업하자` 라고 한 줄만 입력하면 이전 세션의 모든 맥락을 100% 이어받습니다!

---

## 🙋‍♂️ 질문 #1 (2026. 11. 12. 14시 2분 39초)

이프로젝트이 아키텍처 구성도 그려줘

### 🤖 Antigravity 답변 (2026. 11. 12. 14시 7분 10초)

**Mada AI Agent Company (`v0.7.0`)** 프로젝트의 대화형 아키텍처 구성도입니다. 상단 4개 탭을 전환하거나 각 모듈 카드를 클릭하면 하단 인스펙터에서 세부 동작과 담당 경로를 바로 확인할 수 있습니다.

<agent-embed src="file:///C:/Users/mfc2000/.gemini/antigravity/brain/a7417dd7-a85f-45ee-8cef-d4ba5598f042/architecture_diagram.html"></agent-embed>

### 핵심 소스 진입점
- **런처 & 슈퍼바이저**: [launcher.js](../../server/launcher.js) (포트 정리 및 `Exit 75` 핫 재시작), [index.js](../../server/index.js) (HTTP · SSE 브로커)
- **오케스트레이션 & 자가 진화**: [company.js](../../server/company.js) (멀티에이전트 큐 · 세션 · `[NOTE]` 라우팅), [rsi.js](../../server/rsi.js) (6단계 RSI 루프 · 스냅샷 롤백)
- **역할 주입 & 이중 보안 가드**: [setup.js](../../server/setup.js), [guard.js](../../server/hooks/guard.js), [git-policy.js](../../server/git-policy.js), [PROTOCOL.md](../../roles/_shared/PROTOCOL.md)
- **프론트엔드 & 도트 오피스**: [index.html](../../web/index.html), [app.js](../../web/app.js), [office.js](../../web/office.js)

> 저장소 문서용(GitHub 렌더링용 Mermaid 다이어그램 포함)으로 프로젝트 루트에 `ARCHITECTURE.md` 파일을 별도 생성해 둘까요?

---

## 🙋‍♂️ 질문 #2 (2026. 11. 12. 14시 8분 49초)

시퀸드 다이어그램을 그려줘

### 🤖 Antigravity 답변 (2026. 11. 12. 14시 12분 54초)

프로젝트의 핵심 실행 흐름 4가지를 **대화형 시퀀스 다이어그램**으로 구성했습니다. 상단 탭으로 시나리오를 전환하고, 화살표 행을 클릭하거나 우측 상단 `◀` / `▶` 버튼으로 호출 순서를 단계별로 따라갈 수 있습니다.

<agent-embed src="file:///C:/Users/mfc2000/.gemini/antigravity/brain/a7417dd7-a85f-45ee-8cef-d4ba5598f042/sequence_diagram.html"></agent-embed>

### 시나리오별 실제 코드 매핑
- **1. 일반 업무 협업**: [company.js](../../server/company.js#L876-L1003) (`handleChat`, `_gatherForMeeting`) → [company.js](../../server/company.js#L1235-L1545) (`[NOTE]` 역할 간 인계 및 대표 승인/반려 루프)
- **2. CLI & 보안 가드**: [company.js](../../server/company.js#L1600-L1710) (`spawn` · `stream-json` 파싱) → [guard.js](../../server/hooks/guard.js#L64-L108) (`PreToolUse` Git·쓰기 경로 차단)
- **3. 빠른작업·잡담·긴급**: [company.js](../../server/company.js#L893-L943) (`@역할` Quick / `@이름` Casual 분기) & [company.js](../../server/company.js#L1025-L1036) (`urgent` 선점 및 `re-queue`)
- **4. RSI 자가 진화**: [rsi.js](../../server/rsi.js#L583-L620) (6단계 진화 사이클 · 스냅샷 롤백) & [launcher.js](../../server/launcher.js#L148-L184) (`Exit 75` 핫 재시작)

> 위 시퀀스들을 마크다운(Mermaid `sequenceDiagram` 코드) 문서로도 별도 저장해 드릴까요?

---
