import { getAnalysisBasePrice, updatePointTransactionAnalysisId, refundPoints } from "../../../../common/paymentUtils";
import {
  createAiGatewayCallbackToken,
  createAiGatewayWebhookUrl,
  extractGeminiText,
  generateGeminiContent,
  submitGeminiBackground,
} from "../aiGateway";
import {
  buildGeminiPayload,
  generateTitle,
  saveSajuAnalysisInitial,
  updateSajuAnalysis,
  ensureCelebrityTranslation,
  type AnalysisJob
} from "../utils";
import { createPrismaClient } from "../../../../common/prismaUtils";
import { logApi } from "../../../../common/historyLogger";

const JOB_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * `/analysis` jobs return after registration; Durable Object background processing
 * continues independently of the submitting HTTP request.
 */
export class SajuAnalysisWorker implements DurableObject {
  private state: DurableObjectState;
  private env: any;
  private jobs: Map<string, AnalysisJob> = new Map();
  private jobTimeouts: Map<string, any> = new Map();
  private isProcessingFromAlarm: boolean = false;
  private historyLoggedJobIds: Set<string> = new Set();
  // 동일 작업에 대해 실패/환불이 중복 실행되지 않도록 가드
  private failedJobIds: Set<string> = new Set();

  constructor(state: DurableObjectState, env: any) {
    this.state = state;
    this.env = env;
  }

