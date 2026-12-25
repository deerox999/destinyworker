import { Context } from "hono";

export async function handleAiGatewayWebhook(c: Context): Promise<Response> {
  const userId = Number(c.req.query("userId"));
  const jobId = c.req.query("jobId");
  const token = c.req.query("token");
  if (!Number.isSafeInteger(userId) || userId <= 0 || !jobId || !token) {
    return c.json({ success: false, error: "Invalid callback URL" }, 400);
  }

  try {
    const body = await c.req.text();
    const objectId = c.env.SAJU_ANALYSIS_WORKER.idFromName(`user_${userId}_${jobId}`);
    const stub = c.env.SAJU_ANALYSIS_WORKER.get(objectId);
    return await stub.fetch(
      `https://saju-analysis-worker/jobs/gateway-webhook?jobId=${encodeURIComponent(jobId)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": c.req.header("content-type") || "application/json",
          "x-aig-webhook-token": token,
        },
        body,
      }
    );
  } catch (error) {
    console.error("[AI Gateway webhook] Durable Object forwarding failed", {
      jobId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return c.json({ success: false, error: "Callback processing failed" }, 500);
  }
}
