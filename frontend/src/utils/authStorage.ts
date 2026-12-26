/**
 * Spec#163: ログインの情報（通行証と、画面に出すユーザー情報）の保存先。
 *
 * Web とアプリで保存する場所が違うため、読み書きは必ずここを通す。
 * - Web: 通行証を localStorage（ログインを保持する）か sessionStorage に保存する
 * - アプリ: 通行証をメモリにだけ持ち、切れたら取り直す（`createAppAuthStorage`）
 */

/**
 * AuthProvider の外でログインの情報を変えたことを知らせるイベントの名前。
 * 受け取った AuthProvider が保存先を読み直す。
 *
 * iOS PWA では window.location.reload() が WKWebView の viewport state を回復しないため、
 * リロード代わりにイベント駆動で auth 状態を伝播させる用途で導入。
 */
export const AUTH_CHANGED_EVENT = 'photlas-auth-changed'

const TOKEN_KEY = 'auth_token'
const USER_KEY = 'auth_user'

/**
 * 通行証の取り直しの結果。
 * - renewed: 新しい通行証に替わった
 * - invalid: ログインが切れた（ログインし直しが必要）
 * - unavailable: 今は取り直せない（電波なし・混雑・サーバーの故障・メンテナンス）。ログインは保つ
 */
export type RenewalStatus = 'renewed' | 'invalid' | 'unavailable'

/** 通行証を取り直せるログイン。ログアウトすると、通行証は null になる。 */
export interface RenewableSession {
  getToken: () => string | null
  isExpiringSoon: () => boolean
  /** 通行証を取り直す。同時に何度呼ばれても、取り直しは1回にまとめる */
  renew: () => Promise<RenewalStatus>
}

export interface LogoutOptions {
  /**
   * 利用者がログアウトを選んだのではなく、ログインが切れたのか。
   * アプリでは、位置の記録も消えたことを、あとで知らせるのに使う（Spec#164）
   */
  isExpired?: boolean
}

export interface AuthStorage {
  getToken: () => string | null
  getUserJson: () => string | null
  /** @param shouldPersist ブラウザを閉じてもログインを保つか（アプリはいつも保つので使わない） */
  save: (token: string, userJson: string, shouldPersist: boolean) => void
  saveUserJson: (userJson: string) => void
  clear: (options?: LogoutOptions) => void
  /** アプリを起動したときに、前のログインを読み戻す。すぐに読める Web では null */
  restore: (() => Promise<void>) | null
  /** 今のログイン。取り直しをしない Web と、ログインしていないときは null */
  getRenewableSession: () => RenewableSession | null
}

function readWebItem(key: string): string | null {
  return localStorage.getItem(key) || sessionStorage.getItem(key) || null
}

export const webAuthStorage: AuthStorage = {
  getToken: () => readWebItem(TOKEN_KEY),
  getUserJson: () => readWebItem(USER_KEY),
  save: (token, userJson, shouldPersist) => {
    const storage = shouldPersist ? localStorage : sessionStorage
    storage.setItem(TOKEN_KEY, token)
    storage.setItem(USER_KEY, userJson)
  },
  saveUserJson: (userJson) => {
    const storage = localStorage.getItem(TOKEN_KEY) ? localStorage : sessionStorage
    storage.setItem(USER_KEY, userJson)
  },
  clear: () => {
    for (const storage of [localStorage, sessionStorage]) {
      storage.removeItem(TOKEN_KEY)
      storage.removeItem(USER_KEY)
    }
  },
  restore: null,
  getRenewableSession: () => null,
}

let currentStorage: AuthStorage = webAuthStorage

/** 今の保存先を返す。何も切り替えていなければ Web 用。 */
export function getAuthStorage(): AuthStorage {
  return currentStorage
}

/** 保存先を切り替える。画面を描く前に1回だけ呼ぶ。 */
export function setAuthStorage(storage: AuthStorage): void {
  currentStorage = storage
}
