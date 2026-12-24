import { ApiError } from '../utils/apiClient'
import { buildLoginError } from './appAuth'
import { PhotlasAuth, type NativeSocialLoginAnswer } from './photlasAuth'

export type SocialLoginProvider = 'apple' | 'google' | 'line'

/** Spec#163: Google・LINE・Apple のログインの結果。失敗は例外で知らせる */
export type SocialLoginResult = Extract<NativeSocialLoginAnswer, { status: 'loggedIn' | 'linkRequired' | 'cancelled' }>

/**
 * Spec#163: アプリで、Google・LINE・Apple でログインする。ログインの画面を閉じるまで待つ。
 *
 * @param language 画面の表示言語。新しく登録する人の言語の設定に使う
 */
export async function loginWithProviderInApp(
  provider: SocialLoginProvider,
  language: string,
): Promise<SocialLoginResult> {
  return toResult(await (provider === 'apple'
    ? PhotlasAuth.loginWithApple({ language })
    : PhotlasAuth.loginWithProvider({ provider, language })))
}

/**
 * Spec#163: ログインの戻り先の URL から、アプリが開かれたとき。このアプリで始めたログインでなければ失敗する。
 *
 * OS のログイン画面のほうで受け取る URL なら、null を返す（結果は loginWithProviderInApp が返す）。
 */
export async function finishLoginInApp(url: string): Promise<SocialLoginResult | null> {
  const answer = await PhotlasAuth.finishLogin({ url })
  return answer.status === 'ignored' ? null : toResult(answer)
}

/** Spec#163: すでにあるアカウントと連携してログインし、通行証を返す */
export async function confirmLinkInApp(linkConfirmationToken: string): Promise<string> {
  const result = toResult(await PhotlasAuth.confirmLink({ token: linkConfirmationToken }))
  if (result.status !== 'loggedIn') throw new Error('unexpected link confirmation answer')
  return result.accessToken
}

function toResult(answer: NativeSocialLoginAnswer): SocialLoginResult {
  switch (answer.status) {
    case 'loggedIn':
    case 'linkRequired':
    case 'cancelled':
      return answer
    case 'refused':
      // Apple のログインの API が断るとき（403）と、同じ形にそろえる
      throw new ApiError('Login refused', 403, undefined, { code: answer.code })
    case 'incomplete':
      throw new Error('login was not completed')
    default:
      throw buildLoginError(answer)
  }
}
