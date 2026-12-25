import { Context } from "hono";
import {
  buildPaginationMeta,
  parsePagination
} from "../../../common/paginationUtils";
import { createPrismaClient, isAdmin } from "../../../common/prismaUtils";
import { ensureCelebrityTranslationsForAllNonKo } from "../../saju/ai/utils";

async function ensureCelebrityTranslationsBestEffort(
  env: any,
  celebrityId: string
): Promise<{ created: number; updated: number; warning?: string }> {
  try {
    return await ensureCelebrityTranslationsForAllNonKo(env, celebrityId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "알 수 없는 번역 오류";
    console.error(`[Celebrity] 번역 보장 실패 (${celebrityId}):`, message);
    return { created: 0, updated: 0, warning: message };
  }
}

// [Admin] 유명인물 대량 생성
export async function createCelebritiesBatch(c: Context): Promise<Response> {
  try {
    if (!(await isAdmin(c))) {
      return c.json({ error: "관리자 권한이 필요합니다." }, 403);
    }

    const body = (await c.req.json()) as any;
    const { celebrities } = body;

    // 배열 데이터 검증
    if (!Array.isArray(celebrities) || celebrities.length === 0) {
      return c.json({ error: "유명인물 배열 데이터가 필요합니다." }, 400);
    }

    // 각 유명인물 데이터 검증
    const validationErrors: string[] = [];
    const validCelebrities: any[] = [];
    const allTranslations: any[] = [];

    celebrities.forEach((celebrity, index) => {
      const {
        id,
        year,
        month,
        day,
        calendar,
        gender,
        translations,
      } = celebrity;

      if (
        !id ||
        !year ||
        !month ||
        !day ||
        !calendar ||
        !gender ||
        !translations?.length
      ) {
        validationErrors.push(
          `${index + 1}번째 유명인물: 필수 데이터가 누락되었습니다.`
        );
        return;
      }

      validCelebrities.push({
        id,
        year: String(year).padStart(4, "0"),
        month: String(month).padStart(2, "0"),
        day: String(day).padStart(2, "0"),
        hour: celebrity.hour ? String(celebrity.hour).padStart(2, "0") : null,
        minute: celebrity.minute ? String(celebrity.minute).padStart(2, "0") : null,
        calendar,
        gender,
        country: celebrity.country ?? null,
        city: celebrity.city ?? null,
        calculationMethod: celebrity.calculationMethod ?? null,
        imageUrl: celebrity.imageUrl,
      });

      // 번역 데이터 추가
      translations.forEach((t: any) => {
        allTranslations.push({
          celebrityId: id,
          languageCode: t.languageCode,
          name: t.name,
          occupation: t.occupation,
          description: t.description,
          aiResponse: t.aiResponse || null,
        });
      });
    });

    if (validationErrors.length > 0) {
      return c.json(
        {
          error: "데이터 검증 실패",
          details: validationErrors,
        },
        400
      );
    }

    const prisma = createPrismaClient(c.env.DB);

    try {
      for (const celebrity of validCelebrities) {
        const profile = await prisma.sajuProfile.create({
          data: {
            userId: null,
            slug: celebrity.id,
            isCelebrity: true,
            name: allTranslations.find((translation) =>
              translation.celebrityId === celebrity.id &&
              translation.languageCode === "ko"
            )?.name || celebrity.id,
            year: celebrity.year,
            month: celebrity.month,
            day: celebrity.day,
            hour: celebrity.hour,
            minute: celebrity.minute,
            calendar: celebrity.calendar,
            gender: celebrity.gender,
            country: celebrity.country,
            city: celebrity.city,
            calculationMethod: celebrity.calculationMethod,
            imageUrl: celebrity.imageUrl,
          },
        });
        await prisma.sajuProfileTranslation.createMany({
          data: allTranslations
            .filter((translation) => translation.celebrityId === celebrity.id)
            .map((translation) => ({
              profileId: profile.id,
              languageCode: translation.languageCode,
              name: translation.name,
              occupation: translation.occupation,
              description: translation.description,
              aiResponse: translation.aiResponse,
            })),
        });
      }

      await prisma.$disconnect();

      // 생성된 각 인물에 대해 비한국어 번역 보장
      let createdTranslations = 0;
      let updatedTranslations = 0;
      for (const celeb of validCelebrities) {
        const res = await ensureCelebrityTranslationsBestEffort(c.env, celeb.id);
        createdTranslations += res.created;
        updatedTranslations += res.updated;
      }

      return c.json(
        {
          success: true,
          message: `${validCelebrities.length}명의 유명인물이 생성되었습니다.`,
          createdCount: validCelebrities.length,
          translationSummary: {
            created: createdTranslations,
            updated: updatedTranslations,
          },
        },
        201
      );
    } catch (error) {
      await prisma.$disconnect();
      throw error;
    }
  } catch (error) {
    return c.json(
      {
        error: "유명인물 대량 생성 실패",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      500
    );
  }
}

// [Admin] 유명인물 생성
export async function createCelebrity(c: Context): Promise<Response> {
  try {
    if (!(await isAdmin(c))) {
      return c.json({ error: "관리자 권한이 필요합니다." }, 403);
    }

    const body = (await c.req.json()) as any;

    // 필수 데이터 검증
    const {
      id,
      year,
      month,
      day,
      calendar,
      gender,
      translations,
    } = body;
    if (
      !id ||
      !year ||
      !month ||
      !day ||
      !calendar ||
      !gender ||
      !translations?.length
    ) {
      return c.json({ error: "필수 데이터가 누락되었습니다." }, 400);
    }

    const prisma = createPrismaClient(c.env.DB);

    const profile = await prisma.sajuProfile.create({
      data: {
        userId: null,
        slug: id,
        isCelebrity: true,
        name: translations.find((translation: any) => translation.languageCode === "ko")?.name || id,
        year: String(year).padStart(4, "0"),
        month: String(month).padStart(2, "0"),
        day: String(day).padStart(2, "0"),
        hour: body.hour ? String(body.hour).padStart(2, "0") : null,
        minute: body.minute ? String(body.minute).padStart(2, "0") : null,
        calendar,
        gender,
        country: body.country ?? null,
        city: body.city ?? null,
        calculationMethod: body.calculationMethod ?? null,
        imageUrl: body.imageUrl ?? null,
      },
    });
    await prisma.sajuProfileTranslation.createMany({
      data: translations.map((translation: any) => ({
        profileId: profile.id,
        languageCode: translation.languageCode,
        name: translation.name,
        occupation: translation.occupation,
        description: translation.description,
        aiResponse: translation.aiResponse || null,
      })),
    });

    await prisma.$disconnect();

    // 비한국어 번역 보장 처리
    const translationResult = await ensureCelebrityTranslationsBestEffort(
      c.env,
      id
    );

    return c.json(
      {
        success: true,
        message: "유명인물이 생성되었습니다.",
        translationSummary: translationResult,
      },
      201
    );
  } catch (error) {
    return c.json(
      {
        error: "유명인물 생성 실패",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      500
    );
  }
}

// [Admin] 유명인물 수정
export async function updateCelebrity(c: Context): Promise<Response> {
  try {
    if (!(await isAdmin(c))) {
      return c.json({ error: "관리자 권한이 필요합니다." }, 403);
    }

    const celebrityId = c.req.param("id");
    if (!celebrityId) {
      return c.json({ error: "유명인물 ID가 필요합니다." }, 400);
    }

    const body = (await c.req.json()) as any;
    const { translations, ...rawCelebrityData } = body;

    const prisma = createPrismaClient(c.env.DB);

    const transactionQueries: any[] = [];

    const profile = await prisma.sajuProfile.findFirst({
      where: { slug: celebrityId, isCelebrity: true },
      select: { id: true },
    });
    if (!profile) {
      await prisma.$disconnect();
      return c.json({ error: "유명인물을 찾을 수 없습니다." }, 404);
    }

    // 1) 사주 프로필 기본 정보 업데이트
    const allowedFields = [
      "year",
      "month",
      "day",
      "hour",
      "minute",
      "calendar",
      "gender",
      "country",
      "city",
      "calculationMethod",
      "imageUrl",
    ];

    const updateData: any = {};
    for (const key of allowedFields) {
      if (rawCelebrityData[key] !== undefined) {
        if (key === "year") updateData.year = rawCelebrityData[key] == null ? null : String(rawCelebrityData[key]).padStart(4, "0");
        else if (key === "month") updateData.month = rawCelebrityData[key] == null ? null : String(rawCelebrityData[key]).padStart(2, "0");
        else if (key === "day") updateData.day = rawCelebrityData[key] == null ? null : String(rawCelebrityData[key]).padStart(2, "0");
        else if (key === "hour") updateData.hour = rawCelebrityData[key] == null ? null : String(rawCelebrityData[key]).padStart(2, "0");
        else if (key === "minute") updateData.minute = rawCelebrityData[key] == null ? null : String(rawCelebrityData[key]).padStart(2, "0");
        else updateData[key] = rawCelebrityData[key];
      }
    }

    if (Object.keys(updateData).length > 0) {
      transactionQueries.push(
        prisma.sajuProfile.update({
          where: { id: profile.id },
          data: updateData,
        })
      );
    }

    // 2) Translations 업데이트: 삭제하지 않고 언어별 upsert로 갱신
    if (Array.isArray(translations) && translations.length > 0) {
      for (const t of translations) {
        if (!t?.languageCode) continue;
        transactionQueries.push(
          prisma.sajuProfileTranslation.upsert({
            where: {
              profileId_languageCode: {
                profileId: profile.id,
                languageCode: t.languageCode,
              },
            },
            update: {
              name: t.name,
              occupation: t.occupation,
              description: t.description,
              // aiResponse 필드는 undefined일 때는 업데이트하지 않음(기존 값 보존)
              ...(t.aiResponse === undefined
                ? {}
                : { aiResponse: t.aiResponse }),
            },
            create: {
              profileId: profile.id,
              languageCode: t.languageCode,
              name: t.name,
              occupation: t.occupation,
              description: t.description,
              aiResponse: t.aiResponse ?? null,
            },
          })
        );
      }
    }

    if (transactionQueries.length > 0) {
      await prisma.$transaction(transactionQueries);
    }

    
    // 비한국어 번역 보장 처리
    const translationResult = await ensureCelebrityTranslationsBestEffort(
      c.env,
      celebrityId
    );

    await prisma.$disconnect();

    return c.json({
      success: true,
      message: "유명인물 정보가 수정되었습니다.",
      translationSummary: translationResult,
    });
  } catch (error) {
    return c.json(
      {
        error: "유명인물 수정 실패",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      500
    );
  }
}

// [Admin] 유명인물 삭제
export async function deleteCelebrity(c: Context): Promise<Response> {
  try {
    if (!(await isAdmin(c))) {
      return c.json({ error: "관리자 권한이 필요합니다." }, 403);
    }

    const celebrityId = c.req.param("id");
    if (!celebrityId) {
      return c.json({ error: "유명인물 ID가 필요합니다." }, 400);
    }

    const prisma = createPrismaClient(c.env.DB);

    const profile = await prisma.sajuProfile.findFirst({
      where: { slug: celebrityId, isCelebrity: true },
      select: { id: true },
    });
    if (!profile) {
      await prisma.$disconnect();
      return c.json({ error: "유명인물을 찾을 수 없습니다." }, 404);
    }
    await prisma.sajuProfile.delete({
      where: { id: profile.id },
    });

    await prisma.$disconnect();

    return c.json({
      success: true,
      message: "유명인물이 삭제되었습니다.",
    });
  } catch (error) {
    return c.json(
      {
        error: "유명인물 삭제 실패",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      500
    );
  }
}

/**
 * 유명인물 목록 조회
 */
export async function getCelebrities(c: Context): Promise<Response> {
  try {
    const prisma = createPrismaClient(c.env.DB);
    const { searchParams } = new URL(c.req.url);

    const { page, take, skip } = parsePagination(c, {
      defaultLimit: 10,
      maxLimit: 100,
    });
    const sort = searchParams.get("sort") || "createdAt";
    const order = searchParams.get("order")?.toLowerCase() || "desc";
    const id = searchParams.get("id") || "";
    const search = searchParams.get("search") || "";
    const language = (searchParams.get("language") || "").toLowerCase();
    const allowedLanguages = new Set(["ko", "en", "ja", "zh", "vi"]);

    let where: any = { isCelebrity: true };

    if (id) {
      where = { isCelebrity: true, slug: { equals: id } };
      await prisma.sajuProfile.updateMany({
        where: { isCelebrity: true, slug: id },
        data: { viewCount: { increment: 1 } },
      });
    } else if (search) {
      where = {
        isCelebrity: true,
        OR: [
          { slug: { equals: search } },
          {
            translations: {
              some: {
                OR: [
                  {
                    name: {
                      contains: search,
                    },
                  },
                  {
                    occupation: {
                      contains: search,
                    },
                  },
                  {
                    description: {
                      contains: search,
                    },
                  },
                ],
              },
            },
          },
        ],
      };
    }

    const sortField = ["createdAt", "updatedAt", "viewCount"].includes(sort) ? sort : "createdAt";
    const queryOptions = {
      where,
      include: {
        translations: allowedLanguages.has(language)
          ? {
              where: { languageCode: { in: [language, "ko"] } },
              select: {
                id: true,
                profileId: true,
                languageCode: true,
                name: true,
                occupation: true,
                description: true,
                aiResponse: true,
              },
            }
          : {
              select: {
                id: true,
                profileId: true,
                languageCode: true,
                name: true,
                occupation: true,
                description: true,
                aiResponse: true,
              },
            },
      },
      orderBy: {
        [sortField]: order,
      },
      skip,
      take,
    };

    const [profiles, totalCount] = await Promise.all([
      prisma.sajuProfile.findMany(queryOptions),
      prisma.sajuProfile.count({ where }),
    ]);
    
    // 요청한 언어 번역이 없을 경우 ko 번역으로 폴백
    const normalizedCelebrities = allowedLanguages.has(language)
      ? profiles.map((celeb: any) => {
          const translations = Array.isArray(celeb.translations)
            ? celeb.translations
            : [];
          const preferred = translations.find((t: any) => t.languageCode === language);
          const fallback = translations.find((t: any) => t.languageCode === "ko");
          return {
            ...celeb,
            id: celeb.slug,
            translations: preferred ? [preferred] : fallback ? [fallback] : [],
          };
        })
      : profiles.map((celeb: any) => ({ ...celeb, id: celeb.slug }));
    
    await prisma.$disconnect();

    return c.json({
      data: normalizedCelebrities,
      pagination: buildPaginationMeta(totalCount, page, take),
    });
  } catch (error) {
    console.error("Celebrities fetch error:", error);
    return c.json(
      {
        error: "유명인물 목록 조회 실패",
        details: error instanceof Error ? error.message : "알 수 없는 오류",
      },
      500
    );
  }
}
