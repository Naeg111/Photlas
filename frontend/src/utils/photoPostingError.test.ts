import { describe, it, expect } from 'vitest'
import { ApiError } from './apiClient'
import { classifyPostingError } from './photoPostingError'

/** Spec#162: 投稿画面の API が断った理由の見分け方 */
describe('classifyPostingError', () => {
  const error = (status: number, code?: string) =>
    new ApiError('failed', status, undefined, code ? { code } : undefined)

  it.each([
    ['ログインが切れた', error(401), 'unauthorized'],
    ['投稿の停止', error(403, 'ACCOUNT_SUSPENDED'), 'suspended'],
    ['投稿の24時間の上限', error(429, 'POST_QUOTA_EXCEEDED'), 'daily_limit'],
    ['解析の24時間の上限', error(429, 'ANALYZE_QUOTA_EXCEEDED'), 'daily_limit'],
    ['アップロード URL の24時間の上限', error(429, 'UPLOAD_URL_QUOTA_EXCEEDED'), 'daily_limit'],
    ['1分あたりの制限', error(429, 'RATE_LIMIT_EXCEEDED'), 'rate_limit'],
    ['コードのない429', error(429), 'rate_limit'],
    ['先に隔離の結果が届いていた', error(400, 'UPLOAD_QUARANTINED'), 'quarantined'],
    ['S3 の403（コードがない）', error(403), 'other'],
    ['混み合っている', error(503, 'TEMPORARILY_BUSY'), 'other'],
    ['通信エラー', new TypeError('Failed to fetch'), 'other'],
    ['中断', new DOMException('Aborted', 'AbortError'), 'aborted'],
  ])('%s', (_label, value, expected) => {
    expect(classifyPostingError(value)).toBe(expected)
  })
})
