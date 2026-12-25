# 데이터 모델 요약

이 요약은 기존 `GEMINI.md`에서 옮긴 참고 정보이며, 현재 Prisma 스키마를 직접 확인한 결과가 아닙니다. 필드명, 제약, nullable 여부, 관계는 작업 전에 `prisma/schema.prisma`와 마이그레이션에서 확인합니다.

## 기존 안내에 언급된 핵심 모델

- `User`: 인증 식별자, 역할, 포인트, 구독 상태, 개인정보/리포트 동의 관련 정보
- `ApiLog`: 요청 메서드/URL/상태/시간 및 요청자·오류 관련 로그
- `SajuProfile` Prisma 모델은 D1의 `User-Profile` 테이블에 저장: 출생 정보 및 추가 분석 정보, 그룹/정렬 정보
- `SajuAnalysis` → `User-Saju-Analysis`: 분석 입력/결과, 옵션, 비용/모델 및 메타데이터
- `ConversationHistory` → `User-Conversation-History`: 기존 채팅 기록. 채팅 API 제거 후에도 기존 데이터는 보존
- `PointTransaction` → `User-Point`, `Payment` → `User-Payment`: 포인트 원장과 결제 기록
- `Celebrity`, `CelebrityTranslation` → `Celebrity-Translation`: 유명인 기본 정보와 언어별 콘텐츠
- `Recommendation`: 추천 상품/콘텐츠 메타데이터
- 커뮤니티: `Board`, `BoardCategory`, `Post`, `Comment`, Like/Tag 관련 모델
- 꿈해몽: `Dream`, `DreamTranslation`

커뮤니티 하위 테이블은 `BoardCategory` → `Board-Category`, `Post` → `Board-Post`,
`PostLike` → `Board-Post-Like`, `PostTag` → `Board-Post-Tag`,
`Tag` → `Board-Post-TagName`, `Comment` → `Board-Post-Comment`,
`CommentLike` → `Board-Post-Comment-Like`입니다.

## 변경 원칙

- 저장 모델과 API DTO를 구분하고, DB에 없는 응답 필드를 가정하지 않습니다.
- 새 필드/테이블이 필요한 경우 스키마, 마이그레이션, 생성/조회/삭제 흐름 및 API 문서를 함께 확인합니다.
- 개인정보·분석 결과·결제 데이터의 저장, 접근, 보존, 삭제 영향을 함께 검토합니다.
- 정확한 테이블/필드 관계가 필요할 때 이 요약에 의존하지 말고 현재 스키마를 확인합니다.
