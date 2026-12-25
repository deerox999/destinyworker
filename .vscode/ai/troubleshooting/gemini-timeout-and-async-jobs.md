# Gemini 연동 API의 524 및 장시간 작업 대응

> 검토 기준: 2026-12-25. Cloudflare와 Gemini의 제품 한도·API 지원은 변경될 수 있으므로 실제 적용 시 공식 문서를 다시 확인합니다.

## 요약

- Cloudflare의 기본 Proxy Read Timeout은 **125초**이며, 전체 응답 시간이 아니라 프록시가 원본 응답을 기다리는 시간 제한입니다. Free/Pro/Business에서는 이 값을 늘리는 설정을 사용할 수 없고, Enterprise만 최대 6,000초까지 조정할 수 있습니다.
- 장시간 Gemini 작업은 클라이언트 HTTP 요청을 붙잡아두지 말고 **job을 저장하고 ID를 반환한 뒤 상태 조회/알림으로 결과를 전달**하는 것이 기본 해법입니다.
- 이 저장소의 사주 분석 API는 이미 백그라운드 job 방식이지만, 기본 job 경로에서 Gemini 호출이 524로 실패하면 현재 자동 재시도하지 않습니다. 프론트도 상태 API를 자동 폴링하지 않습니다.
- 관상/손금 분석 등 일부 Gemini API는 아직 동기 응답 경로입니다. 모든 Gemini 호출이 같은 524 처리 흐름을 공유하지 않습니다.
- Gemini Interactions API는 `background: true`로 비동기 실행을 시작하고 ID로 조회하거나 SSE를 재연결할 수 있습니다. 별도의 대안인 Cloudflare AI Gateway `/ai/run`은 background webhook을 지원하지만 전달은 best-effort이며 재시도되지 않습니다.

관찰된 오류 형태:

```json
{"error":{"message":"error code: 524\n","code":524,"status":"<none>"}}
```

이 payload만으로는 응답을 만든 계층이나 실제 지연 단계를 특정할 수 없습니다.

## 1. Cloudflare 524의 범위와 플랜 제한

Cloudflare 524는 프록시가 원본에 연결한 뒤 제시간에 응답을 읽지 못한 경우입니다. 현재 공식 문서에 기록된 기본 한도는 Proxy Read Timeout **125초**, Proxy Write Timeout **30초**입니다.

| 항목 | Free / Pro / Business | Enterprise |
| --- | --- | --- |
| Proxy Read Timeout | 기본 125초, 사용자 상향 설정 불가 | 최대 6,000초까지 설정 가능 |
| Proxy Write Timeout | 30초 | 30초, 상향 불가 |
| 설정 경로 | Wrangler나 요청 헤더로 존의 프록시 한도를 늘리는 설정은 제공되지 않음 | Zone Settings API 또는 Cache Rule. Cache Rule은 캐시 가능한 요청에 적용 |

125초는 응답 전체를 반드시 끝내야 하는 총 생성 시간이 아닙니다. 프록시가 첫 응답 또는 이후 데이터를 기다리는 동안 읽기 유휴 구간이 한도를 넘으면 문제가 됩니다. 스트리밍은 전체 작업이 125초를 넘더라도 응답 청크가 한도보다 짧은 간격으로 계속 전달될 때 도움이 될 수 있습니다. 첫 응답이 늦거나 청크 사이 침묵이 길면 스트리밍도 실패할 수 있습니다. Cloudflare 문서는 Pingora 전환에 따라 실제 오류 시각이 설정값과 약 1초 차이 날 수 있다고 안내합니다. `wrangler.toml`의 `cpu_ms = 30000`은 CPU 사용 시간 설정이며, Proxy Read Timeout이나 전체 요청 wall-clock 시간과는 다른 한도입니다.

이 제한은 **Cloudflare 프록시를 통과하는 요청의 Cloudflare↔원본 구간**에 대한 것입니다. Worker에서 Google Gemini API로 보내는 외부 요청에 이 존의 125초 한도가 자동 적용된다고 단정할 수 없습니다. 외부 요청은 해당 제공자·SDK·중간 게이트웨이의 제한을 별도로 확인해야 합니다. 응답 JSON에 `code: 524`만 있다고 해서 오류 생성 계층을 특정할 수도 없습니다.

