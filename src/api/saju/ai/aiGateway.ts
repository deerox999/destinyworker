interface AiGatewayEnv {
  CLOUDFLARE_AI_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  AI_GATEWAY_ID?: string;
  AI_GATEWAY_WEBHOOK_URL?: string;
}

type GeminiPayload = Record<string, any> & {
  model: string;
};

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getGatewayModel(model: string): string {
  if (!/^gemini-[A-Za-z0-9.-]+$/.test(model)) {
    throw new Error(`지원하지 않는 Gemini 모델 ID입니다: ${model}`);
  }
  return `google/${model}`;
}

async function requestAiGateway(
  env: AiGatewayEnv,
  payload: GeminiPayload,
  options?: Record<string, unknown>
): Promise<unknown> {
  const token = env.CLOUDFLARE_AI_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const gatewayId = env.AI_GATEWAY_ID?.trim();
  if (!token || !accountId || !gatewayId) {
    throw new Error("AI Gateway token, account ID 또는 gateway ID 설정이 없습니다.");
  }

  const input = { ...payload };
  delete input.model;
  const requestOptions = {
    ...options,
    extraHeaders: {
      ...(options && isRecord(options.extraHeaders) ? options.extraHeaders : {}),
      "cf-aig-allowed-providers": "google-ai-studio",
    },
  };

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "cf-aig-gateway-id": gatewayId,
        "cf-aig-collect-log-payload": "false",
      },
      body: JSON.stringify({
        model: getGatewayModel(payload.model),
        input,
        options: requestOptions,
      }),
    }
  );

  let responseBody: unknown;
  try {
    responseBody = await response.json();
  } catch {
    throw new Error(`AI Gateway가 JSON이 아닌 응답을 반환했습니다 (HTTP ${response.status}).`);
  }

  if (!response.ok || !isRecord(responseBody) || responseBody.success !== true) {
    const errors = isRecord(responseBody) && Array.isArray(responseBody.errors)
      ? responseBody.errors
          .map((error: unknown) => {
            if (!isRecord(error) || typeof error.message !== "string") return "";
            return typeof error.code === "number" || typeof error.code === "string"
              ? `${error.code}: ${error.message}`
              : error.message;
          })
          .filter(Boolean)
          .join("; ")
      : "";
    throw new Error(
      `AI Gateway 요청 실패 (HTTP ${response.status})${errors ? `: ${errors}` : ""}`
    );
  }

  return responseBody.result;
}

export function extractGeminiText(result: unknown): string {
  if (!isRecord(result)) {
    throw new Error("AI Gateway Gemini 응답 형식이 올바르지 않습니다.");
  }

  const candidates = Array.isArray(result.candidates)
    ? result.candidates
    : isRecord(result.response) && Array.isArray(result.response.candidates)
      ? result.response.candidates
      : undefined;
  if (!candidates) {
    throw new Error("AI Gateway Gemini 응답에 candidates가 없습니다.");
  }

  return candidates
    .flatMap((candidate: unknown) =>
      isRecord(candidate) && isRecord(candidate.content) && Array.isArray(candidate.content.parts)
        ? candidate.content.parts
        : []
    )
    .map((part: unknown) => isRecord(part) && typeof part.text === "string" ? part.text : "")
    .join("");
}

export async function generateGeminiContent(
  env: AiGatewayEnv,
  payload: GeminiPayload
): Promise<Record<string, any>> {
  const result = await requestAiGateway(env, payload);
  if (!isRecord(result)) {
    throw new Error("AI Gateway Gemini 응답 결과가 올바르지 않습니다.");
  }

  const usageMetadata = result.usageMetadata ?? result.usage;
  return {
    ...result,
    text: extractGeminiText(result),
    usageMetadata,
    response: {
      ...(isRecord(result.response) ? result.response : {}),
      usageMetadata,
    },
  };
}

export function createAiGatewayCallbackToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createAiGatewayWebhookUrl(
  env: AiGatewayEnv,
  userId: number,
  jobId: string,
  token: string
): string {
  const baseUrl = env.AI_GATEWAY_WEBHOOK_URL?.trim();
  if (!baseUrl) {
    throw new Error("AI Gateway webhook URL 설정이 없습니다.");
  }

  const url = new URL(baseUrl);
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isPrivateIpv4 =
    /^10\./.test(hostname) ||
    /^127\./.test(hostname) ||
    /^192\.168\./.test(hostname) ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname) ||
    /^169\.254\./.test(hostname);
  const isPrivateIpv6 =
    hostname.includes(":") &&
    (hostname === "::1" ||
      hostname.startsWith("fc") ||
      hostname.startsWith("fd") ||
      hostname.startsWith("fe80:"));
  const isPrivateHost =
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".lan") ||
    hostname.endsWith(".home") ||
    isPrivateIpv4 ||
    isPrivateIpv6;
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !hostname.includes(".") ||
    isPrivateHost
  ) {
    throw new Error("AI Gateway webhook URL은 공개 HTTPS 주소여야 합니다.");
  }

  url.searchParams.set("userId", String(userId));
  url.searchParams.set("jobId", jobId);
  url.searchParams.set("token", token);
  return url.toString();
}

export async function submitGeminiBackground(
  env: AiGatewayEnv,
  payload: GeminiPayload,
  webhookUrl: string
): Promise<string | undefined> {
  const result = await requestAiGateway(env, payload, {
    background: true,
    webhookUrl,
  });
  if (!isRecord(result)) {
    throw new Error("AI Gateway background 접수 응답이 올바르지 않습니다.");
  }

  return typeof result.id === "string" ? result.id : undefined;
}
