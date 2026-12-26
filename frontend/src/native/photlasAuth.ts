import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/**
 * Spec#163: ネイティブ側のログインの処理（`native/photlas-auth`）。
 * 更新用トークンはネイティブ側だけで扱うので、ここには出てこない。
 */

/** ログインできなかったときの答え。どの方法のログインでも同じ */
export type NativeLoginFailure =
  /** サーバーが断った。retryAfter は Retry-After ヘッダーの値 */
  | { status: 'rejected'; httpStatus: number; body: string; retryAfter?: string }
  /** 答えが届かなかった（電波なし・時間切れなど） */
  | { status: 'unreachable' }
  | { status: 'unexpectedAnswer' }

export type NativeLoginAnswer =
  | { status: 'loggedIn'; accessToken: string; userJson: string }
  | NativeLoginFailure

/** Google・LINE・Apple のログインの答え。ユーザー情報は入っていないので、画面側で取る */
export type NativeSocialLoginAnswer =
  | { status: 'loggedIn'; accessToken: string }
  /** 同じメールアドレスのアカウントがあり、連携してよいかの確認が必要 */
  | { status: 'linkRequired'; linkConfirmationToken: string; provider: string }
  /** 利用者がログインの画面を途中で閉じた */
  | { status: 'cancelled' }
  /** サーバーが、戻り先の URL にエラーコードを付けて断った */
  | { status: 'refused'; code: string }
  /** 最後まで終えられなかった（時間切れ・このアプリで始めていないログインなど） */
  | { status: 'incomplete' }
  | NativeLoginFailure

export type NativeRenewalAnswer =
  | { status: 'renewed'; accessToken: string }
  | { status: 'invalid' }
  /** code はサーバーが返したエラーコード */
  | { status: 'unavailable'; code?: string }

export type NativeRestoreAnswer =
  | { status: 'loggedIn'; accessToken: string; userJson: string; isRenewed: boolean; code?: string }
  | { status: 'loggedOut' }

interface PhotlasAuthPlugin {
  login: (options: { email: string; password: string }) => Promise<NativeLoginAnswer>
  /** Google・LINE でログインする。OS のログイン画面を開き、終わるまで待つ */
  loginWithProvider: (options: { provider: 'google' | 'line'; language: string }) => Promise<NativeSocialLoginAnswer>
  /** iOS だけで使える */
  loginWithApple: (options: { language: string }) => Promise<NativeSocialLoginAnswer>
  /** ログインの戻り先の URL から、ログインを終える。OS のログイン画面のほうで受け取る URL なら、何もせず ignored を返す */
  finishLogin: (options: { url: string }) => Promise<NativeSocialLoginAnswer | { status: 'ignored' }>
  confirmLink: (options: { token: string }) => Promise<NativeSocialLoginAnswer>
  renew: () => Promise<NativeRenewalAnswer>
  restore: () => Promise<NativeRestoreAnswer>
  saveUser: (options: { userJson: string }) => Promise<void>
  /** isExpired: 利用者がログアウトを選んだのではなく、ログインが切れたのか（Android ではまだ使わない） */
  logout: (options: { isExpired: boolean }) => Promise<void>
  /** ログインを端末に保存できなかったときに知らせる。起動してから1回だけ */
  addListener(eventName: 'saveFailed', listener: () => void): Promise<PluginListenerHandle>
  /**
   * Android だけで使う。ログインの画面を出している間に OS がアプリを閉じ、ログインを終えて戻ってきたときに知らせる。
   * 続きは finishLogin で行う
   */
  addListener(eventName: 'loginReturned', listener: (event: { url: string }) => void): Promise<PluginListenerHandle>
}

export const PhotlasAuth = registerPlugin<PhotlasAuthPlugin>('PhotlasAuth')