### DNS-only와 Worker 도메인

별도 VPS/AWS 등 직접 연결 가능한 원본을 DNS-only로 제공하면 Cloudflare의 HTTP 프록시를 우회할 수 있습니다. 반면 Cloudflare Workers Custom Domain은 Cloudflare가 관리하는 프록시 DNS 레코드이며 일반적인 DNS-only 원본처럼 전환할 수 없습니다. Worker Route도 프록시가 요청을 받아야 동작하므로 레코드를 DNS-only로 바꾸면 해당 경로로 Worker가 호출되지 않습니다. 이 저장소의 Worker API 도메인에서 DNS-only는 현실적인 설정 우회책이 아닙니다.

### AI Gateway 요청 헤더

Cloudflare AI Gateway를 경유하는 경우 `cf-aig-request-timeout`으로 **Gateway의 제공자 요청 제한 시간**을 지정하고 `cf-aig-max-attempts`(최대 5회) 등으로 재시도를 설정할 수 있습니다. 이는 AI Gateway의 요청 처리 옵션이지, Free/Pro/Business 존의 Proxy Read Timeout을 늘리는 설정은 아닙니다. AI Gateway를 사용하지 않는 현재 Gemini SDK 직접 호출에도 적용되지 않습니다.

AI Gateway `/ai/run`에는 별도로 `options.background: true`와 `options.webhookUrl`을 지정해 바로 접수를 반환하고 완료 결과를 webhook으로 전달하는 기능이 문서화되어 있습니다. 따라서 **Google Gemini가 직접 호출하는 callback은 아니지만, AI Gateway를 중계자로 두면 webhook 형태의 결과 전달을 구현할 수 있는 후보**입니다.

- 확인한 예시는 `google/nano-banana` 이미지 모델입니다. 현재 사용하는 `gemini-3.8-flash`, `gemini-2.5-pro`와 얼굴/손바닥 이미지 입력이 이 background 경로에서 지원되는지는 별도 확인 및 PoC가 필요합니다.
- 웹훅 전달은 공식 문서상 **best-effort이며 재시도되지 않습니다.** callback 누락을 고려해 job ID/상태 저장, 멱등 처리, 보정 조회/운영 알림을 설계해야 합니다.
- 결과를 포인트 정산의 유일한 근거로 삼기 전에 webhook 인증/요청 검증 방법을 확인해야 합니다. callback은 HTTPS 공개 URL이어야 하며, 현재의 Google SDK 직접 호출을 `cf-aig-*` 헤더만 추가해 바꾸는 방식은 아닙니다. AI Gateway endpoint, 인증/과금, 모델별 요청 스키마로 연동을 변경해야 합니다.

## 2. 이 저장소에서 확인된 API 경로 차이

Gemini SDK 호출은 여러 API에 분산되어 있습니다. 한 API의 스트리밍/비동기 처리가 다른 API에 자동 적용되지 않으므로 각 호출 경로를 개별 확인해야 합니다.

### 통합 사주 분석

[`analysisSajuApi.ts`](../../../src/api/saju/ai/analysisSajuApi.ts)의 `POST /api/ai/analysis`는 포인트 차감 후 Durable Object에 job을 등록하고 `jobId`와 `pending` 상태를 반환합니다. Gemini 응답 전체를 초기 브라우저 요청에서 기다리지 않습니다.

