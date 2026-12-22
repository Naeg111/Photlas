import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  MODERATION_STATUS_PENDING_REVIEW,
  MODERATION_STATUS_PUBLISHED,
  MODERATION_STATUS_QUARANTINED,
  MODERATION_STATUS_REMOVED,
} from '../utils/codeConstants'
import { fetchPhotoStatuses } from '../utils/photoPostingApi'
import { useLatest } from './useLatest'

const CHECK_INTERVAL_MS = 2000
const MAX_CHECK_COUNT = 15
/** 1回の呼び出しに渡せる写真の ID の数（サーバー側の上限と同じ） */
const MAX_IDS_PER_REQUEST = 20

/** 1回分の確認。写真の ID ごとに、最後に確かめられた審査の状態を持つ */
type StatusById = Map<number, number>

interface UseModerationNoticeOptions {
  /** 公開された写真が1枚以上あったとき（地図の更新に使う） */
  onPublished: () => void
}

/**
 * Spec#162 3.7: 投稿した写真の審査の状態を確かめ、結果のお知らせを1つだけ出す。
 *
 * 2秒ごとに最大15回確かめ、審査中の写真がなくなったらやめる。
 * 確かめ終わる前に次の写真を渡されたら、前の写真も含めて最初から確かめ直す。
 */
export function useModerationNotice({ onPublished }: UseModerationNoticeOptions) {
  const { t } = useTranslation()
  // 確認中に言語を切り替えても、切り替え後の言語でお知らせを出すため、今の t を読む
  const latest = useLatest({ t, onPublished })
  /** 進行中の確認。終わった・止めたら null */
  const currentRef = useRef<StatusById | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const stopCheck = useCallback(() => {
    clearTimeout(timerRef.current)
    currentRef.current = null
  }, [])

  const startCheck = useCallback(
    (photoIds: number[]) => {
      const targetIds = new Set([...(currentRef.current?.keys() ?? []), ...photoIds])
      stopCheck()
      if (targetIds.size === 0) return

      // 一度も確かめられなかった写真は「審査中」として数えるので、審査中から始める
      const statusById: StatusById = new Map([...targetIds].map((id) => [id, MODERATION_STATUS_PENDING_REVIEW]))
      currentRef.current = statusById

      const checkLater = (count: number) => {
        timerRef.current = setTimeout(async () => {
          await updateStatuses(statusById)
          // 応答を待っているあいだに、止められた・新しい確認に置き換わったときは、何もしない
          if (currentRef.current !== statusById) return
          if (count < MAX_CHECK_COUNT && countOf(statusById, MODERATION_STATUS_PENDING_REVIEW) > 0) {
            checkLater(count + 1)
            return
          }
          stopCheck()
          showNotice(statusById, latest.current.t)
          if (countOf(statusById, MODERATION_STATUS_PUBLISHED) > 0) latest.current.onPublished()
        }, CHECK_INTERVAL_MS)
      }
      checkLater(1)
    },
    [latest, stopCheck]
  )

  useEffect(() => stopCheck, [stopCheck])

  return { startCheck, stopCheck }
}

/** 今の審査の状態を取り、statusById に入れる。取れなかった分はそのままにして、次の回に任せる */
async function updateStatuses(statusById: StatusById): Promise<void> {
  const ids = [...statusById.keys()]
  const requests: Promise<void>[] = []
  for (let start = 0; start < ids.length; start += MAX_IDS_PER_REQUEST) {
    requests.push(
      fetchPhotoStatuses(ids.slice(start, start + MAX_IDS_PER_REQUEST))
        .then((statuses) => {
          for (const { photoId, moderationStatus } of statuses) statusById.set(photoId, moderationStatus)
        })
        .catch(() => {})
    )
  }
  await Promise.all(requests)
}

function countOf(statusById: StatusById, status: number): number {
  return [...statusById.values()].filter((value) => value === status).length
}

/** 結果ごとに1行ずつ、1つのお知らせにまとめて出す。印は、いちばん重い結果に合わせる */
function showNotice(statusById: StatusById, t: (key: string, options: { count: number }) => string): void {
  const published = countOf(statusById, MODERATION_STATUS_PUBLISHED)
  const quarantined = countOf(statusById, MODERATION_STATUS_QUARANTINED)
  const removed = countOf(statusById, MODERATION_STATUS_REMOVED)
  // 公開・非公開・削除済みのどれでもない写真は、結果が分からないので審査中とする
  const pending = statusById.size - published - quarantined - removed

  const lines = [
    published > 0 && t('photoBatch.moderation.published', { count: published }),
    pending > 0 && t('photoBatch.moderation.pending', { count: pending }),
    quarantined > 0 && t('photoBatch.moderation.quarantined', { count: quarantined }),
  ].filter((line) => line !== false)
  if (lines.length === 0) return

  const show = quarantined > 0 ? toast.error : pending > 0 ? toast.info : toast.success
  show(lines.join('\n'), { style: { whiteSpace: 'pre-line' } })
}
