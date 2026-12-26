/**
 * Spec#162: 投稿画面が使う API の呼び出し
 *
 * どれも fetchJson を使い、断られた理由（エラーコード）と待ち時間（Retry-After）を ApiError に入れて投げる。
 * S3 へのアップロードは、API ではなく署名付き URL へ直接送るので、apiClient の uploadFileToS3 を使う。
 */

import { API_V1_URL } from '../config/api'
import { fetchJson } from './fetchJson'

interface RequestOptions {
  signal?: AbortSignal
}

export interface UploadUrlRequest {
  extension: string
  contentType: string
  /** Spec#131: トリミングの範囲。S3 に送るヘッダーと同じ値にする（URL の署名に入るため） */
  cropCenterX?: number
  cropCenterY?: number
  cropZoom?: number
}

export interface UploadUrlResponse {
  uploadUrl: string
  objectKey: string
}

export interface CreatePhotoRequest {
  placeName?: string
  s3ObjectKey: string
  /** 撮影日時（カメラの時計の時刻。`YYYY-MM-DDTHH:mm:ss`。末尾に Z や +09:00 を付けると 400 になる） */
  takenAt: string
  /** Spec#161: takenAt の UTC オフセット（分）。送るときは takenAtOffsetSource も必須 */
  takenAtOffsetMinutes?: number
  /** Spec#161: オフセットの出どころ（codeConstants の SHOT_AT_OFFSET_SOURCE_*） */
  takenAtOffsetSource?: number
  latitude: number
  longitude: number
  categories: string[]
  weather?: number
  deviceType?: number
  cameraBody?: string
  cameraLens?: string
  focalLength35mm?: number
  fValue?: string
  shutterSpeed?: string
  iso?: number
  imageWidth?: number
  imageHeight?: number
  cropCenterX?: number
  cropCenterY?: number
  cropZoom?: number
  /** Spec#165: 撮影場所の出どころ（codeConstants の LOCATION_SOURCE_*）。指摘の距離の上限を決めるのに使う */
  locationSource?: number
  /** Spec#165: 推定した撮影場所の確かさ（codeConstants の LOCATION_CONFIDENCE_*）。推定した写真だけに付ける */
  locationConfidence?: number
  /** Spec#135: 詳細カテゴリーの ID。送らないと photo_tags に保存されない */
  tagIds?: number[]
  /** Spec#135: tagIds のうち、AI が提案したもの（assigned_by の判定に使う） */
  aiOriginatedTagIds?: number[]
  /** Spec#119: AI 解析で発行されたトークン。バックエンドが photo_ai_predictions に紐づける */
  analyzeToken?: string
}

/**
 * 写真投稿（POST /photos）のレスポンス。
 * バックエンドの PhotoResponse（@JsonProperty でスネークケース）に合わせる（Spec#54）。
 */
export interface PhotoResponse {
  photo: {
    photo_id: number
    place_name?: string
    image_url: string
    shot_at: string
    weather: number | null
    is_favorited: boolean
    favorite_count: number
    moderation_status?: number
    thumbnail_url?: string
  }
  spot: {
    spot_id: number
    latitude: number
    longitude: number
  }
  user: {
    user_id: number
    username: string
    profile_image_url?: string
  }
}

/** 24時間の上限と、残りの数 */
export interface PostQuota {
  postLimit: number
  postsUsed: number
  postsRemaining: number
  analyzeLimit: number
  analyzesUsed: number
  analyzesRemaining: number
  uploadUrlLimit: number
  uploadUrlsUsed: number
  uploadUrlsRemaining: number
  /** 残りが0のとき、また投稿できるようになるまでの秒数。0でなければ null */
  retryAfterSeconds: number | null
}

export interface PhotoStatus {
  photoId: number
  /** 審査の状態（codeConstants の MODERATION_STATUS_*） */
  moderationStatus: number
}

export function getPhotoUploadUrl(
  request: UploadUrlRequest,
  { signal }: RequestOptions = {}
): Promise<UploadUrlResponse> {
  return fetchJson(`${API_V1_URL}/photos/upload-url`, {
    method: 'POST',
    body: request,
    requireAuth: true,
    signal,
  })
}

export function createPhoto(
  request: CreatePhotoRequest,
  { signal }: RequestOptions = {}
): Promise<PhotoResponse> {
  return fetchJson(`${API_V1_URL}/photos`, {
    method: 'POST',
    body: request,
    requireAuth: true,
    signal,
  })
}

export function fetchPostQuota({ signal }: RequestOptions = {}): Promise<PostQuota> {
  return fetchJson(`${API_V1_URL}/users/me/post-quota`, { requireAuth: true, signal })
}

/** 自分の写真の審査の状態をまとめて取る。1回に渡せる ID は20個まで（超えると 400） */
export function fetchPhotoStatuses(photoIds: number[]): Promise<PhotoStatus[]> {
  return fetchJson(`${API_V1_URL}/photos/statuses?ids=${photoIds.join(',')}`, { requireAuth: true })
}