- [`SajuAnalysisWorker.ts`](../../../src/api/saju/ai/durable-objects/SajuAnalysisWorker.ts)는 `state.waitUntil()`로 처리를 이어가고 Alarm을 예약합니다. Cloudflare 문서상 Durable Object의 `waitUntil()`은 Promise 완료 또는 최대 15분까지 객체 eviction을 막습니다.
- 이 애플리케이션에는 별도로 10분 작업 제한이 있으며, 실패 시 포인트 환불을 처리합니다.
- 기본 job 경로는 Gemini를 `generateContentStream`으로 호출하지만, 이는 백그라운드 내부에서 결과를 읽는 방식입니다. 스트리밍 호출 자체의 업스트림 오류를 없애지는 않습니다.
- 기본 경로는 `processStreamingJob(jobId, false)`를 사용합니다. 524를 별도 백그라운드 실행으로 넘기는 분기는 `shouldStreamToClient === true`인 스트리밍 경로에만 있으므로, 기본 job 경로의 Gemini 524는 현재 자동 재시도가 아니라 실패/환불로 이어집니다.
- 프론트의 `useAiAnalysis`는 작업 등록 응답을 받으면 접수 안내를 보여줍니다. `/analysis/status` API는 있지만 확인한 UI 경로에서는 자동 폴링하지 않습니다.
- 따라서 **클라이언트가 분석 전체를 기다리는 문제는 분리되어 있지만, 업스트림 524 재시도와 사용자의 완료/실패 상태 확인은 해결되지 않았습니다.**

### 관상/손금 분석

[`facePalmAnalysisApi.ts`](../../../src/api/saju/ai/facePalmAnalysisApi.ts)의 `POST /api/ai/analysis/face-palm`은 아래 단계를 한 HTTP 요청에서 순차 처리합니다.

1. 프로필 조회 및 R2 또는 외부 URL에서 이미지 로드
2. 이미지 전체를 메모리에 읽고 Base64로 변환
3. 포인트 차감
4. Gemini `generateContent` 호출 (최대 8192 출력 토큰)
5. 분석 결과 저장 및 포인트 거래에 분석 ID 연결
6. 최종 JSON 응답 반환

응답이 늦거나 이미지 로드/DB 후처리가 지연되면 클라이언트가 기다리다 타임아웃될 수 있습니다. API의 `catch`에 오류가 도달하면 포인트 환불을 시도하지만, 엣지에서 요청이 끊긴 사실만으로 환불 완료 여부를 판단할 수 없습니다. 이 API에는 사주 분석의 Durable Object job 구조가 적용되어 있지 않습니다.

### 응답 품질 및 환불 정책 차이

[`usingAiApi.md`](../policy/usingAiApi.md)에는 빈 응답, 30자 이하 응답 또는 10초 이내 완료 시 1회 재호출하고 재실패하면 환불하는 정책이 적혀 있습니다. 하지만 현재 `SajuAnalysisWorker`의 실제 처리는 품질 미달을 바로 실패/환불 처리하며 해당 재호출은 구현되어 있지 않습니다. 정책 문서와 코드의 차이를 해소해야 하며, 524 재시도도 별도 횟수·백오프·중복 비용 정책이 필요합니다.

## 3. 응답 대기, 콜백, 비동기 실행

### 사용자가 HTTP 요청을 계속 기다려야 하나?

아닙니다. 서버가 job ID를 영속적으로 저장하고 작업 소유자가 된다면, 최초 요청은 접수 확인과 ID 반환 후 끝내도 됩니다. 페이지를 닫아도 서버 처리는 계속하고, 재접속 후 ID로 결과를 조회할 수 있어야 합니다. 현재 사주 분석의 백그라운드 처리가 이 방향이며, 프론트의 상태 폴링/재접속 UX는 보완 대상입니다.

### Gemini가 완료 후 Worker를 직접 호출할 수 있나?

기존 `generateContent`/`generateContentStream` 호출은 응답을 요청한 연결로 반환합니다. 이 방식에서 Google이 임의의 Cloudflare Worker URL을 완료 콜백으로 호출하도록 등록하는 흐름은 코드에 없습니다.

대신 Gemini Interactions API의 백그라운드 실행을 검토할 수 있습니다.

1. `background: true`로 작업을 생성하고 빠르게 interaction ID를 받습니다.
2. Worker가 ID로 상태를 조회하거나, 재연결 가능한 SSE 스트림에서 진행 이벤트를 받습니다.
3. 완료된 결과를 애플리케이션 DB에 저장하고 job 상태/포인트 원장을 완료 처리합니다.

Google 공식 가이드상 Interactions API는 2026년 6월 GA로 안내되고, background 실행은 상태 폴링과 재개 가능한 스트리밍을 지원합니다. 확인한 가이드에는 완료 webhook 방식은 설명되어 있지 않습니다. 따라서 webhook을 전제로 설계하지 말고 공식 API 계약을 별도로 확인해야 합니다.

