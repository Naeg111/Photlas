/**
 * API Client ユーティリティ
 * Spec#16: フィルター機能 - APIクライアント
 * Spec#30: 認証ヘッダー取得関数を追加
 */

import { API_V1_URL } from '../config/api';
import { getErrorCode } from './apiErrorMessage';

const API_BASE_URL = API_V1_URL;

/**
 * API通信エラー
 * HTTPステータスコードを保持し、呼び出し元での分岐処理を可能にする
 *
 * Spec#96: retryAfterSeconds / responseData / isRateLimited を追加。
 * 既存の 2 引数呼び出し (message, status) はそのまま動作する（後方互換）。
 */
export class ApiError extends Error {
  readonly status: number
  readonly retryAfterSeconds?: number
  readonly responseData?: unknown

  constructor(
    message: string,
    status: number,
    retryAfterSeconds?: number,
    responseData?: unknown
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
    this.responseData = responseData
  }

  get isUnauthorized(): boolean {
    return this.status === 401
  }

  get isRateLimited(): boolean {
    return this.status === 429
  }

  /**
   * Spec#93: バックエンドが返すエラー本文の `code`（例: `INVALID_TOKEN`）。
   * 画面には `translateErrorCode(err.code, t, 'fallback')` で表示言語の文言を出す。
   * 本文の `message` は日本語固定のため画面に出さない。
   *
   * 使い分け: エラー全体の種類は `code` で見る。入力チェックエラー（`VALIDATION_ERROR`）で
   * どのフィールドが何で弾かれたかを出したいときは `getFieldErrorMessage` を使う。
   */
  get code(): string | undefined {
    return getErrorCode(this.responseData)
  }

  /**
   * Spec#98: バックエンドが返す `{ errors: [{ field, message, ... }] }` 形式の
   * field-level エラー本文から、指定フィールドのメッセージを取り出す。
   *
   * バリデーションエラー (400 Bad Request, MethodArgumentNotValidException 起源) の
   * フィールド別エラー取得用。username 用 i18n キー（例: `errors.USERNAME_RESERVED`）
   * を取り出すために使う。
   *
   * top-level の `message` は固定文言（"入力内容が無効です。"）のため、
   * フィールド別の i18n キーが欲しい場合は本メソッドを使うこと。
   */
  getFieldErrorMessage(fieldName: string): string | undefined {
    const errors = (this.responseData as
      | { errors?: Array<{ field?: string; message?: string }> }
      | undefined)?.errors
    return errors?.find(e => e.field === fieldName)?.message
  }
}

/**
 * 認証ヘッダーを取得する
 * Spec#9: AuthContextと同じトークンキー(auth_token)を使用
 * @returns 認証ヘッダー（トークンがない場合は空オブジェクト）
 */
export function getAuthHeaders(): HeadersInit {
  const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')
  if (token) {
    return { Authorization: `Bearer ${token}` }
  }
  return {}
}

/**
 * カテゴリーレスポンスの型定義
 */
export interface CategoryResponse {
  categoryId: number;
  name: string;
}

/**
 * スポットレスポンスの型定義
 */
export interface SpotResponse {
  spotId: number;
  latitude: number;
  longitude: number;
  title: string;
  pinColor: string;
  thumbnailUrl: string;
  photoCount: number;
}

/**
 * スポット検索パラメータの型定義
 */
export interface SpotSearchParams {
  north: number;
  south: number;
  east: number;
  west: number;
  subject_categories?: number[];
  months?: number[];
  times_of_day?: string[];
  weathers?: string[];
  device_type?: string;
  max_age_days?: number;
  aspect_ratio?: string;
  focal_length_range?: string;
  max_iso?: number;
}

/**
 * 全カテゴリーを取得
 * @returns カテゴリー一覧
 */
export async function fetchCategories(): Promise<CategoryResponse[]> {
  const response = await fetch(`${API_BASE_URL}/categories`);

  if (!response.ok) {
    throw new Error(`Failed to fetch categories: ${response.status} ${response.statusText}`);
  }

  return await response.json();
}

