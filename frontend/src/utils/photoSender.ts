/**
 * Spec#162 3.6: 写真1枚の送信（アップロード URL の発行 → S3 へのアップロード → 投稿）
 *
 * どの段階まで済んだかを UploadProgress に覚えておき、送り直しは失敗した段階から行う。
 * アップロード URL の発行の回数（24時間で150回）と、審査の料金をむだに使わないため。
 */

import { ApiError, uploadFileToS3, type S3UploadCropMetadata } from './apiClient'
import { PHOTO_UPLOAD } from './constants'
import { toCreatePhotoRequest, type PhotoCrop, type PhotoDraft } from './photoDraft'
import { openPhotoFile, type PhotoFile } from './photoFile'
import { classifyPostingError } from './photoPostingError'
import { createPhoto, getPhotoUploadUrl, type CreatePhotoRequest } from './photoPostingApi'
import { resizeImageFile } from './resizeImageFile'
import { stripExif } from './stripExif'

/** アップロード URL の期限（バックエンドの S3Service.PRESIGNED_URL_EXPIRATION_MINUTES と同じ） */
const UPLOAD_URL_LIFETIME_MS = 10 * 60 * 1000
/** 投稿されていないファイルは、置いてから24〜48時間後に消える（Spec#100）。その前に余裕を持って送り直す */
const UPLOADED_FILE_LIFETIME_MS = 20 * 60 * 60 * 1000
/** S3 が 409（同じキーへの書き込みの途中）を返したときに、待つ時間と、送り直す回数 */
const CONFLICT_RETRY_DELAY_MS = 1000
const CONFLICT_MAX_RETRIES = 3

/** 写真1枚の、済んだ段階の記録 */
export interface UploadProgress {
  uploadUrl: string
  objectKey: string
  issuedAt: number
  /** URL を発行したときのトリミングの範囲（URL の署名に入っている） */
  crop: PhotoCrop
  /** S3 への最後のアップロードを始めた時刻。始めていなければ null */
  uploadStartedAt: number | null
  isUploaded: boolean
  /** 投稿されたかもしれない（応答が届かなかった）ときの、投稿 API に送った内容。なければ null */
  postedRequest: CreatePhotoRequest | null
}

export interface SendPhotoOptions {
  /** 前に送ったときの記録。初めて送るなら null */
  progress: UploadProgress | null
  onProgress: (progress: UploadProgress | null) => void
  signal: AbortSignal
}

export interface SendPhotoResult {
  photoId: number
  /** 前に送ったときにすでに投稿されていて、そのあとに直した内容が反映されていない */
  hasIgnoredEdits: boolean
}

/** S3 のファイルや URL が使えなくなった失敗（S3 が 403 で断った・S3 にファイルがない）。発行からやり直せば送れる */
class UploadLostError extends ApiError {
  constructor(cause: ApiError) {
    super(cause.message, cause.status, cause.retryAfterSeconds, cause.responseData)
  }
}

export async function sendPhoto(draft: PhotoDraft, options: SendPhotoOptions): Promise<SendPhotoResult> {
  const progress = canResume(options.progress, draft.crop) ? options.progress : null
  if (!progress) return sendFromStart(draft, options)

  try {
    return await resume(draft, progress, options)
  } catch (error) {
    if (!(error instanceof UploadLostError)) throw error
    return sendFromStart(draft, options)
  }
}

async function sendFromStart(draft: PhotoDraft, options: SendPhotoOptions): Promise<SendPhotoResult> {
  options.onProgress(null)
  try {
    const image = await prepareImage(draft.file, options.signal)
    const progress = await issueUploadUrl(draft, image, options)
    return await uploadAndPost(draft, progress, image, options)
  } catch (error) {
    // 同じ URL・同じファイルでは成功しないので、次の送り直しは発行からやり直す
    if (error instanceof UploadLostError) options.onProgress(null)
    throw error
  }
}

async function resume(
  draft: PhotoDraft,
  progress: UploadProgress,
  options: SendPhotoOptions
): Promise<SendPhotoResult> {
  if (progress.isUploaded) return post(draft, progress, options)
  const image = await prepareImage(draft.file, options.signal)
  return uploadAndPost(draft, progress, image, options)
}

async function uploadAndPost(
  draft: PhotoDraft,
  progress: UploadProgress,
  image: Blob,
  options: SendPhotoOptions
): Promise<SendPhotoResult> {
  const uploaded = await upload(progress, image, options)
  return post(draft, uploaded, options)
}

/** 前に発行した URL や、アップロードしたファイルを、まだ使えるか */
function canResume(progress: UploadProgress | null, crop: PhotoCrop): boolean {
  if (!progress || !isSameCrop(progress.crop, crop)) return false
  if (!progress.isUploaded) return Date.now() - progress.issuedAt < UPLOAD_URL_LIFETIME_MS
  return Date.now() - (progress.uploadStartedAt ?? progress.issuedAt) <= UPLOADED_FILE_LIFETIME_MS
}