  /**
   * 공통 Job 객체 생성 로직
   */
  private createJob(body: any, jobId?: string, analysisId?: number): AnalysisJob {
    const generatedJobId = jobId || `job_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    return {
      id: generatedJobId,
      userId: body.userId,
      analysisType: body.analysisType || "general",
      type: body.type || "individual", 
      pointsCost: body.pointsCost || getAnalysisBasePrice(body.analysisType, body.type),
      reference: body.reference,
      i18n: body.i18n || "ko",
      timezone: body.timezone || "Asia/Seoul",
      userPrompt: body.userPrompt,
      systemPrompt: body.systemPrompt,
      sajuData: body.sajuData,
      conversationHistory: body.conversationHistory,
      model: body.model,
      destination: body.destination,
      // 재질문/옵션 관련 전달 필드 유지
      followUpMode: body.followUpMode,
      optionsJson: body.optionsJson,
      previousTitle: body.previousTitle,
      ...(analysisId && { analysisId }),
      createdAt: new Date().toISOString(),
      status: "pending",
    };
  }

  /**
   * 실패 시 히스토리 로깅(중복 방지)
   */
  private async logHistoryOnce(job: AnalysisJob, message: string, routeHint?: string): Promise<void> {
    try {
      if (!job?.id || this.historyLoggedJobIds.has(job.id)) return;
      this.historyLoggedJobIds.add(job.id);
      const prisma = createPrismaClient(this.env.DB);
      const createdAtMs = Date.parse(job.createdAt || "");
      const durationMs = isFinite(createdAtMs) ? (Date.now() - createdAtMs) : undefined;
      const route = (job as any)?.route || routeHint || "/jobs/unknown";
      await logApi(prisma as any, {
        method: "POST",
        url: route,
        statusCode: 500,
        durationMs,
        user: job.userId ? { id: job.userId } : undefined,
        params: { analysisType: job.analysisType, type: job.type, model: job.model },
        notes: message,
      });
      await (prisma as any).$disconnect?.();
    } catch {
      // ignore logging errors
    }
  }

  /**
   * 공통 에러 응답 생성
   */
  private createErrorResponse(message: string, details: string, status: number = 400): Response {
    return new Response(
      JSON.stringify({
        error: message,
        details: details,
      }),
      {
        status,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  /**
   * 공통 성공 응답 생성
   */
  private createSuccessResponse(data: any): Response {
    return new Response(JSON.stringify(data), {
      headers: { "Content-Type": "application/json" },
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    switch (path) {
      case "/jobs/status":
        return this.handleJobStatus(request);
      case "/jobs/create":
        return this.handleJobCreate(request);
      case "/jobs/update":
        return this.handleJobUpdate(request);
      case "/jobs/stream":
        return this.handleJobStream(request);
      case "/jobs/process":
        return this.handleJobProcess(request);
      case "/jobs/gateway-webhook":
        return this.handleGatewayWebhook(request);
      default:
        return new Response("Not Found", { status: 404 });
    }
  }

  /**
   * Job 상태 조회
   * GET /jobs/status?jobId=xxx
   */
  private async handleJobStatus(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const jobId = url.searchParams.get("jobId");

    if (!jobId) {
      return this.createErrorResponse("Job ID is required", "jobId parameter is missing");
    }

    let job = this.jobs.get(jobId);
    if (!job) {
      // 스토리지에서 복구 시도
      const stored = await this.state.storage.get<AnalysisJob>(jobId);
      if (stored) {
        job = stored;
        this.jobs.set(jobId, job);
      }
    }
    if (!job) {
      return this.createErrorResponse("Job not found", `Job with id ${jobId} not found`, 404);
    }

    return this.createSuccessResponse({
      jobId: job.id,
      status: job.status,
      createdAt: job.createdAt,
      result: job.result,
      error: job.error,
    });
  }

  /**
   * Job 생성
   * POST /jobs/create
   */
  private async handleJobCreate(request: Request): Promise<Response> {
    try {
      const body = (await request.json()) as any;
      const { gatewayInput, ...jobBody } = body;
      const job = this.createJob(jobBody, body.jobId);

      // 생성 직후 상태 저장
      this.jobs.set(job.id, job);
      await this.state.storage.put(job.id, job);

      // 알람은 작업을 재실행하지 않고, 실행이 중단된 작업의 시간 초과만 처리한다.
      await this.scheduleJobDeadlineAlarm(job);
      this.state.waitUntil(this.initializeAndProcessJob(job, gatewayInput));

      return this.createSuccessResponse({
        success: true,
        jobId: job.id,
        message: "분석 작업이 등록되었습니다. 처리 대기 중입니다.",
        status: "pending",
      });
    } catch (error) {
      return this.createErrorResponse(
        "Invalid request body",
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }

  /**
   * Job 상태 업데이트
   * POST /jobs/update
   */
  private async handleJobUpdate(request: Request): Promise<Response> {
    try {
      const body = (await request.json()) as any;
      const { jobId, status, result, error } = body;

      if (!jobId) {
        return this.createErrorResponse("Job ID is required", "jobId is missing from request body");
      }

      const job = this.jobs.get(jobId);
      if (!job) {
        return this.createErrorResponse("Job not found", `Job with id ${jobId} not found`, 404);
      }

      job.status = status;
      if (result) job.result = result;
      if (error) job.error = error;

      return this.createSuccessResponse({
        success: true,
        jobId: jobId,
        status: job.status,
      });
    } catch (error) {
      return this.createErrorResponse(
        "Invalid request body",
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }

  /**
   * 실시간 스트리밍 처리
   * POST /jobs/stream
   */
  private async handleJobStream(request: Request): Promise<Response> {
    let tempJob: AnalysisJob | undefined;
    try {
      const body = (await request.json()) as any;
      
      // 1. 임시 job 객체 생성 (DB 저장용)
      tempJob = this.createJob(body, body.jobId);
      tempJob.status = "processing";
      (tempJob as any).route = "/jobs/stream";

      // 2. DB에 초기 레코드 생성 (스트리밍도 미리 생성하여 통일)
      const analysisStartedAt = new Date();
      const title = generateTitle(tempJob);

      const initialSaveResult = await saveSajuAnalysisInitial(
        tempJob,
        title,
        analysisStartedAt,
        this.env
      );

      if (!initialSaveResult.success) {
        const message = `스트리밍 분석 작업 초기화에 실패했습니다: ${initialSaveResult.error}`;
        await this.failJob(tempJob, message);
        return this.createErrorResponse("스트리밍 작업 초기화 실패", message, 500);
      }

      // 3. analysisId를 포함한 최종 job 객체 저장
      tempJob.analysisId = initialSaveResult.analysisId;
      this.jobs.set(tempJob.id, tempJob);
      await this.state.storage.put(tempJob.id, tempJob);

      // 스트리밍 처리 시작 (클라이언트로 스트리밍 응답 전송)
      return this.processStreamingJob(tempJob.id, true);
    } catch (error) {
      if (tempJob) {
        await this.failJob(
          tempJob,
          error instanceof Error ? error.message : "Unknown error"
        );
      }
      return this.createErrorResponse(
        "Invalid request body",
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }

  private async processStreamingJob(
    jobId: string,
    shouldStreamToClient: boolean = true,
    gatewayInput?: any
  ): Promise<Response> {
    const job = this.jobs.get(jobId);
    if (!job) {
      return this.createErrorResponse("Job not found", `Job with id ${jobId} not found`, 404);
    }

    try {
      // 처리 시작 상태 업데이트
      job.status = "processing";
      // 10분 타임아웃 스케줄링
      this.scheduleJobTimeout(job);
      await this.state.storage.put(job.id, job);

      const payload = gatewayInput ?? buildGeminiPayload(job);

      job.aiStartedAt = new Date().toISOString();
      if (!shouldStreamToClient) {
        if (job.gatewayWebhookToken) {
          return this.createSuccessResponse({
            success: true,
            jobId,
            analysisId: job.analysisId,
            status: "processing",
          });
        }
        job.gatewayWebhookToken = createAiGatewayCallbackToken();
        await this.state.storage.put(job.id, job);

        const webhookUrl = createAiGatewayWebhookUrl(
          this.env,
          job.userId,
          job.id,
          job.gatewayWebhookToken
        );
        job.gatewayRunId = await submitGeminiBackground(this.env, payload, webhookUrl);
        await this.state.storage.put(job.id, job);
        return this.createSuccessResponse({
          success: true,
          jobId,
          analysisId: job.analysisId,
          status: "processing",
        });
      }

      await this.state.storage.put(job.id, job);

      const response = await generateGeminiContent(this.env, payload);
      const streamingResp = (async function* () {
        yield { text: response.text, usageMetadata: response.usageMetadata };
      })();
      return this.createStreamingResponse(job, streamingResp, jobId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      await this.failJob(job, message);
      if (shouldStreamToClient) {
        return this.createSSEErrorAndClose(job.error || message);
      }
      return this.createErrorResponse("스트리밍 처리 실패", job.error || message, 500);
    }
  }

  /**
   * 클라이언트로 스트리밍 응답을 전송하는 처리
   */
  private createStreamingResponse(job: AnalysisJob, streamingResp: any, jobId: string): Response {
    let fullResponse = "";
    let latestUsageMetadata: any = null;
    const self = this;
    let streamCanceledByClient = false;

    const stream = new ReadableStream({
      async start(controller) {
        try {
          // 스트리밍 응답을 클라이언트로 전송하면서 응답 수집
          for await (const chunk of streamingResp) {
            // 타임아웃 등으로 실패 처리되었는지 확인하고 중단
            const latest = self.jobs.get(job.id);
            if (latest && latest.status === "failed") {
              const timeoutData = `data: ${JSON.stringify({
                type: "error",
                message: latest.error || "작업이 중단되었습니다.",
              })}\n\n`;
              controller.enqueue(new TextEncoder().encode(timeoutData));
              break;
            }

            if (chunk.text) {
              fullResponse += chunk.text;
              
              if (chunk.usageMetadata) {
                latestUsageMetadata = chunk.usageMetadata;
              }
              if (!streamCanceledByClient) {
                const data = `data: ${JSON.stringify({ text: chunk.text })}\n\n`;
                controller.enqueue(new TextEncoder().encode(data));
              }
            } else {
              if (!streamCanceledByClient) {
                const data = `data: ${JSON.stringify(chunk)}\n\n`;
                controller.enqueue(new TextEncoder().encode(data));
              }
            }
          }

          // 스트리밍 완료 후 저장/업데이트는 항상 백그라운드에서만 수행
          // 품질 검증과 성공 저장/실패 환불을 최종화 로직으로 위임
          self.state.waitUntil(self.finalizeAndPersist(job.id, fullResponse, latestUsageMetadata));
          if (!streamCanceledByClient) {
            controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
            controller.close();
          }
        } catch (error) {
          console.error("스트리밍 오류:", error);
          const message = error instanceof Error ? error.message : "Unknown error";
          await self.failJob(job, message);
          const errorData = `data: ${JSON.stringify({
            type: "error",
            message: job.error || message,
          })}\n\n`;
          if (!streamCanceledByClient) {
            controller.enqueue(new TextEncoder().encode(errorData));
            controller.close();
          }
        } finally {
          // no-op
        }
      },
      async cancel(_reason) {
        // 클라이언트가 SSE 연결을 끊었지만, 서버는 계속 처리해서 저장
        streamCanceledByClient = true;
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  }

  private createSSEErrorAndClose(message: string): Response {
    const stream = new ReadableStream({
      start(controller) {
        const error = `data: ${JSON.stringify({ type: "error", message })}\n\n`;
        controller.enqueue(new TextEncoder().encode(error));
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  }

  /**
   * 분석 결과 저장 및 Job 업데이트 공통 로직
   */
  private async saveAnalysisAndUpdateJob(job: AnalysisJob, fullResponse: string, latestUsageMetadata: any, chartJson?: string | null): Promise<void> {
    const analysisCompletedAt = new Date();

    if (!job.analysisId) {
      throw new Error("analysisId가 없어서 분석 결과를 업데이트할 수 없습니다.");
    }

    // 이미 실패 처리된 작업이면 저장을 건너뜁니다.
    if (job.status === "failed" || job.status === "completed") {
      return;
    }

    this.setJobOptionsStatus(job, "completed");
    const saveResult = await updateSajuAnalysis(
      job.analysisId,
      fullResponse,
      analysisCompletedAt,
      this.env,
      latestUsageMetadata,
      chartJson ?? null,
      job.optionsJson
    );

    if (saveResult.success) {
      await this.updateJobAfterSave(job, fullResponse, saveResult, latestUsageMetadata);
      await this.state.storage.put(job.id, job);
      // 후처리: 목적지가 지정된 경우 자동 반영 (예: celebrityTranslation 업데이트)
      try {
        if (job.destination && job.destination.type === "celebrityTranslation") {
          const prisma = createPrismaClient(this.env.DB);
          const { celebrityId, languageCode } = job.destination;

          // 번역 레코드 보장(없으면 생성/보완)
          await ensureCelebrityTranslation(this.env, celebrityId, languageCode);

          // aiResponse 업데이트(보장된 레코드 기준)
          const profile = await prisma.sajuProfile.findFirst({
            where: { slug: celebrityId, isCelebrity: true },
            select: { id: true },
          });
          const target = profile
            ? await prisma.sajuProfileTranslation.findFirst({
            where: { profileId: profile.id, languageCode },
            select: { id: true },
          })
            : null;
          if (target) {
            await prisma.sajuProfileTranslation.update({
              where: { id: target.id },
              data: { aiResponse: fullResponse },
            });
          }
          await prisma.$disconnect();
        }
      } catch (postProcessError) {
        console.error("[SajuAnalysisWorker] 후처리(목적지 반영) 실패:", postProcessError);
        // 후처리 실패는 작업 실패로 간주하지 않음
      }
    } else {
      throw new Error(`분석 결과 저장 실패: ${saveResult.error}`);
    }
  }

  /**
   * 응답 품질 검사: 빈값, 30자 이하, 생성 시작 후 10초 이내 완료
   */
  private isPoorResponse(job: AnalysisJob, fullResponse: string, completedAt: Date): boolean {
    const text = (fullResponse || "").trim();
    if (text.length === 0) return true;
    if (text.length <= 30) return true;
    const startedMs = Date.parse(job.aiStartedAt || "");
    if (Number.isFinite(startedMs)) {
      const elapsed = completedAt.getTime() - startedMs;
      if (elapsed <= 10_000) return true;
    }
    return false;
  }

  /**
   * 최종화: 품질검사 → 성공 저장 또는 실패 환불
   * 항상 백그라운드에서만 호출되어야 함
   */
  private async finalizeAndPersist(jobId: string, fullResponse: string, latestUsageMetadata: any): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    try {
      // 이미 완료/실패된 작업은 중복 저장 방지
      if (job.status === "completed" || job.status === "failed") {
        return;
      }
      const completedAt = new Date();

      // highQuality(true)인 경우에만 차트(JSON 부록)를 파싱하여 저장
      let cleanedResponse = fullResponse;
      let extractedChartJson: string | null = null;
      try {
        let shouldParseChart = false;
        try {
          const opts = job.optionsJson ? JSON.parse(job.optionsJson) : undefined;
          const isHighQuality = Boolean(opts?.highQuality);
          if (isHighQuality && ["대운", "종합운세"].includes(job.analysisType)) {
            shouldParseChart = true;
          }
        } catch (_) { /* ignore parse error */ }

        if (shouldParseChart) {
          const startTag = "===JSON_START===";
          const endTag = "===JSON_END===";
          const startIdx = fullResponse.indexOf(startTag);
          const endIdx = fullResponse.indexOf(endTag);
          if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
            const jsonRaw = fullResponse.slice(startIdx + startTag.length, endIdx).trim();
            cleanedResponse = (fullResponse.slice(0, startIdx) + fullResponse.slice(endIdx + endTag.length)).trim();
            try { JSON.parse(jsonRaw); extractedChartJson = jsonRaw; } catch (_) { extractedChartJson = null; }
          }
        }
      } catch (_) { /* ignore */ }

      // 품질 검사: 미달 시 즉시 실패 처리 (재시도 없음)
      const poor = this.isPoorResponse(job, cleanedResponse, completedAt);
      if (poor) {
        await this.failJob(job, "응답 품질 미달(빈 응답/짧은 응답/너무 빠른 완료)");
        return;
      }

      // 품질 통과 → 저장 및 완료 처리
      await this.saveAnalysisAndUpdateJob(job, cleanedResponse, latestUsageMetadata, extractedChartJson);
      await this.state.storage.put(job.id, job);
    } catch (e) {
      await this.failJob(job!, e instanceof Error ? e.message : "Unknown error");
    } finally {
      this.clearJobTimeout(jobId);
    }
  }

  /**
   * 저장 완료 후 Job 상태 업데이트 공통 로직
   */
  private async updateJobAfterSave(job: AnalysisJob, fullResponse: string, saveResult: any, latestUsageMetadata: any): Promise<void> {
    // 포인트 거래 기록의 analysisId 업데이트
    try {
      await updatePointTransactionAnalysisId(
        this.env.DB,
        job.userId,
        job.reference,
        job.analysisId!
      )
    } catch (updateTransactionError) {
      console.error("[SajuAnalysisWorker] 포인트 거래 analysisId 업데이트 오류:", updateTransactionError);
    }

    job.status = "completed";
    job.result = {
      answer: fullResponse,
      analysisId: job.analysisId,
      metadata: {
        modelUsed: job.model,
        timestamp: new Date().toISOString(),
        // usageMetadata 저장
        ...(latestUsageMetadata && {
          usageMetadata: latestUsageMetadata,
          modelVersion: job.model,
        }),
      },
    }
  }

  /**
   * 장시간 비동기 처리
   * POST /jobs/process
   */
  private async handleJobProcess(request: Request): Promise<Response> {
    try {
      const body = (await request.json()) as any;
      
      const job = this.createJob(body, body.jobId, body.analysisId);
      job.status = "processing";
      (job as any).route = "/jobs/process";
      
      this.jobs.set(job.id, job);
      await this.state.storage.put(job.id, job);
      await this.scheduleJobDeadlineAlarm(job);

      // 스트리밍 처리 시작 (클라이언트로 스트리밍 응답 전송하지 않음)
      return this.processStreamingJob(job.id, false);
    } catch (error) {
      console.error(`[SajuAnalysisWorker] 작업 시작 실패:`, error);
      return this.createErrorResponse(
        "장시간 작업 시작 실패",
        error instanceof Error ? error.message : "Unknown error",
        500
      );
    }
  }

  private formatGatewayError(error: unknown): string {
    let message = "";
    if (typeof error === "string") {
      message = error;
    } else if (typeof error === "object" && error !== null) {
      const err = error as Record<string, any>;
      const code =
        typeof err.code === "number" || typeof err.code === "string"
          ? String(err.code)
          : typeof err.status === "number" || typeof err.status === "string"
            ? String(err.status)
            : "";
      const text =
        typeof err.message === "string"
          ? err.message
          : (() => {
              try {
                return JSON.stringify(err);
              } catch {
                return "";
              }
            })();
      message = code && text ? `${code}: ${text}` : text || code;
    }

    const normalized = message.replace(/\s+/g, " ").trim();
    return normalized.length > 300 ? `${normalized.slice(0, 300)}...` : normalized;
  }

  private async handleGatewayWebhook(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const jobId = url.searchParams.get("jobId");
    const token = request.headers.get("x-aig-webhook-token");
    if (!jobId || !token) {
      return this.createErrorResponse("Invalid callback", "jobId or callback token is missing", 400);
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return this.createErrorResponse("Invalid callback", "Callback body must be JSON", 400);
    }
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      return this.createErrorResponse("Invalid callback", "Callback body has an invalid format", 400);
    }

    let job = this.jobs.get(jobId);
    if (!job) {
      job = await this.state.storage.get<AnalysisJob>(jobId);
      if (job) this.jobs.set(jobId, job);
    }
    if (!job) {
      return this.createErrorResponse("Job not found", "Callback job does not exist", 404);
    }
    if (!job.gatewayWebhookToken || job.gatewayWebhookToken !== token) {
      return this.createErrorResponse("Unauthorized callback", "Callback token is invalid", 401);
    }
    if (job.status === "completed" || job.status === "failed") {
      return this.createSuccessResponse({ success: true, duplicate: true, status: job.status });
    }

    const callback = payload as Record<string, any>;
    if (job.gatewayRunId && callback.id !== job.gatewayRunId) {
      return this.createErrorResponse("Invalid callback", "Gateway run ID does not match", 409);
    }
    if (callback.error) {
      const errorDetail = this.formatGatewayError(callback.error);
      console.error("[SajuAnalysisWorker] AI Gateway webhook error", {
        jobId: job.id,
        gatewayRunId: job.gatewayRunId,
        model: job.model,
        error: errorDetail,
      });
      await this.failJob(
        job,
        errorDetail
          ? `AI Gateway에서 Gemini 요청 처리에 실패했습니다: ${errorDetail}`
          : "AI Gateway에서 Gemini 요청 처리에 실패했습니다."
      );
      return this.createSuccessResponse({ success: true, status: "failed" });
    }

    let text: string;
    try {
      text = extractGeminiText(callback.result);
    } catch {
      await this.failJob(job, "AI Gateway Gemini 응답 형식이 올바르지 않습니다.");
      return this.createSuccessResponse({ success: true, status: "failed" });
    }
    if (!text.trim()) {
      await this.failJob(job, "AI Gateway에서 빈 Gemini 응답을 반환했습니다.");
      return this.createSuccessResponse({ success: true, status: "failed" });
    }

    const usageMetadata =
      callback.usage ??
      callback.result?.usageMetadata ??
      callback.result?.usage ??
      null;
    await this.finalizeAndPersist(job.id, text, usageMetadata);
    const completedJob = this.jobs.get(job.id);
    return this.createSuccessResponse({
      success: true,
      status: completedJob?.status ?? "processing",
    });
  }


  /**
   * Queue 없이 동작할 때: 초기 DB 저장 후 내부 처리까지 백그라운드로 수행
   */
  private async initializeAndProcessJob(job: any, gatewayInput?: any): Promise<void> {
    try {
      // 1) 초기 레코드 생성
      const analysisStartedAt = new Date();
      const title = generateTitle(job);

      const initialSaveResult = await saveSajuAnalysisInitial(
        job,
        title,
        analysisStartedAt,
        this.env
      );

      if (!initialSaveResult.success) {
        await this.failJob(
          job,
          `분석 작업 초기화에 실패했습니다: ${initialSaveResult.error}`
        );
        return;
      }

      // 2) analysisId 부여 후 내부 처리 실행
      job.analysisId = initialSaveResult.analysisId;
      job.status = "processing";
      this.jobs.set(job.id, job);
      await this.state.storage.put(job.id, job);
      // 타임아웃 스케줄링
      this.scheduleJobTimeout(job);

      (job as any).route = (job as any).route || "/jobs/create";
      await this.processStreamingJob(job.id, false, gatewayInput);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Unknown error";
      await this.failJob(job, msg);
    }
  }

  /**
   * 작업 실패 공통 처리: 상태 업데이트, DB 업데이트, 포인트 환불, 타이머 정리
   */
  private async failJob(job: AnalysisJob, message: string): Promise<void> {
    try {
      // 이미 실패 처리된 작업이면 중복 처리 방지
      if (job.status === "failed" || this.failedJobIds.has(job.id)) {
        return;
      }
      // 실패 처리 시작을 기록하여 동시성 중복 진입 방지
      this.failedJobIds.add(job.id);

      // 최종 실패 처리 및 환불
      job.status = "failed";
      job.error = message;
      this.setJobOptionsStatus(job, "failed");
      this.jobs.set(job.id, job);
      await this.state.storage.put(job.id, job);

      // DB 실패 내용 업데이트
      if (job.analysisId) {
        try {
          await updateSajuAnalysis(
            job.analysisId,
            `분석이 예상보다 오래 걸려 중단되었거나 오류가 발생했습니다.\n사유: ${message}`,
            new Date(),
            this.env,
            undefined,
            undefined,
            job.optionsJson
          );
        } catch (e) {
          console.error("[SajuAnalysisWorker] 실패 업데이트 오류:", e);
        }
      }

      // 포인트 환불
      try {
        const refundResult = await refundPoints(
          this.env.DB,
          job.userId,
          job.pointsCost,
          `사주 분석 실패로 인한 포인트 환불 (${job.type})`,
          job.reference,
          job.analysisId
        );
        if (!refundResult.success) {
          console.error("[SajuAnalysisWorker] 포인트 환불 실패:", refundResult.message);
        }
      } catch (refundError) {
        console.error("[SajuAnalysisWorker] 환불 처리 오류:", refundError);
      }
      // 실패 히스토리 로깅(중복 방지)
      await this.logHistoryOnce(job, message);
    } finally {
      this.clearJobTimeout(job.id);
    }
  }

  private setJobOptionsStatus(job: AnalysisJob, status: "completed" | "failed"): void {
    if (!job.optionsJson) return;
    try {
      const options = JSON.parse(job.optionsJson);
      if (typeof options !== "object" || options === null || Array.isArray(options)) {
        throw new Error("optionsJson must be a JSON object");
      }
      job.optionsJson = JSON.stringify({ ...options, jobStatus: status });
    } catch (error) {
      console.error("[SajuAnalysisWorker] Job status metadata update failed", {
        jobId: job.id,
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  /**
   * 작업 타임아웃 스케줄링 (기본 10분)
   */
  private scheduleJobTimeout(job: AnalysisJob, timeoutMs: number = JOB_TIMEOUT_MS): void {
    // 기존 타이머 정리
    this.clearJobTimeout(job.id);

    const timeoutId = setTimeout(async () => {
      try {
        // 완료 여부 재확인
        const latest = this.jobs.get(job.id);
        if (!latest || latest.status === "completed" || latest.status === "failed") {
          return;
        }
        await this.failJob(latest, "작업 시간이 10분을 초과했습니다.");
      } catch (e) {
        console.error("[SajuAnalysisWorker] 타임아웃 처리 오류:", e);
      }
    }, timeoutMs);

    this.jobTimeouts.set(job.id, timeoutId);
  }

  private clearJobTimeout(jobId: string): void {
    const id = this.jobTimeouts.get(jobId);
    if (id) {
      clearTimeout(id);
      this.jobTimeouts.delete(jobId);
    }
  }

  /**
   * DO 알람은 AI 요청을 다시 실행하지 않고, 남아 있는 작업의 시간 초과만 처리한다.
   */
  async alarm(): Promise<void> {
    if (this.isProcessingFromAlarm) return;
    this.isProcessingFromAlarm = true;
    try {
      const list = await this.state.storage.list<AnalysisJob>({});
      const now = Date.now();
      for (const [, job] of list) {
        if (!job) continue;
        // 이미 완료/실패된 작업은 스킵
        if (job.status === "completed" || job.status === "failed") continue;

        // 10분 초과 시 실패 처리
        const createdAtMs = Date.parse(job.createdAt);
        if (!Number.isFinite(createdAtMs)) {
          await this.failJob(job, "작업 생성 시각을 확인할 수 없습니다.");
          continue;
        }
        if (now - createdAtMs >= JOB_TIMEOUT_MS) {
          await this.failJob(job, "작업 시간이 10분을 초과했습니다.");
        }
      }
    } finally {
      this.isProcessingFromAlarm = false;
      const list = await this.state.storage.list<AnalysisJob>({});
      const activeJob = [...list.values()].find(
        (job) => job && job.status !== "completed" && job.status !== "failed"
      );
      if (activeJob) await this.scheduleJobDeadlineAlarm(activeJob);
    }
  }

  private async scheduleJobDeadlineAlarm(job: AnalysisJob): Promise<void> {
    const createdAtMs = Date.parse(job.createdAt);
    const deadline = Number.isFinite(createdAtMs)
      ? createdAtMs + JOB_TIMEOUT_MS
      : Date.now() + JOB_TIMEOUT_MS;
    await this.state.storage.setAlarm(Math.max(Date.now() + 1000, deadline));
  }
}
