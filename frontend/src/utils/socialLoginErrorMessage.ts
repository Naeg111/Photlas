import type { TFunction } from 'i18next'
import { AppNetworkError } from '../native/appAuth'
import { ApiError } from './apiClient'
import { getRateLimitInlineMessage } from './notifyIfRateLimited'

/** URL から来る値なので、翻訳キーの区切り（. や :）を含むものは使わない */
const OAUTH_ERROR_CODE_PATTERN = /^[A-Za-z_]+$/

/** アプリのログインだけで返るエラーコードと、その文言 */
const APP_ERROR_KEYS: Readonly<Record<string, string>> = {
  ADMIN_APP_LOGIN_NOT_ALLOWED: 'app.adminLoginNotAllowed',
  ACCOUNT_SUSPENDED: 'auth.accountSuspended',
}

/** Spec#81: SNS ログインの戻り先に付くエラーコードを文言にする。知らないコードは、汎用の文言にする */
export function translateOAuthErrorCode(code: string, t: TFunction): string {
  const fallbackKey = 'auth.oauth.errors.OAUTH_UNKNOWN_ERROR'
  return OAUTH_ERROR_CODE_PATTERN.test(code) ? t([`auth.oauth.errors.${code}`, fallbackKey]) : t(fallbackKey)
}

/** Spec#163: アプリの Google・LINE・Apple ログインに失敗した理由を文言にする */
export function getSocialLoginErrorMessage(error: unknown, t: TFunction): string {
  if (error instanceof AppNetworkError) return t('app.networkError')
  if (!(error instanceof ApiError)) return t('app.loginIncomplete')
  if (error.isRateLimited) return getRateLimitInlineMessage(error, t)

  const code = error.code ?? ''
  if (Object.hasOwn(APP_ERROR_KEYS, code)) return t(APP_ERROR_KEYS[code])
  // 403 は、サーバーがこの人のログインを断ったとき。ほかは、時間切れなど、もう一度試せば直ることがあるもの
  return error.status === 403 ? translateOAuthErrorCode(code, t) : t('app.loginIncomplete')
}
