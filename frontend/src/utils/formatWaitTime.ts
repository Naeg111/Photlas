/**
 * Spec#162: 24時間の上限で断られたときの、待ち時間の書き方
 */

import type { TFunction } from 'i18next'

const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60

/**
 * 待ち時間を「○時間○分」（1時間未満なら「○分」）にする。
 * 切り捨てると、待った直後の操作がまだ断られるため、分単位に切り上げる。
 */
export function formatWaitTime(seconds: number, t: TFunction): string {
  const totalMinutes = Math.ceil(seconds / SECONDS_PER_MINUTE)
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR)
  const minutes = totalMinutes % MINUTES_PER_HOUR
  return hours > 0
    ? t('common.waitHoursMinutes', { hours, minutes })
    : t('common.waitMinutes', { minutes })
}
