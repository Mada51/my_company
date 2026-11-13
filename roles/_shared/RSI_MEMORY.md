# Mada AI Agent Company — RSI 자가 진화 기억 저장소 (RSI_MEMORY.md)

이 문서는 회사가 스스로의 코드(`server/`, `web/`), 지침(`roles/`), UX 및 협업 성능을 재귀적으로 개선(Recursive Self-Improvement)하면서 축적한 진화 기록과 교훈입니다.

## 자가 개발(RSI) 핵심 원칙
1. **작고 확실한 점진적 진화**: 한 세대(1 Cycle)에서는 **하나의 명확하고 검증 가능한 개선점**에 집중한다. 한꺼번에 너무 많은 파일을 뜯어고쳐 시스템을 불안정하게 만들지 않는다.
2. **불변 안전 구역 엄수**:
   - `server/hooks/guard.js`, `server/git-policy.js`, `config.local.json`, `data/`, `.git/`은 절대 수정하지 않는다.
   - 기존 DOM 필수 요소(`#officeCanvas`, `#chatInput`, `#leftSidebar`, `#settingsModal`, `#tabRsiBtn`)와 기존 API 호환성을 깨뜨리지 않는다.
3. **중복 금지**: 아래 진화 이력에 이미 적용된 개선이나 실패했던 시도를 똑같이 반복하지 않고, 그 위에서 다음 단계로 발전시킨다.

---

## 누적 진화 계보 (Evolution Log)
- **Gen 0 (Base v0.7.0)**: RSI 6단계 자가 발전 엔진, 스냅샷/자동 롤백 안전망, 문법·무결성 자동 검증기, RSI 관제 탭 구축 완료.
- **Gen 1 (RSI-0001)**: 수신자 불명 NOTE가 조용히 유실되지 않도록 폴백 처리 [변경 파일: roles/_shared/PROTOCOL.md, server/company.js]
