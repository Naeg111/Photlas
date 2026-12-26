import type { MatchConfidence } from '../native/photoMatching'

/**
 * Spec#165（3.10）: 撮影場所の推定の結果を、確認を終えるたびに1件 GA4 へ送る。
 *
 * 記録し忘れて写真が外れるなど、つまずく所を知るため。送るのは枚数と、使ったかどうかだけ。
 * 位置・時刻・時差・カメラの名前は送らない。
 */
export interface PhotoMatchTally {
  /** 写真ごとの、最後の結果 */
  results: Map<string, MatchConfidence | 'unmatched'>
  isTimeQrUsed: boolean
  isQuestionShown: boolean
  isClockReselected: boolean
}

export const createPhotoMatchTally = (): PhotoMatchTally => ({
  results: new Map(),
  isTimeQrUsed: false,
  isQuestionShown: false,
  isClockReselected: false,
})

export function trackPhotoMatchResult(tally: PhotoMatchTally): void {
  // GPS の写真だけで、推定しなかったときは送らない
  if (typeof gtag !== 'function' || tally.results.size === 0) return
  const results = [...tally.results.values()]
  const count = (kind: MatchConfidence | 'unmatched') => results.filter((result) => result === kind).length
  gtag('event', 'photo_match_result', {
    matched_count: results.length - count('unmatched'),
    high_count: count('high'),
    medium_count: count('medium'),
    low_count: count('low'),
    unmatched_count: count('unmatched'),
    time_qr_used: tally.isTimeQrUsed,
    question_shown: tally.isQuestionShown,
    clock_reselected: tally.isClockReselected,
  })
}
