# Prisma 및 D1 데이터베이스 스키마 정책

## 테이블 이름

- Prisma 모델 식별자는 PascalCase로 유지하고, 하이픈이 포함된 실제 D1 테이블명은 `@@map("...")`으로 지정합니다.
- 테이블명은 독립 루트 엔티티는 짧게 유지하고, 종속 테이블은 상위 도메인부터 하위 도메인 순으로 `상위-하위` 계층을 표시합니다.
- 이름을 정할 때 실제 외래 키와 도메인 소유 관계를 확인합니다. 작성자처럼 선택적인 참조 관계는 테이블의 소유 경로로 취급하지 않습니다.
- 새 모델을 추가할 때도 아래 매핑과 같은 규칙을 따르고, Prisma 스키마와 D1 마이그레이션을 함께 변경합니다.

현재 매핑:

| Prisma 모델 | D1 테이블 |
| --- | --- |
| `User` | `User` |
| `SajuProfile` | `User-Profile` |
| `SajuAnalysis` | `User-Saju-Analysis` |
| `Payment` | `User-Payment` |
| `PointTransaction` | `User-Point` |
| `ConversationHistory` | `User-Conversation-History` |
| `Board` | `Board` |
| `BoardCategory` | `Board-Category` |
| `Post` | `Board-Post` |
| `PostLike` | `Board-Post-Like` |
| `PostTag` | `Board-Post-Tag` |
| `Tag` | `Board-Post-TagName` |
| `Comment` | `Board-Post-Comment` |
| `CommentLike` | `Board-Post-Comment-Like` |
| `Celebrity` | `Celebrity` |
| `CelebrityTranslation` | `Celebrity-Translation` |
| `Dream` | `Dream` |
| `DreamTranslation` | `Dream-Translation` |

`SajuAnalysis`에는 현재 `userId`만 있고 프로필 FK는 없습니다. 따라서 테이블명은 `User-Saju-Analysis`로 지정합니다. 프로필별 분석을 DB 관계로 보장해야 한다면 `profileId`와 데이터 연결 규칙을 별도로 설계한 뒤 이름을 다시 검토합니다.

## 컬럼 순서

- `id`와 상위 테이블 FK를 먼저 둡니다.
- 핵심 식별·업무 데이터를 앞에 두고, 선택적 데이터·부가 메타데이터를 뒤에 둡니다.
- 관계 필드 선언 뒤에 날짜/시간 필드(`createdAt`, `updatedAt`, 승인·분석 시각 등)를 모아 마지막에 둡니다.
- 이 순서는 Prisma 스키마의 가독성을 위한 것입니다. SQLite/D1에서 컬럼 순서를 바꾸려고 기존 테이블을 재생성하지 않습니다. 실제 컬럼 위치는 쿼리 동작에 영향을 주지 않으며, 변경이 필요한 경우 해당 요청에서 데이터 보존과 제약을 별도로 검토합니다.

## D1 마이그레이션

- 변경마다 `prisma/d1-migrations/`에 순번이 있는 SQL 파일을 추가하고, D1 적용 이력을 사용합니다.
- 테이블 rename은 데이터와 FK를 보존하는 `ALTER TABLE "기존명" RENAME TO "새명";`을 사용합니다. 하이픈이 포함된 이름을 포함해 식별자는 큰따옴표로 감쌉니다.
- 적용 전에 대상 DB의 실제 테이블 목록과 마이그레이션 상태를 확인합니다. 존재하지 않는 테이블을 rename하거나 과거 수동 SQL을 다시 적용하지 않습니다.
- 오류 메시지의 `main.TableName`에서 `main`은 SQLite 기본 스키마 이름입니다. D1 연결 이름은 Wrangler 설정의 `database_name`으로 관리하며, 기존 이름을 바꾸지 않습니다.
- 로컬에서 먼저 적용·확인한 다음 운영에 적용하고, Prisma의 `@@map`과 양쪽 D1 DB 이름이 일치하는지 확인합니다.
- 운영 테이블 rename은 구 테이블명을 쓰는 Worker와 새 `@@map`을 쓰는 Worker가 공존할 수 없으므로, 마이그레이션과 Worker 배포를 같은 점검 시간에 맞춥니다.
- 컬럼 변경이나 데이터 이관은 [마이그레이션 안내](../../../prisma/migration.txt)에 따라 별도 SQL로 작성합니다.
