import { Context } from "hono";
import {
  getAnalysisBasePrice,
  refundPoints,
  usePoints,
} from "../../../common/paymentUtils";
import { createPrismaClient } from "../../../common/prismaUtils";
import { getUserFromToken, toUTC } from "../../../common/utils";
import { SERVER_MODEL_CONFIG } from "./utils";

type FacePalmKind = "palmistry" | "physiognomy";

interface FacePalmRequest {
  profileId: number;
  kind: FacePalmKind;
  i18n?: string;
  timezone?: string;
}

function extractImageUrl(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return trimmed;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.imageUrl === "string" && parsed.imageUrl.trim()) {
        return parsed.imageUrl.trim();
      }
    } catch {
      return null;
    }
  }
  if (typeof value === "object" && value !== null) {
    const url = (value as Record<string, unknown>).imageUrl;
    if (typeof url === "string" && url.trim()) {
      return url.trim();
    }
  }
  return null;
}

function inferMimeType(imageUrl: string, contentType?: string | null): string {
  const normalized = (contentType || "").split(";")[0].trim().toLowerCase();
  if (normalized.startsWith("image/")) {
    return normalized;
  }
  const lowerUrl = imageUrl.toLowerCase().split("?")[0];
  if (lowerUrl.endsWith(".png")) return "image/png";
  if (lowerUrl.endsWith(".webp")) return "image/webp";
  if (lowerUrl.endsWith(".gif")) return "image/gif";
  if (lowerUrl.endsWith(".heic")) return "image/heic";
  if (lowerUrl.endsWith(".heif")) return "image/heif";
  return "image/jpeg";
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function loadImageAsBase64(
  imageUrl: string,
  env: any
): Promise<{ base64: string; mimeType: string }> {
  const r2PublicUrl = typeof env.R2_PUBLIC_URL === "string" ? env.R2_PUBLIC_URL.replace(/\/+$/, "") : "";

  if (r2PublicUrl && env.DESTINY_R2 && imageUrl.startsWith(`${r2PublicUrl}/`)) {
    const objectKey = decodeURIComponent(imageUrl.slice(r2PublicUrl.length + 1).split("?")[0]);
    const r2Object = await env.DESTINY_R2.get(objectKey);
    if (r2Object) {
      const buffer = await r2Object.arrayBuffer();
      const mimeType = inferMimeType(imageUrl, r2Object.httpMetadata?.contentType);
      return {
        base64: arrayBufferToBase64(buffer),
        mimeType,
      };
    }
  }

  const response = await fetch(imageUrl);
  if (!response.ok) {
    throw new Error(`이미지를 불러오지 못했습니다. (HTTP ${response.status})`);
  }
  const buffer = await response.arrayBuffer();
  const mimeType = inferMimeType(imageUrl, response.headers.get("content-type"));
  return {
    base64: arrayBufferToBase64(buffer),
    mimeType,
  };
}

function parseOptions(optionsJson?: string | null): Record<string, any> | null {
  if (!optionsJson) return null;
  try {
    return JSON.parse(optionsJson);
  } catch {
    return null;
  }
}

function buildLanguageInstruction(i18n: string): string {
  switch (i18n) {
    case "en":
      return "Write the entire response in natural English.";
    case "ja":
      return "Write the entire response in natural Japanese.";
    case "zh":
      return "Write the entire response in natural Simplified Chinese.";
    case "vi":
      return "Write the entire response in natural Vietnamese.";
    case "ko":
    default:
      return "전체 답변을 자연스럽고 읽기 쉬운 한국어 마크다운 형식으로 작성하세요.";
  }
}

function buildFacePalmPrompts(
  profile: any,
  kind: FacePalmKind,
  i18n: string
): { systemPrompt: string; userPrompt: string; analysisType: string } {
  const isPalm = kind === "palmistry";
  const analysisType = isPalm ? "손금" : "관상";
  const birthTime =
    profile.hour != null && profile.hour !== ""
      ? `${profile.hour}시 ${profile.minute || "00"}분`
      : "시간 모름";

  const profileSummaryLines = [
    `- 이름: ${profile.name}`,
    `- 성별: ${profile.gender}`,
    `- 생년월일: ${profile.year}년 ${profile.month}월 ${profile.day}일 (${profile.calendar}) ${birthTime}`,
    profile.country || profile.city
      ? `- 출생지: ${[profile.country, profile.city].filter(Boolean).join(" ")}`
      : null,
    profile.bloodType ? `- 혈액형: ${profile.bloodType}` : null,
    profile.mbti ? `- MBTI: ${profile.mbti}` : null,
    profile.constellation ? `- 별자리: ${profile.constellation}` : null,
    profile.context ? `- 메모/고민: ${profile.context}` : null,
  ].filter(Boolean);

  const systemPrompt = isPalm
    ? [
        "당신은 전통 수상학(손금)과 명리학(사주)을 함께 해석하는 전문 상담가입니다.",
        "사용자가 업로드한 손바닥 이미지를 관찰하여 실제로 보이는 특징만을 바탕으로 균형 잡히고 구체적인 손금 해석을 제공합니다.",
        "사주 프로필 정보(성별, 생년월일시, 성향 정보 등)와 손금의 흐름을 자연스럽게 연계하여 통찰을 제공하세요.",
        "이미지에서 선명하게 보이지 않는 선이나 특징은 억지로 지어내지 말고, 확인 가능한 범위와 촬영 팁을 부드럽게 안내하세요.",
        "외모나 신체를 비하하거나 단정적인 불안감을 주는 표현은 피하고, 참고용·자기성찰용 해석임을 마지막에 짧게 안내하세요.",
        buildLanguageInstruction(i18n),
      ].join("\n")
    : [
        "당신은 전통 관상학(인상학)과 명리학(사주)을 함께 해석하는 전문 상담가입니다.",
        "사용자가 업로드한 얼굴 이미지를 관찰하여 실제로 보이는 전체 인상과 주요 부위 특징을 바탕으로 품위 있고 균형 잡힌 관상 해석을 제공합니다.",
        "사주 프로필 정보(성별, 생년월일시, 성향 정보 등)와 관상의 기운을 자연스럽게 연계하여 통찰을 제공하세요.",
        "이미지에서 확인이 어려운 각도나 조명이 있으면 무리하게 추측하지 말고 확인 가능한 범위 내에서 해석하세요.",
        "외모 평가·비하·건강 진단이나 단정적인 흉사 표현은 절대 피하고, 참고용·자기성찰용 해석임을 마지막에 짧게 안내하세요.",
        buildLanguageInstruction(i18n),
      ].join("\n");

  const userPrompt = isPalm
    ? [
        `다음 프로필 사용자의 손금 이미지를 분석하고 사주 기질과 연계해 해석해주세요.`,
        "",
        "### 프로필 정보",
        ...profileSummaryLines,
        "",
        "### 작성 구성 (마크다운)",
        "1. **전체 손 모양과 기운 요약**",
        "2. **주요 손금 해석** (생명선, 두뇌선, 감정선, 운명선 중 보이는 선 중심)",
        "3. **재물운·직업운·인간관계 포인트**",
        "4. **사주 프로필과의 연계 해석**",
        "5. **앞으로의 조언 및 개운 팁**",
        "",
        "※ 참고: 실제 이미지가 손바닥 사진이 아니거나 선이 거의 보이지 않는 경우, 그 사실을 정중히 안내하고 선명한 손금 촬영 방법을 알려주세요.",
      ].join("\n")
    : [
        `다음 프로필 사용자의 관상 이미지를 분석하고 사주 기질과 연계해 해석해주세요.`,
        "",
        "### 프로필 정보",
        ...profileSummaryLines,
        "",
        "### 작성 구성 (마크다운)",
        "1. **전체 인상과 기운 요약**",
        "2. **주요 부위별 관상 특징** (이마/초년운, 눈·눈썹/중년운, 코/재물운, 입·턱/말년운 중 보이는 부위 중심)",
        "3. **성향·대인관계·직업운 포인트**",
        "4. **사주 프로필과의 연계 해석**",
        "5. **앞으로의 조언 및 개운 팁**",
        "",
        "※ 참고: 실제 이미지가 인물 얼굴 사진이 아니거나 얼굴이 가려져 분석이 어려운 경우, 그 사실을 정중히 안내하고 정면 촬영 방법을 알려주세요.",
      ].join("\n");

  return { systemPrompt, userPrompt, analysisType };
}

function formatAnalysisResponse(record: any) {
  const options = parseOptions(record.optionsJson);
  return {
    id: record.id,
    analysisType: record.analysisType,
    type: record.type,
    title: record.title,
    aiResponse: record.aiResponse,
    status: options?.jobStatus || (record.analysisCompletedAt ? "completed" : "processing"),
    jobId: options?.jobId ?? null,
    modelUsed: record.modelUsed,
    pointsSpent: record.pointsSpent,
    isFavorite: record.isFavorite,
    createdAt: toUTC(record.createdAt),
    analysisStartedAt: toUTC(record.analysisStartedAt),
    analysisCompletedAt: toUTC(record.analysisCompletedAt),
    i18n: record.i18n || undefined,
    timezone: record.timezone || undefined,
    options,
    profileId: options?.profileId ?? null,
    kind: options?.kind ?? record.type,
    imageUrl: options?.imageUrl ?? null,
  };
}

/**
 * 특정 프로필의 기존 관상/손금 분석 결과 조회 API
 * GET /api/ai/analysis/face-palm?profileId=123
 */
export async function getFacePalmAnalyses(c: Context): Promise<Response> {
  const user = await getUserFromToken(c);
  if (!user) {
    return c.json({ error: "Unauthorized: Invalid token" }, 401);
  }

  try {
    const { searchParams } = new URL(c.req.url);
    const profileId = Number(searchParams.get("profileId"));
    if (!Number.isInteger(profileId) || profileId <= 0) {
      return c.json({ error: "유효한 profileId가 필요합니다." }, 400);
    }

    const prisma = createPrismaClient(c.env.DB);
    try {
      const profile = await prisma.sajuProfile.findFirst({
        where: { id: profileId, userId: user.id },
        select: { id: true, palmistry: true, physiognomy: true },
      });

      if (!profile) {
        return c.json({ error: "프로필을 찾을 수 없습니다." }, 404);
      }

      const records = await prisma.sajuAnalysis.findMany({
        where: {
          userId: user.id,
          type: { in: ["palmistry", "physiognomy"] },
        },
        select: {
          id: true,
          analysisType: true,
          type: true,
          title: true,
          aiResponse: true,
          modelUsed: true,
          pointsSpent: true,
          isFavorite: true,
          createdAt: true,
          analysisStartedAt: true,
          analysisCompletedAt: true,
          i18n: true,
          timezone: true,
          ...({ optionsJson: true } as any),
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      let palmistry: any = null;
      let physiognomy: any = null;

      for (const record of records as any[]) {
        const opts = parseOptions(record.optionsJson);
        if (Number(opts?.profileId) !== profileId) continue;

        if (!palmistry && record.type === "palmistry") {
          palmistry = formatAnalysisResponse(record);
        } else if (!physiognomy && record.type === "physiognomy") {
          physiognomy = formatAnalysisResponse(record);
        }
        if (palmistry && physiognomy) break;
      }

      return c.json(
        {
          success: true,
          profileId,
          images: {
            palmistry: extractImageUrl(profile.palmistry),
            physiognomy: extractImageUrl(profile.physiognomy),
          },
          palmistry,
          physiognomy,
        },
        200
      );
    } finally {
      await prisma.$disconnect();
    }
  } catch (error) {
    console.error("관상/손금 분석 조회 오류:", error);
    return c.json(
      {
        error: "관상/손금 분석 결과를 조회하는 중 오류가 발생했습니다.",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      500
    );
  }
}

/**
 * 프로필에 업로드된 관상/손금 이미지를 분석하고 DB(SajuAnalysis)에 저장하는 API
 * POST /api/ai/analysis/face-palm
 */
export async function analyzeFacePalm(c: Context): Promise<Response> {
  const user = await getUserFromToken(c);
  if (!user) {
    return c.json({ error: "Unauthorized: Invalid token" }, 401);
  }

  let pointsDeducted = false;
  let pointsCost = 0;
  let reference = "";
  let kind: FacePalmKind = "physiognomy";

  try {
    const body = (await c.req.json()) as FacePalmRequest;
    const profileId = Number(body?.profileId);
    kind = body?.kind;
    const i18n = body?.i18n || "ko";
    const timezone = body?.timezone || "Asia/Seoul";

    if (!Number.isInteger(profileId) || profileId <= 0) {
      return c.json({ error: "유효한 profileId가 필요합니다." }, 400);
    }
    if (kind !== "palmistry" && kind !== "physiognomy") {
      return c.json({ error: "kind는 'palmistry' 또는 'physiognomy'여야 합니다." }, 400);
    }

    const prisma = createPrismaClient(c.env.DB);
    let profile: any = null;
    try {
      profile = await prisma.sajuProfile.findFirst({
        where: { id: profileId, userId: user.id },
      });
    } finally {
      await prisma.$disconnect();
    }

    if (!profile) {
      return c.json({ error: "프로필을 찾을 수 없습니다." }, 404);
    }

    const imageUrl = extractImageUrl(kind === "palmistry" ? profile.palmistry : profile.physiognomy);
    if (!imageUrl) {
      return c.json(
        {
          error:
            kind === "palmistry"
              ? "프로필에 업로드된 손금 이미지가 없습니다."
              : "프로필에 업로드된 관상 이미지가 없습니다.",
        },
        400
      );
    }

    const { base64, mimeType } = await loadImageAsBase64(imageUrl, c.env);

    const { systemPrompt, userPrompt, analysisType } = buildFacePalmPrompts(profile, kind, i18n);
    pointsCost = getAnalysisBasePrice(analysisType, kind);
    reference = `analysis_${kind}_${profileId}_${Date.now()}`;

    const pointResult = await usePoints(
      c.env.DB,
      user.id,
      pointsCost,
      `${analysisType} 분석 서비스 이용`,
      reference,
      undefined
    );

    if (!pointResult.success) {
      return c.json(
        {
          error: "포인트가 부족합니다.",
          details: pointResult.message,
          data: pointResult.data,
        },
        402
      );
    }
    pointsDeducted = true;

    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    const model = SERVER_MODEL_CONFIG.geminiModel;
    const gatewayInput = {
      model,
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [
        {
          role: "user",
          parts: [
            { text: userPrompt },
            {
              inlineData: {
                data: base64,
                mimeType,
              },
            },
          ],
        },
      ],
      generationConfig: {
        ...SERVER_MODEL_CONFIG.generationConfig,
        maxOutputTokens: 8192,
      },
      safetySettings: SERVER_MODEL_CONFIG.safetySettings,
    } as any;
    const sajuDataSnapshot = [{
      정보: {
        생년월일: {
          name: profile.name,
          year: profile.year,
          month: profile.month,
          day: profile.day,
          hour: profile.hour || undefined,
          minute: profile.minute || undefined,
          gender: profile.gender,
          calendar: profile.calendar,
          city: profile.city || undefined,
          country: profile.country || undefined,
          calculationMethod: profile.calculationMethod || undefined,
        },
      },
    }];

    const options = {
      profileId: profile.id,
      kind,
      imageUrl,
      i18n,
      timezone,
      jobId,
    };
    const objectId = c.env.SAJU_ANALYSIS_WORKER.idFromName(`user_${user.id}_${jobId}`);
    const stub = c.env.SAJU_ANALYSIS_WORKER.get(objectId);
    let registrationError: unknown;
    let registered = false;
    try {
      const enqueueResponse = await stub.fetch("https://saju-analysis-worker/jobs/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          analysisType,
          type: kind,
          pointsCost,
          reference,
          i18n,
          timezone,
          userPrompt,
          systemPrompt,
          sajuData: sajuDataSnapshot,
          model,
          optionsJson: JSON.stringify({ ...options, jobStatus: "processing" }),
          jobId,
          gatewayInput,
        }),
      });
      const enqueueResult = await enqueueResponse.json() as any;
      if (enqueueResponse.ok && enqueueResult?.success && enqueueResult.jobId === jobId) {
        registered = true;
      } else {
        registrationError = new Error(enqueueResult?.error || "분석 작업을 등록하지 못했습니다.");
      }
    } catch (error) {
      registrationError = error;
    }

    if (!registered) {
      try {
        const statusResponse = await stub.fetch(
          `https://saju-analysis-worker/jobs/status?jobId=${encodeURIComponent(jobId)}`
        );
        const statusResult = await statusResponse.json() as any;
        registered =
          statusResponse.ok &&
          statusResult?.success === true &&
          statusResult.jobId === jobId;
      } catch (statusError) {
        console.error("[FacePalm] Unable to confirm job registration", {
          jobId,
          error: statusError instanceof Error ? statusError.message : "Unknown error",
        });
      }
    }
    if (!registered) {
      throw registrationError instanceof Error
        ? registrationError
        : new Error("분석 작업을 등록하지 못했습니다.");
    }

    return c.json(
      {
        success: true,
        jobId,
        status: "pending",
        points: {
          deducted: pointsCost,
          remaining: pointResult.remainingPoints ?? null,
          message: pointResult.message ?? null,
        },
      },
      202
    );
  } catch (error) {
    console.error("관상/손금 분석 API 오류:", error);
    if (pointsDeducted && pointsCost > 0) {
      try {
        await refundPoints(
          c.env.DB,
          user.id,
          pointsCost,
          `${kind === "palmistry" ? "손금" : "관상"} 분석 실패로 인한 포인트 환불`,
          reference
        );
      } catch (refundError) {
        console.error("관상/손금 포인트 환불 오류:", refundError);
      }
    }
    return c.json(
      {
        error: "관상/손금 분석 중 오류가 발생했습니다.",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      500
    );
  }
}