/**
 * スポットを検索（フィルター条件付き）
 * @param params 検索パラメータ
 * @returns スポット一覧
 */
export async function fetchSpots(params: SpotSearchParams): Promise<SpotResponse[]> {
  const searchParams = new URLSearchParams();

  // 必須パラメータ
  searchParams.append('north', params.north.toString());
  searchParams.append('south', params.south.toString());
  searchParams.append('east', params.east.toString());
  searchParams.append('west', params.west.toString());

  // オプショナルパラメータ
  if (params.subject_categories && params.subject_categories.length > 0) {
    params.subject_categories.forEach(id => searchParams.append('subject_categories', id.toString()));
  }

  if (params.months && params.months.length > 0) {
    params.months.forEach(month => searchParams.append('months', month.toString()));
  }

  if (params.times_of_day && params.times_of_day.length > 0) {
    params.times_of_day.forEach(time => searchParams.append('times_of_day', time));
  }

  if (params.weathers && params.weathers.length > 0) {
    params.weathers.forEach(weather => searchParams.append('weathers', weather));
  }

  const response = await fetch(`${API_BASE_URL}/spots?${searchParams.toString()}`);

  if (!response.ok) {
    throw new Error(`Failed to fetch spots: ${response.status} ${response.statusText}`);
  }

  return await response.json();
}

// ============================================================
// 写真投稿API（Spec#9: 写真アップロード処理）
// ============================================================

/**
 * Presigned URL取得リクエストの型定義
 */
export interface UploadUrlRequest {
  extension: string
  contentType: string
  // Spec#131: ユーザー指定範囲のクロップ情報（投稿写真のみ・avatar は省略）
  cropCenterX?: number
  cropCenterY?: number
  cropZoom?: number
}

/**
 * Presigned URLレスポンスの型定義
 */
export interface UploadUrlResponse {
  uploadUrl: string
  objectKey: string
}

/**
 * 写真メタデータ作成リクエストの型定義
 */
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
  /** Spec#146: 撮影場所が EXIF GPS 由来か（既定 false）。指摘の距離上限判定に使う */
  locationFromExif?: boolean
  /**
   * Spec#135: ユーザーが選択した詳細カテゴリー（キーワード）の tagId 群。
   * これを送らないと backend の savePhotoTags が早期 return し photo_tags に保存されない。
   */
  tagIds?: number[]
  /** Spec#135: 上記 tagIds のうち、元々 AI 提案だったものの subset（assigned_by の判定に使う）。 */
  aiOriginatedTagIds?: number[]
  /** Spec#119: AI 解析で発行された analyzeToken。backend が photo_ai_predictions に紐づける。 */
  analyzeToken?: string
}

/**
 * 写真投稿（POST /photos）のレスポンスの型定義
 *
 * バックエンドの PhotoResponse（@JsonProperty でスネークケース）に合わせる。
 * Spec#54: 以前は photoId などキャメルケースで書かれていたため、
 * photo.photoId が常に undefined になり、審査状態の確認が始まっていなかった。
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

/**
 * 写真アップロード用のPresigned URLを取得
 * @param request 拡張子とコンテンツタイプ
 * @returns Presigned URLとオブジェクトキー
 */
export async function getPhotoUploadUrl(request: UploadUrlRequest): Promise<UploadUrlResponse> {
  const response = await fetch(`${API_BASE_URL}/photos/upload-url`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(request),
  })

  if (!response.ok) {
    throw new ApiError(`Failed to get upload URL: ${response.status}`, response.status)
  }

  return response.json()
}

/**
 * Spec#100: S3 タグベース孤立ファイル対応
 *
 * presigned URL は status=pending タグを必須とする署名で発行されているため、
 * S3 への PUT リクエストには x-amz-tagging: status=pending ヘッダーが必須。
 * バックエンド (S3Service)・Lambda・ライフサイクルルールスクリプトと値を揃える。
 */
export const S3_TAG_HEADER_NAME = 'x-amz-tagging'
export const S3_TAG_HEADER_VALUE_PENDING = 'status=pending'

