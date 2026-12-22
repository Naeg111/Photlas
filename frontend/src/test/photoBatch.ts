import { ApiError } from '../utils/apiClient'
import { DEVICE_TYPE_SLR } from '../utils/codeConstants'
import type { ExifData } from '../utils/extractExif'
import type { PhotoAnalyzeResponse } from '../utils/photoAnalyzeApi'
import { createPhotoDraft, type PhotoDraft } from '../utils/photoDraft'
import type { PostQuota } from '../utils/photoPostingApi'

/**
 * Spec#162: 投稿画面のテスト用の補助関数
 */

/** 場所と機材種別が入っていて、「投稿する」を押せる写真 */
export function readyDraft(id: string, overrides: Partial<PhotoDraft> = {}, exif: Partial<ExifData> = {}): PhotoDraft {
  const draft = createPhotoDraft({
    id,
    file: new File([id], `${id}.jpg`, { type: 'image/jpeg' }),
    exif: { takenAt: '2025-11-11T14:30:00', ...exif },
    thumbnail: { url: `blob:${id}`, width: 400, height: 300 },
  })
  return { ...draft, position: { lat: 35, lng: 139 }, deviceType: DEVICE_TYPE_SLR, ...overrides }
}

/** カテゴリー・天気・詳細カテゴリーも入っていて、解析の要らない写真 */
export function filledDraft(id: string, overrides: Partial<PhotoDraft> = {}): PhotoDraft {
  return readyDraft(id, {
    category: '夜景',
    weather: 401,
    keywords: [{ tagId: 1, source: 'user' }],
    ...overrides,
  })
}

export function postQuota(overrides: Partial<PostQuota> = {}): PostQuota {
  return {
    postLimit: 100,
    postsUsed: 0,
    postsRemaining: 100,
    analyzeLimit: 150,
    analyzesUsed: 0,
    analyzesRemaining: 150,
    uploadUrlLimit: 150,
    uploadUrlsUsed: 0,
    uploadUrlsRemaining: 150,
    retryAfterSeconds: null,
    ...overrides,
  }
}

/** AI がカテゴリー（夜景）と天気（晴れ）を推定した応答 */
export function analyzedPhoto(overrides: Partial<PhotoAnalyzeResponse> = {}): PhotoAnalyzeResponse {
  return {
    categories: [204],
    weather: 401,
    confidence: {},
    analyzeToken: 'token',
    parentFallbacks: [],
    exifRulesFired: [],
    suggestedTags: [],
    ...overrides,
  }
}

export function apiError(status: number, code?: string, retryAfterSeconds?: number): ApiError {
  return new ApiError('failed', status, retryAfterSeconds, code ? { code } : undefined)
}
