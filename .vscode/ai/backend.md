# 백엔드 프로젝트 안내

## 프로젝트 개요

기존 `GEMINI.md` 안내에 따르면 이 저장소는 Hono 기반 TypeScript Cloudflare Workers 백엔드입니다. D1/Prisma, KV, R2, Vectorize, Cloudflare AI, Durable Objects 등을 사용한다고 기록되어 있습니다. 실제 바인딩과 사용처는 작업 시 `wrangler.toml`, `wrangler.local.json`, 코드에서 확인합니다.

## 기존 안내에서 파악된 구성

아래는 코드 분석으로 확인한 사실이 아니라 기존 프로젝트 요약의 위치 안내입니다.

- `src/index.ts`: 앱 진입점, 전역 처리 및 스케줄러/DO export
- `src/api/routes.ts`: 라우트 조립, OpenAPI/Swagger 설정
- `src/api/`: 도메인별 API 라우트/구현
- `src/common/`: 공통 Prisma, 결제, JWT, 로깅, RAG 유틸리티
- `prisma/schema.prisma`: Prisma 데이터 모델
- `prisma/migrations/`: D1 마이그레이션
- Durable Objects: `SajuAnalysisWorker`, `ColumnWorker` (기존 요약 기준)

## 구현 원칙

- 기존 Hono/OpenAPI/Zod, Prisma, 인증/권한, 오류 응답 및 로깅 패턴을 재사용합니다.
- 인증이 필요한 API는 인증 여부와 사용자 식별 방식을 명시적으로 처리합니다. 관리자 API는 기존 관리자 권한 체계를 확인합니다.
- 결제 및 포인트 변경은 원장/멱등성/환불 흐름을 확인하고 직접 잔액만 갱신하지 않습니다.
- DB 변경은 현재 스키마와 마이그레이션 관행을 확인한 뒤 적용합니다.
- 다국어 번역은 사용자 지시가 있을 때만 구현하고, 그 전에는 필요한 파일/라인을 `todo/language/`에 기록합니다.
- API를 추가·변경한 뒤 사용법과 Swagger 링크를 [API 문서](./api.md)에 기록합니다.
- 빌드·테스트·린트 명령은 실행하지 않습니다.
