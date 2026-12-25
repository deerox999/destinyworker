import { OpenAPIHono } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { createAppRouter } from "./api/routes";
import { SajuAnalysisWorker } from "./api/saju/ai/durable-objects/SajuAnalysisWorker";
import { ColumnWorker } from "./api/community/durable-objects/ColumnWorker";
import { adminColumnApi } from "./api/community/adminColumnApi";
import { scheduledDeleteExpiredAnalyses } from "./api/saju/ai/analysisManageApi";

type Env = {
  Bindings: {
    DB: D1Database;
    KV: KVNamespace;
    SAJU_ANALYSIS_WORKER: DurableObjectNamespace;
    COLUMN_WORKER: DurableObjectNamespace;
    VIEW_CACHE_KV: KVNamespace;
    AUTH_CODE_KV: KVNamespace;
    DESTINY_R2: R2Bucket;
    GOOGLE_CLIENT_ID: SecretsStoreSecret;
    GOOGLE_CLIENT_SECRET: SecretsStoreSecret;
    GOOGLE_GEMINI_API_KEY: SecretsStoreSecret;
    GOOGLE_GEMINI_FREE_APIKEY: SecretsStoreSecret;
    CLOUDFLARE_AI_TOKEN: string;
    CLOUDFLARE_ACCOUNT_ID: string;
    AI_GATEWAY_ID: string;
    AI_GATEWAY_WEBHOOK_URL: string;
    NICE_CLIENT_KEY: SecretsStoreSecret;
    NICE_SECRET_KEY: SecretsStoreSecret;
    EMAIL: SendEmail;
    MASTER_API_ACCESSKEY: SecretsStoreSecret;
    MASTER_API_SECRET_ACCESSKEY: SecretsStoreSecret;
    MASTER_API_AUTHID: SecretsStoreSecret;
    ENVIRONMENT: string;
    R2_BUCKET_NAME: string;
    R2_PUBLIC_URL: string;
  }
}

const app = new OpenAPIHono<Env>();
// app.use(compress()) // 현재 압축 설정하면, 프론트에서 데이터 파싱이 안됨.

app.use(
  "*", // CORS 미들웨어 적용
  cors({
    origin: [
      "http://localhost:9999",
      "http://127.0.0.1:9999",
      "http://localhost:9393",
      "http://127.0.0.1:9393",
      "https://youram.me",
      "https://destiny-91f.pages.dev",
    ],
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    maxAge: 86400, // Access-Control-Max-Age
  })
);

// 에러 핸들링
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    // HTTPException의 경우, 예외에 포함된 상태 코드와 메시지를 사용하여 응답합니다.
    return c.json({ success: false, error: err.message }, err.status as any);
  }
  // 그 외의 모든 오류는 500 내부 서버 오류로 처리합니다.
  console.error("Internal Server Error:", err);
  return c.json({ success: false, error: "Internal Server Error" }, 500);
});

// 404 핸들링
app.notFound((c) => {
  return c.json({ error: "엔드포인트를 찾을 수 없습니다." }, 404);
});

// API 라우트 등록
const routes = createAppRouter();
app.route("/", routes);

// Durable Object 등록
export { SajuAnalysisWorker, ColumnWorker };

export default app;

// Cloudflare Cron Triggers 스케줄 핸들러
export const scheduled: ExportedHandlerScheduledHandler<Env["Bindings"]> = async (controller, env, ctx) => {
  if (controller.cron === "0 15 * * *") {
    // 매일 자정(KST, 15:00 UTC) 3개월 지난 사주 분석 보고서 삭제 (즐겨찾기 보호)
    await scheduledDeleteExpiredAnalyses(env);
    return;
  }

  // 매일 정해진 시각(12:33 UTC)에 칼럼 1건 생성 시도 (실패 시 스킵)
  await adminColumnApi.scheduledGenerateDaily(env as any);
};