/**
 * Spec#124: 写真画像の Cache-Control を immutable 化
 *
 * presigned URL は CacheControl 付きで署名されるため、S3 への PUT 時には
 * 同一の Cache-Control ヘッダを送らないと SignedHeaders 不一致で 403 になる。
 * バックエンド (S3Service)・Lambda と値を揃える（変更時は 3 箇所同時に変える）。
 */
export const S3_CACHE_CONTROL_VALUE = 'public, max-age=31536000, immutable'

/**
 * Spec#162: 「同じキーにファイルがまだないときだけ書き込む」条件（If-None-Match ヘッダーの値）
 *
 * すでにファイルがあると、S3 が 412 で断る。署名に入っているので、送らないと 403 になる。
 * バックエンド (S3Service の S3_IF_NONE_MATCH_VALUE) と値を揃える。
 */
export const S3_IF_NONE_MATCH_VALUE = '*'

/**
 * S3 へアップロードするときに必ず送るヘッダー。どれも presigned URL の署名に入っている。
 * 写真（uploadFileToS3）・プロフィール画像（useProfileEdit・SignUpDialog）で共通。
 */
export const S3_UPLOAD_HEADERS: Readonly<Record<string, string>> = {
  [S3_TAG_HEADER_NAME]: S3_TAG_HEADER_VALUE_PENDING,
  'Cache-Control': S3_CACHE_CONTROL_VALUE,
  'If-None-Match': S3_IF_NONE_MATCH_VALUE,
}

/**
 * Spec#131: S3 オブジェクトメタデータ送信用の HTTP ヘッダ名（"x-amz-meta-" プレフィックス込み）
 *
 * バックエンド S3Service.java の S3_METADATA_KEY_CROP_CENTER_X 等
 * （プレフィックスを除いた値）と、Lambda lambda_function.py の
 * S3_METADATA_KEY_CROP_CENTER_X と値を揃える（変更時は 3 箇所同時に変える）。
 */
export const S3_META_HEADER_CROP_CENTER_X = 'x-amz-meta-crop-center-x'
export const S3_META_HEADER_CROP_CENTER_Y = 'x-amz-meta-crop-center-y'
export const S3_META_HEADER_CROP_ZOOM = 'x-amz-meta-crop-zoom'

/**
 * Spec#131: S3 PUT 時に送る crop メタデータ。
 * バックエンド（S3Service）と Lambda（lambda_function.py）と値を揃える。
 */
export interface S3UploadCropMetadata {
  cropCenterX: number
  cropCenterY: number
  cropZoom: number
}

/**
 * S3にファイルをアップロード
 * @param uploadUrl Presigned URL
 * @param file アップロードするファイル
 * @param crop  Spec#131: ユーザー指定のクロップ範囲（投稿写真のみ・avatar は省略可）
 */
export async function uploadFileToS3(
  uploadUrl: string,
  file: Blob,
  crop?: S3UploadCropMetadata,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': file.type,
    ...S3_UPLOAD_HEADERS,
  }
  if (crop) {
    // 数値文字列化はバックエンドと揃えて小数点 4 桁固定
    headers[S3_META_HEADER_CROP_CENTER_X] = crop.cropCenterX.toFixed(4)
    headers[S3_META_HEADER_CROP_CENTER_Y] = crop.cropCenterY.toFixed(4)
    headers[S3_META_HEADER_CROP_ZOOM]     = crop.cropZoom.toFixed(4)
  }
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    body: file,
    headers,
  })

  if (!response.ok) {
    throw new ApiError(`Failed to upload file to S3: ${response.status}`, response.status)
  }
}

/**
 * 写真メタデータを保存
 * @param request 写真メタデータ
 * @returns 作成された写真情報
 */
export async function createPhoto(request: CreatePhotoRequest): Promise<PhotoResponse> {
  const response = await fetch(`${API_BASE_URL}/photos`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(request),
  })

  if (!response.ok) {
    throw new ApiError(`Failed to create photo: ${response.status}`, response.status)
  }

  return response.json()
}
