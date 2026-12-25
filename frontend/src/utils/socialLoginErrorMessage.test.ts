import { describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { AppNetworkError } from '../native/appAuth'
import { ApiError } from './apiClient'
import { getSocialLoginErrorMessage, translateOAuthErrorCode } from './socialLoginErrorMessage'

/** Spec#163: SNS ログインに失敗した理由の文言のテスト */
describe('translateOAuthErrorCode', () => {
  it.each([
    ['USER_SUSPENDED', 'アカウントが停止されています。'],
    ['authorization_request_not_found', '認証セッションが切れました。お手数ですが、もう一度ログインをお試しください。'],
    ['SOMETHING_NEW', 'OAuth ログイン中に予期しないエラーが発生しました。'],
    ['USER_SUSPENDED.foo', 'OAuth ログイン中に予期しないエラーが発生しました。'],
    ['', 'OAuth ログイン中に予期しないエラーが発生しました。'],
  ])('エラーコード「%s」を文言にする', (code, message) => {
    expect(translateOAuthErrorCode(code, i18n.t)).toBe(message)
  })
})

describe('getSocialLoginErrorMessage', () => {
  const apiError = (status: number, code?: string, retryAfter?: number) =>
    new ApiError('', status, retryAfter, code ? { code } : undefined)

  it.each([
    ['停止中（戻り先の URL・Apple）', apiError(403, 'USER_SUSPENDED'), 'アカウントが停止されています。'],
    ['停止中（コードの交換）', apiError(403, 'ACCOUNT_SUSPENDED'), 'アカウントが停止されています。詳しくはお問い合わせください。'],
    ['管理者', apiError(403, 'ADMIN_APP_LOGIN_NOT_ALLOWED'), '管理者は Web からログインしてください'],
    ['電波なし', new AppNetworkError(), '通信できませんでした。電波の状態を確かめて、もう一度お試しください。'],
    ['使えないコード', apiError(400, 'EXCHANGE_CODE_INVALID'), 'ログインを完了できませんでした。もう一度お試しください。'],
    ['Apple に確かめられない', apiError(401, 'APPLE_LOGIN_FAILED'), 'ログインを完了できませんでした。もう一度お試しください。'],
    ['時間切れなど', new Error('login was not completed'), 'ログインを完了できませんでした。もう一度お試しください。'],
  ])('Spec#163 - %s', (_name, error, message) => {
    expect(getSocialLoginErrorMessage(error, i18n.t)).toBe(message)
  })

  it('Spec#163 - 混雑しているときは、待つ秒数を出す', () => {
    expect(getSocialLoginErrorMessage(apiError(429, 'RATE_LIMIT_EXCEEDED', 30), i18n.t)).toContain('30')
  })
})