**도입 전 필수 확인:**

- 이 저장소는 현재 `gemini-3.8-flash`와 고품질 경로의 `gemini-2.5-pro`를 사용합니다. Interactions API의 지원 모델 목록에 모든 현재 모델이 포함되는지 확인하고, 요청 설정/멀티모달 입력 호환성을 검증해야 합니다.
- background 실행에는 `store=true`가 필요합니다 (`store=false`와 함께 사용할 수 없음). 상호작용은 Google 서버에 저장되며 공식 문서 기준 보존 기간은 Free Tier 1일, Paid Tier 55일입니다. 사주 프로필 등 개인정보가 포함될 수 있으므로 저장·보존·사용자 동의와 개인정보 정책을 먼저 검토해야 합니다.
- 현재 [`package.json`](../../../package.json)은 `@google/genai`를 `^2.29.0`으로 선언합니다. SDK 버전만으로 전환 가능 여부를 판단하지 말고 실제 API/model 타입, 현재 두 모델, 이미지 입력 설정을 확인해야 합니다.
- 기존 `sajuAnalysis` DB, 과금 참조값, 환불 멱등성, 사용자 권한별 결과 조회는 그대로 앱에서 관리해야 합니다. Google interaction ID만으로 앱의 과금/업무 상태를 대체하지 않습니다.

### 선택할 처리 방식

| 방식 | 연결 종료 후 작업 | 한계/용도 |
| --- | --- | --- |
| 상태 폴링 | 가능. 결과를 서버에 영속 저장해야 함 | 가장 단순하고 재접속에 강함. 현재 `/analysis/status` API 활용 가능 |
| 앱 SSE/WebSocket | 백그라운드 job과 함께 쓰면 가능 | 열린 화면에 진행 상황을 전달하는 UX. 연결이 끊겨도 상태 조회가 fallback이어야 함 |
| 서버 Push/Webhook | 앱 서버가 결과 저장 후 별도로 발송 가능 | Gemini 콜백이 아니라 우리 애플리케이션이 보내는 완료 알림 |
| Gemini Interactions background | Google 쪽에서 생성 작업 수행 후 ID로 조회/재연결 가능 | provider 호출 연결을 계속 열 필요가 줄어듦. 모델 지원과 데이터 보존 확인 필요 |

브라우저로 보내는 SSE heartbeat는 클라이언트 방향의 프록시 유휴 구간에만 도움이 될 수 있습니다. Worker가 Gemini 첫 응답을 기다리는 업스트림 문제를 해결하지 않고, 저장된 job이나 재시도도 대신하지 않습니다. 작업 상태 영속화와 폴링/복구가 우선이며 스트림은 표시 방식입니다.

## 4. Cloudflare 백그라운드 제품의 시간 한도

“Worker는 시간 제한이 없다” 또는 “모든 백그라운드 실행이 15분”이라고 일반화하면 안 됩니다. 작업 유형별 제한이 다릅니다.

| 실행 방식 | 공식 한도/동작 | 이 문제에 대한 의미 |
| --- | --- | --- |
| Worker HTTP 요청 | 클라이언트 연결이 유지되는 동안 wall-clock 하드 한도 없음. 단, 프록시된 도메인의 125초 Proxy Read Timeout은 별도 적용될 수 있음 | 클라이언트 연결을 계속 잡는 방식은 524/연결 단절을 피하는 일반 해법이 아님 |
| 일반 Worker `waitUntil()` | 응답/연결 종료 후 최대 30초까지 실행 연장 | 수 분짜리 Gemini 작업의 durable queue 대체로 사용하지 않음 |
| Durable Object `state.waitUntil()` | Promise 완료 또는 최대 15분까지 eviction 방지 | 현재 사주 job의 10분 제한과는 맞지만, 무제한 실행 보장은 아님 |
| Queue consumer | invocation wall-clock 최대 15분 | 재시도/메시지 전달에는 적합하나 더 긴 단일 호출은 분할/외부 비동기화 필요 |
| Workflows `step.do` | 기본 per-attempt timeout 10분, 설정으로 변경 가능(공식 예시는 30분). Limits 표의 I/O 대기 wall-clock은 무제한. CPU는 Paid 기본 30초/최대 5분, Free 10ms | sleep/retry/여러 단계를 오케스트레이션하기 좋음. 30분은 예시 설정이지 문서상 보편적인 최대 wall time은 아님 |

