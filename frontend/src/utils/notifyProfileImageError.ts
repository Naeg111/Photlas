/**
 * Spec#162: プロフィール画像の URL の発行・保存が断られたときに、理由をトーストで知らせる共通ヘルパー
 */

import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { readErrorCode } from './apiErrorMessage'
import { parseRetryAfter } from './fetchJson'
import { formatWaitTime } from './formatWaitTime'

/**
 * 24時間の上限と、審査で隔離された画像のときだけ、専用の文を出して true を返す。
 * それ以外の失敗では何も出さず false を返す（呼び出し側で扱う）。
 */
export async function notifyProfileImageError(
  response: Pick<Response, 'json' | 'headers'>,
  t: TFunction
): Promise<boolean> {
  const code = await readErrorCode(response)
  if (code === 'PROFILE_IMAGE_CHANGE_LIMITED') {
    const wait = formatWaitTime(parseRetryAfter(response.headers.get('Retry-After')), t)
    toast.error(t('profile.imageChangeLimited', { wait }))
    return true
  }
  if (code === 'UPLOAD_QUARANTINED') {
    toast.error(t('profile.imageQuarantined'))
    return true
  }
  return false
}
