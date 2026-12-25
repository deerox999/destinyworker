import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { MiddlewareHandler } from "hono";
import { createAnalysisRouter } from "./analysis.routes";
import { createDailyRouter } from "./daily.routes";
import { handleAiGatewayWebhook } from "./aiGatewayWebhookApi";

export function createAiRouter(authMiddleware: MiddlewareHandler): OpenAPIHono {
  const app = new OpenAPIHono();

  const gatewayWebhookRoute = createRoute({
    method: "post",
    path: "/gateway/webhook",
    summary: "Cloudflare AI Gateway 완료 콜백",
    description: "AI Gateway가 백그라운드 Gemini 작업 완료 후 호출하는 공개 HTTPS callback입니다.",
    tags: ["AI - 내부 콜백"],
    request: {
      query: z.object({
        userId: z.coerce.number().int().positive(),
        jobId: z.string().min(1),
        token: z.string().min(32),
      }),
      body: {
        content: {
          "application/json": {
            schema: z.any(),
          },
        },
      },
    },
    responses: {
      200: {
        description: "콜백 처리가 완료되었거나 이미 처리된 작업입니다.",
        content: {
          "application/json": {
            schema: z.object({
              success: z.boolean(),
              status: z.string().optional(),
              duplicate: z.boolean().optional(),
            }),
          },
        },
      },
      400: { description: "콜백 URL 또는 본문 형식 오류" },
      401: { description: "콜백 토큰 불일치" },
      404: { description: "작업을 찾을 수 없음" },
      409: { description: "Gateway 실행 ID 불일치" },
      500: { description: "작업 전달 오류" },
    },
  });

  app.openapi(gatewayWebhookRoute, handleAiGatewayWebhook);

  // 분리된 라우터들을 통합
  app.route("/", createAnalysisRouter(authMiddleware));
  // 무료 오늘의 운세는 인증 없이 제공
  app.route("/", createDailyRouter());

  return app;
}
