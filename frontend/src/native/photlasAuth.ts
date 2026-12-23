import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/**
 * Spec#163: ネイティブ側のログインの処理（`native/photlas-auth`）。
 * 更新用トークンはネイティブ側だけで扱うので、ここには出てこない。
 */

export type NativeLoginAnswer =
  | { status: 'loggedIn'; accessToken: string; userJson: string }
  /** サーバーが断った。retryAfter は Retry-After ヘッダーの値 */
  | { status: 'rejected'; httpStatus: number; body: string; retryAfter?: string }
  /** 答えが届かなかった（電波なし・時間切れなど） */
  | { status: 'unreachable' }
  | { status: 'unexpectedAnswer' }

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
  renew: () => Promise<NativeRenewalAnswer>
  restore: () => Promise<NativeRestoreAnswer>
  saveUser: (options: { userJson: string }) => Promise<void>
  logout: () => Promise<void>
  /** ログインを端末に保存できなかったときに知らせる。起動してから1回だけ */
  addListener: (eventName: 'saveFailed', listener: () => void) => Promise<PluginListenerHandle>
}

export const PhotlasAuth = registerPlugin<PhotlasAuthPlugin>('PhotlasAuth')
