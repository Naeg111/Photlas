import { afterEach, describe, it, expect, vi } from 'vitest'
import { trackPhotoBatchResult } from './photoBatchAnalytics'

/** Spec#162 3.16: 1回の投稿ごとの計測 */
describe('trackPhotoBatchResult', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const RESULT = { photoCount: 5, successCount: 3, analyzedCount: 4, isConfirmShown: true }

  it('枚数と、確認の段階を出したかを送る。投稿できなかった枚数は、全体から投稿できた枚数を引いた数', () => {
    const gtag = vi.fn()
    vi.stubGlobal('gtag', gtag)

    trackPhotoBatchResult(RESULT)

    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'photo_batch_result', {
      photo_count: 5,
      success_count: 3,
      failed_count: 2,
      analyzed_count: 4,
      confirm_shown: true,
    })
  })

  it('gtag がなくてもエラーにならない', () => {
    vi.stubGlobal('gtag', undefined)
    expect(() => trackPhotoBatchResult(RESULT)).not.toThrow()
  })
})
