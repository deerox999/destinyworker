# AI 작업 가이드

## 매 작업 공통

1. 이 파일과 작업에 해당하는 `.vscode/ai/` 문서를 먼저 읽습니다.
2. 문서와 실제 코드가 다르면 코드를 기준으로 작업하고, 관련 가이드를 바로잡습니다.
3. 사용자에게는 항상 한국어로만 답변합니다.
4. 빌드·테스트·린트는 실행하지 않습니다. 사용자가 로컬에서 직접 검증합니다.
5. 다국어 처리는 사용자가 별도로 지시할 때까지 보류합니다. 번역할 부분은 `.vscode/ai/todo/language/`에 파일과 라인, 처리 내용을 간단히 적습니다.
6. 이 저장소는 백엔드입니다. 화면/UI가 필요하면 `destiny` 프론트엔드 저장소 작업으로 분리하고, 필요한 API 계약을 문서화합니다.
7. 변경은 요청 범위에 한정합니다. 기존 과금, 인증, 환불, 개인정보 동작을 바꾸기 전에 관련 흐름을 확인합니다.
8. 시크릿이나 사용자 개인정보를 문서, 로그, 예시 값에 복사하지 않습니다.

## 먼저 읽을 문서

- [agents.md](./agents.md): AI 역할 및 작업 경계
- [backend.md](./backend.md): 백엔드 구조와 구현 원칙
- [api.md](./api.md): 라우트 개요, Swagger, API 기록 형식
- [data-model.md](./data-model.md): 핵심 데이터 모델 참고
- [policy/database-schema.md](./policy/database-schema.md): Prisma 모델명, D1 테이블명, 컬럼 순서 및 마이그레이션 규칙
- [todo/README.md](./todo/README.md): 작업 대기 항목 작성 규칙
- [idea/README.md](./idea/README.md): 아이디어 보관 규칙
- [troubleshooting/README.md](./troubleshooting/README.md): AI 사용 중 발생한 오류 분석 및 해결 기록

관련 항목만 필요한 만큼 읽어 토큰 낭비를 줄입니다. 프로젝트 구조/스키마 요약은 기존 `GEMINI.md`를 참고해 만든 것이므로 실제 코드로 검증되지 않은 세부사항은 확정 정보로 간주하지 않습니다.

## 프로젝트 구성 참고

- [GEMINI.md](../../manual/GEMINI.md): 프로젝트 구조와 기술 스택 개요. 관련 작업에서 참고하되, 상세 내용은 실제 코드로 확인합니다.