Workflows나 Queue를 추가해도 동기 Gemini 호출이 공급자/SDK에서 먼저 타임아웃되는 문제까지 자동 해결되지는 않습니다. 제공자 측 background 실행을 이용하거나, 오류를 작업 실패로 기록하고 제한된 재시도/환불 흐름을 설계해야 합니다.

## 5. 권장 적용 순서

1. **오류 발생 구간 식별:** 요청 ID, 처리 단계별 경과 시간, 예외의 HTTP status/response metadata를 기록합니다. 524가 초기 Worker 응답인지 Gemini job의 업스트림 오류인지 구분합니다. 프롬프트, 이미지 URL, Base64, API 키는 로그에 남기지 않습니다.
2. **모든 장시간 Gemini 경로를 job화:** 관상/손금 등 동기 경로도 job ID 등록, 영속 상태 저장, 완료 결과 저장, 멱등 환불 구조로 전환합니다.
3. **사주 UI의 상태 추적:** `jobId`를 보존하고 `/analysis/status`를 backoff 폴링해 `completed`/`failed` 및 환불 상태를 보여줍니다. 재접속 후에도 같은 job을 이어 조회하도록 합니다.
4. **업스트림 장시간 요청 분리:** 지원 모델·개인정보 보존이 허용되면 Gemini Interactions background(폴링/재연결 스트림)와 AI Gateway background webhook을 비교 PoC합니다. AI Gateway webhook은 best-effort/no-retry이므로 단독 완료 정산 경로로 쓰지 않습니다. 두 방식이 맞지 않으면 Durable Object/Workflow가 Gemini 호출 및 제한된 재시도를 오케스트레이션하도록 합니다.
5. **재시도/과금 안전성:** transient 오류별 최대 횟수와 지수 backoff를 정하고 job/포인트 거래에 idempotency key를 사용합니다. 타임아웃 후 공급자 작업이 계속될 수 있어 무조건 재호출하지 않습니다.
6. **스트리밍을 UX로 추가:** 페이지가 열려 있을 때만 SSE/WebSocket으로 진행 상황을 전달하고, 연결 단절 시 폴링으로 복구합니다.

## 6. 검증 기준

- 최초 요청은 분석 완료를 기다리지 않고 짧은 시간 안에 `jobId`를 반환합니다.
- 브라우저 연결을 끊었다가 다시 열어도 같은 ID의 결과/실패 상태를 확인할 수 있습니다.
- 한 job에 결과 저장, 완료/실패 전환, 포인트 차감/환불이 중복 적용되지 않습니다.
- 동기 스트리밍을 사용하는 경로는 첫 응답 시간과 최대 청크 간격을 측정합니다. 전체 요청 시간이 125초를 넘는지만으로 성공/실패를 판단하지 않습니다.
- Gemini background 실행은 interaction status/error를 최종 상태까지 확인하고, 실패 사유와 환불 처리를 앱 DB에 반영합니다.

## 참고

- [Cloudflare Error 524](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/)
- [Cloudflare connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/)
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare Durable Object state and `waitUntil()`](https://developers.cloudflare.com/durable-objects/api/state/)
- [Cloudflare Queues limits](https://developers.cloudflare.com/queues/platform/limits/)
- [Cloudflare Workflows limits](https://developers.cloudflare.com/workflows/reference/limits/)
- [Cloudflare AI Gateway request options](https://developers.cloudflare.com/ai-gateway/usage/rest-api/)
- [Cloudflare Workflows sleeping and retrying](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/)
- [Cloudflare Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [Gemini Interactions API](https://ai.google.dev/gemini-api/docs/interactions)
- [Gemini background execution](https://aistudio.google.com/docs/background-execution)