function isSameCrop(a: PhotoCrop, b: PhotoCrop): boolean {
  return a.centerX === b.centerX && a.centerY === b.centerY && a.zoom === b.zoom
}

/** EXIF（撮影位置・機材の番号など）を消し、HEIC は JPEG に変える */
async function prepareImage(photo: PhotoFile, signal: AbortSignal): Promise<Blob> {
  throwIfAborted(signal)
  const file = await openPhotoFile(photo)
  const source =
    file.size > PHOTO_UPLOAD.AUTO_RESIZE_THRESHOLD
      ? await resizeImageFile(file, PHOTO_UPLOAD.AUTO_RESIZE_MAX_DIMENSION)
      : file
  const image = await stripExif(source)
  throwIfAborted(signal)
  return image
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('送信を止めました', 'AbortError')
}

function toCropMetadata(crop: PhotoCrop): S3UploadCropMetadata {
  return { cropCenterX: crop.centerX, cropCenterY: crop.centerY, cropZoom: crop.zoom }
}

async function issueUploadUrl(
  draft: PhotoDraft,
  image: Blob,
  { signal, onProgress }: SendPhotoOptions
): Promise<UploadProgress> {
  const issued = await getPhotoUploadUrl(
    {
      extension: image.type === 'image/png' ? 'png' : 'jpg',
      contentType: image.type,
      ...toCropMetadata(draft.crop),
    },
    { signal }
  )
  const progress: UploadProgress = {
    ...issued,
    issuedAt: Date.now(),
    crop: draft.crop,
    uploadStartedAt: null,
    isUploaded: false,
    postedRequest: null,
  }
  onProgress(progress)
  return progress
}

async function upload(
  progress: UploadProgress,
  image: Blob,
  { signal, onProgress }: SendPhotoOptions
): Promise<UploadProgress> {
  const isRetry = progress.uploadStartedAt !== null
  const started = { ...progress, uploadStartedAt: Date.now() }
  onProgress(started)
  try {
    await putToS3(started, image, signal)
  } catch (error) {
    // 送り直しの通信エラーは、実は届いていて S3 が 412 で断ったのが、そう見えているだけのことがある。
    // アップロード済みとは決めず（記録は変えず）、投稿を試して確かめる
    if (isRetry && isNetworkError(error)) return started
    throw error
  }
  const uploaded = { ...started, isUploaded: true }
  onProgress(uploaded)
  return uploaded
}

function isNetworkError(error: unknown): boolean {
  return !(error instanceof ApiError) && classifyPostingError(error) !== 'aborted'
}

async function putToS3(progress: UploadProgress, image: Blob, signal: AbortSignal): Promise<void> {
  for (let retries = 0; ; retries += 1) {
    try {
      await uploadFileToS3(progress.uploadUrl, image, toCropMetadata(progress.crop), signal)
      return
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined
      // 412: 前のアップロードが実際には届いていて、すでにファイルがある
      if (status === 412) return
      // 署名が合わない・期限切れなど
      if (error instanceof ApiError && status === 403) throw new UploadLostError(error)
      if (status !== 409 || retries >= CONFLICT_MAX_RETRIES) throw error
      await new Promise((resolve) => setTimeout(resolve, CONFLICT_RETRY_DELAY_MS))
      throwIfAborted(signal)
    }
  }
}

async function post(
  draft: PhotoDraft,
  progress: UploadProgress,
  { signal, onProgress }: SendPhotoOptions
): Promise<SendPhotoResult> {
  const request = toCreatePhotoRequest(draft, progress.objectKey)
  const postedRequest = progress.postedRequest ?? request
  onProgress({ ...progress, postedRequest })
  try {
    const response = await createPhoto(request, { signal })
    return { photoId: response.photo.photo_id, hasIgnoredEdits: false }
  } catch (error) {
    const photoId = getAlreadyPostedPhotoId(error)
    if (photoId !== undefined) {
      return { photoId, hasIgnoredEdits: JSON.stringify(request) !== JSON.stringify(postedRequest) }
    }
    // サーバーが断ったなら、この内容では投稿されていない
    if (isRejectedByServer(error)) onProgress({ ...progress, postedRequest: null })
    if (error instanceof ApiError && error.code === 'UPLOAD_NOT_FOUND') throw new UploadLostError(error)
    throw error
  }
}

/**
 * 直した内容が反映されたか（hasIgnoredEdits）の判定にだけ使う。
 * 実は投稿できていたのに「断られた」と見誤っても、同じキーの送り直しは 409 になるので、二重には投稿されない
 */
function isRejectedByServer(error: unknown): boolean {
  return error instanceof ApiError && error.status < 500
}

/** 投稿が済んでいたのに、応答が届かず失敗に見えていた写真の ID */
function getAlreadyPostedPhotoId(error: unknown): number | undefined {
  if (!(error instanceof ApiError) || error.code !== 'PHOTO_ALREADY_POSTED') return undefined
  const photoId = (error.responseData as { photoId?: unknown }).photoId
  return typeof photoId === 'number' ? photoId : undefined
}
