/**
 * Spec#162: 投稿画面の API が断った理由の見分け方
 */

import { ApiError } from './apiClient'

/**
 * - aborted: 画面を閉じるなどで、こちらから止めた
 * - unauthorized: ログインが切れた
 * - suspended: アカウントが停止中
 * - daily_limit: 24時間の上限（投稿・解析・アップロード URL の発行のどれか）
 * - rate_limit: 1分あたりの制限
 * - quarantined: 写真より先に、審査で「隔離」の結果が届いていた
 * - other: 通信の失敗やサーバーのエラーなど
 */
export type PostingErrorKind =
  | 'aborted'
  | 'unauthorized'
  | 'suspended'
  | 'daily_limit'
  | 'rate_limit'
  | 'quarantined'
  | 'other'

const KIND_BY_CODE: Readonly<Record<string, PostingErrorKind>> = {
  ACCOUNT_SUSPENDED: 'suspended',
  POST_QUOTA_EXCEEDED: 'daily_limit',
  ANALYZE_QUOTA_EXCEEDED: 'daily_limit',
  UPLOAD_URL_QUOTA_EXCEEDED: 'daily_limit',
  UPLOAD_QUARANTINED: 'quarantined',
}

/** ほかの写真も同じ理由で断られるため、残りの写真の解析・送信を始めない理由か */
export function isStoppingError(kind: PostingErrorKind): boolean {
  return kind !== 'quarantined' && kind !== 'other'
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function classifyPostingError(error: unknown): PostingErrorKind {
  if (isAbortError(error)) return 'aborted'
  if (!(error instanceof ApiError)) return 'other'
  if (error.isUnauthorized) return 'unauthorized'
  if (error.code && error.code in KIND_BY_CODE) return KIND_BY_CODE[error.code]
  return error.isRateLimited ? 'rate_limit' : 'other'
}
