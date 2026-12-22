/**
 * Spec#162: 複数枚の解析・送信を、決めた数まで同時に進める
 */

import { classifyPostingError, isStoppingError, type PostingErrorKind } from './photoPostingError'
import { runWithConcurrency } from './runWithConcurrency'

export interface PostingBatchOptions<T> {
  items: readonly T[]
  /** 同時に進める数 */
  limit: number
  /** 画面を閉じたときなどに、残りを始めないための合図 */
  signal: AbortSignal
  run: (item: T) => Promise<void>
  onError: (item: T, kind: PostingErrorKind, error: unknown) => void
}

/** 断られた理由ごとの、最初のエラー（同じ理由のメッセージを1回だけ出すため） */
export type PostingErrors = ReadonlyMap<PostingErrorKind, unknown>

/**
 * 1枚が失敗しても残りを続ける。ただし、ほかの写真も断られる理由（24時間の上限・停止中など）なら、
 * 新しく始めず、動いている分が終わるのを待って返る。
 */
export async function runPostingBatch<T>({
  items,
  limit,
  signal,
  run,
  onError,
}: PostingBatchOptions<T>): Promise<PostingErrors> {
  const errors = new Map<PostingErrorKind, unknown>()
  let isStopped = false

  const runItem = async (item: T) => {
    try {
      await run(item)
    } catch (error) {
      const kind = classifyPostingError(error)
      if (!errors.has(kind)) errors.set(kind, error)
      if (isStoppingError(kind)) isStopped = true
      onError(item, kind, error)
    }
  }

  await runWithConcurrency(items, limit, runItem, () => isStopped || signal.aborted)
  return errors
}
