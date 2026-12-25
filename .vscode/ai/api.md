# API 및 Swagger 안내

이 문서는 기존 `GEMINI.md`에 적힌 라우트 요약을 정리한 참고 자료입니다. 목록은 최신 코드와 대조되지 않았으므로 실제 작업 전 라우트 정의와 Swagger를 확인합니다.

## Swagger

- Swagger UI: `http://localhost:9393/swagger` (로컬 설정 기준)
- OpenAPI JSON: `http://localhost:9393/openapi.json`
- 운영 Swagger UI: `https://api.youram.me/swagger`
- 운영 OpenAPI JSON: `https://api.youram.me/openapi.json`

## 기존 안내에 기록된 API 영역

| 영역 | 기존 안내의 경로/기능 |
| --- | --- |
| 인증 | `/api/auth`: OAuth, 로그아웃, 내 정보, 토큰 갱신, 이메일 인증 |
| 사용자 | `/api/user`: 프로필/동의/회원 탈퇴 |
| 결제 | `/api/payment`: 포인트, 주문, NicePay 승인/취소, 구독 |
| 사주 프로필 | `/api/saju-profiles`: 프로필 CRUD |
| AI 분석 | `/api/ai`: 분석, 상태, 후속 질문, 분석 내역, 채팅, 무료 오늘의 운세 |
| 유명인 | `/api/celebrities`, `/api/admin/celebrities` |
| 관리자 | `/api/admin`, `/api/admin/recommendations` |
| 커뮤니티 | `/api/community`: 사용자/관리자 기능 및 칼럼 생성 |
| 꿈해몽 | `/api/dream`: 기존 안내상 관리자 생성 API |
| 이력 | `/api/history`: 로그 및 통계 |
| 사이트맵 | `/api/sitemap/full` |
| R2 | `/api/R2`: 업로드 URL 및 객체 관리 |

경로의 대소문자와 중복 접두어 등은 실제 라우트에서 확인하며, 이 표를 근거로 경로를 새로 추정하지 않습니다.

## 새 API/변경 API 문서 형식

구현과 함께 아래 정보를 이 문서의 해당 영역에 추가하거나 갱신합니다.

- 목적 및 HTTP 메서드 + 정확한 경로
- 인증/권한 요구사항
- 요청 예시와 필수/선택 필드
- 성공 응답 예시와 상태 코드
- 검증/업무 오류 및 오류 응답
- 부작용(포인트, 결제, DB 변경, 비동기 작업 등)
- Swagger 항목 링크: `/swagger`의 해당 operation (가능하면 operationId 포함)
- 프론트엔드 호출 예시 또는 호출 모듈

로컬 API 사용 예시는 `http://localhost:9393/<경로>`, 운영은 `https://api.youram.me/<경로>`를 기준으로 하되 실제 설정과 확인합니다. 토큰, 실사용 개인정보, 비밀 값을 예시로 넣지 않습니다.
