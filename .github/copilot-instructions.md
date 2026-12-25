# Copilot 프로젝트 지침

- 사용자에게는 항상 한국어로만 답변합니다.
- 모든 작업에서 먼저 통합 AI 문서 폴더의 `../destiny-ai/README.md`를 읽고, 작업에 해당하는 관련 문서를 함께 읽어 기준으로 삼습니다. 필요한 경우에만 연결된 TODO/아이디어 문서를 확인합니다.
- 이 저장소는 Cloudflare Workers 기반 백엔드입니다. 프론트엔드 UI는 `destiny` 저장소에서 관리합니다.
- 사용자가 직접 로컬에서 검증하므로 빌드, 테스트, 린트 등 검증 명령은 실행하지 않습니다.
- 다국어 처리는 사용자가 별도로 요청하기 전까지 보류합니다. 번역이 필요한 위치만 `../destiny-ai/todo/language/`에 기록합니다.
- API를 추가하거나 변경하면 `../destiny-ai/common/api.md`에 사용법과 Swagger 링크를 기록합니다.
- DB 스키마 및 마이그레이션은 `../destiny-ai/policy/be/database-schema.md`, AI 호출/환불은 `../destiny-ai/policy/be/usingAiApi.md`를 따릅니다.
- 문서는 기존 프로젝트 안내를 요약한 참고 자료이며 실제 코드와 다를 수 있습니다. 작업 전 관련 구현을 확인하고 불일치가 있으면 문서도 갱신합니다.
