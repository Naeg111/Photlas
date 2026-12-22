import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ApiError } from '../utils/apiClient'
import { PHOTO_BATCH } from '../utils/constants'
import { DEFAULT_RETRY_AFTER_SECONDS } from '../utils/fetchJson'
import { formatWaitTime } from '../utils/formatWaitTime'
import { classifyPostingError, type PostingErrorKind } from '../utils/photoPostingError'
import { fetchPostQuota, type PostQuota } from '../utils/photoPostingApi'
import { useLatest } from './useLatest'

export type QuotaResult =
  | { quota: PostQuota; errorKind: null }
  | { quota: null; errorKind: PostingErrorKind }

/** 投稿できる残りの枚数。解析やアップロード URL の発行の上限に達していても投稿できないので、いちばん小さい値 */
export function getRemainingPosts(quota: PostQuota): number {
  return Math.min(quota.postsRemaining, quota.analyzesRemaining, quota.uploadUrlsRemaining)
}

/**
 * Spec#162 3.10・3.12: 24時間の上限の残りを取り、上限に達したことを知らせる。
 */
export function usePostQuota() {
  const { t } = useTranslation()
  const tRef = useLatest(t)
  /** 残りの枚数。まだ取っていない・取れなかったときは null */
  const [remaining, setRemaining] = useState<number | null>(null)

  const loadQuota = useCallback(async (signal: AbortSignal): Promise<QuotaResult> => {
    try {
      const quota = await fetchPostQuota({ signal })
      setRemaining(getRemainingPosts(quota))
      return { quota, errorKind: null }
    } catch (error) {
      return { quota: null, errorKind: classifyPostingError(error) }
    }
  }, [])

  const notifyDailyLimit = useCallback(
    (limit: number, waitSeconds: number) => {
      const wait = formatWaitTime(waitSeconds, tRef.current)
      toast.error(tRef.current('photoBatch.message.dailyLimit', { limit, wait }))
    },
    [tRef]
  )

  /**
   * 解析・送信の API に、24時間の上限で断られたとき。
   * 断った API の待ち時間は、その上限の分しか入っていないので、残り枚数 API を呼び直して、いちばん長い待ち時間を使う。
   */
  const notifyDailyLimitError = useCallback(
    async (error: unknown, signal: AbortSignal) => {
      const { quota } = await loadQuota(signal)
      if (signal.aborted) return
      const errorWaitSeconds = error instanceof ApiError ? error.retryAfterSeconds : undefined
      notifyDailyLimit(
        quota?.postLimit ?? PHOTO_BATCH.DEFAULT_POST_LIMIT,
        quota?.retryAfterSeconds ?? errorWaitSeconds ?? DEFAULT_RETRY_AFTER_SECONDS
      )
    },
    [loadQuota, notifyDailyLimit]
  )

  return { remaining, loadQuota, notifyDailyLimit, notifyDailyLimitError }
}
