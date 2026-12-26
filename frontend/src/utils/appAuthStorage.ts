/**
 * Spec#163: アプリ用のログイン情報の保存先。
 *
 * 通行証（1時間）はメモリにだけ持つ。更新用トークンはネイティブ側だけで扱い、ここには渡さない。
 * 画面に悪いスクリプトを埋め込まれても、盗まれるのが1時間の通行証だけで済むようにするため。
 * 端末への保存と、起動したときの読み戻しも、ネイティブ側に頼む。
 */
import {
  AUTH_CHANGED_EVENT,
  type AuthStorage,
  type LogoutOptions,
  type RenewableSession,
  type RenewalStatus,
} from './authStorage'
import { readJwtPayload } from './jwt'

/** ネイティブ側に取り直しを頼んだ結果 */
export type RenewalResult =
  | { status: 'renewed'; accessToken: string }
  | { status: 'invalid' }
  | { status: 'unavailable' }

/** ネイティブ側から読み戻したログイン */
export interface RestoredLogin {
  accessToken: string
  userJson: string
  /** 通行証を取り直せたか。false なら、前回の通行証（切れているかもしれない） */
  isRenewed: boolean
}

/** ネイティブ側が受け持つログインの処理 */
export interface NativeAuth {
  /** 更新用トークンで、通行証を取り直す */
  renew: () => Promise<RenewalResult>
  /** 前のログインを読み戻す。ログインしていなければ null */
  restore: () => Promise<RestoredLogin | null>
  /** 次に起動したときに出すユーザー情報を保存する */
  saveUser: (userJson: string) => Promise<void>
  /** 更新用トークンを、端末からもサーバーからも消す */
  logout: (options: Required<LogoutOptions>) => Promise<void>
}

/** 有効期間のうち、この割合が過ぎたら先回りで取り直す（1時間なら、残り6分） */
const RENEW_AT_LIFETIME_RATIO = 0.9

interface AppSession extends RenewableSession {
  /** ログアウトしたことを記録する。以後、待っていた取り直しの結果は使わない */
  close: () => void
}

export function createAppAuthStorage(nativeAuth: NativeAuth): AuthStorage {
  let session: AppSession | null = null
  let savedUserJson: string | null = null

  const closeSession = () => {
    session?.close()
    session = null
    savedUserJson = null
  }

  const handleInvalid = () => {
    closeSession()
    window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
  }

  const openSession = (token: string, userJson: string, isFresh: boolean) => {
    closeSession()
    session = createSession({ token, isFresh, requestRenewal: nativeAuth.renew, onInvalid: handleInvalid })
    savedUserJson = userJson
  }

  const saveUserJson = (userJson: string) => {
    savedUserJson = userJson
    // 失敗しても、次に起動したときに古い表示名などが少しの間出るだけなので、画面には出さない
    nativeAuth.saveUser(userJson).catch(() => {})
  }

  return {
    getToken: () => session?.getToken() ?? null,
    getUserJson: () => savedUserJson,
    save: (token, userJson) => {
      openSession(token, userJson, true)
      saveUserJson(userJson)
    },
    saveUserJson,
    clear: ({ isExpired = false } = {}) => {
      closeSession()
      // 端末からの削除はネイティブ側が必ず行う。サーバーに届かなくても、画面のログアウトは止めない
      nativeAuth.logout({ isExpired }).catch(() => {})
    },
    restore: async () => {
      const login = await nativeAuth.restore().catch(() => null)
      // 読み戻す間にログインしていたら、そちらを使う
      if (login && !session) openSession(login.accessToken, login.userJson, login.isRenewed)
    },
    getRenewableSession: () => session,
  }
}

interface SessionOptions {
  token: string
  /** 受け取ったばかりの通行証か。false なら、次の通信の前に取り直す */
  isFresh: boolean
  requestRenewal: () => Promise<RenewalResult>
  onInvalid: () => void
}

function createSession({ token: initialToken, isFresh, requestRenewal, onInvalid }: SessionOptions): AppSession {
  let token: string | null = initialToken
  let isPastRenewalTime = isFresh ? startRenewalTimer(initialToken) : () => true
  let ongoingRenewal: Promise<RenewalStatus> | null = null

  const renewOnce = async (): Promise<RenewalStatus> => {
    const result = await requestRenewal().catch((): RenewalResult => ({ status: 'unavailable' }))
    // 待っている間にログアウトしていたら、届いた結果でログインし直した状態に戻さない
    if (token === null) return 'invalid'

    if (result.status === 'renewed') {
      token = result.accessToken
      isPastRenewalTime = startRenewalTimer(result.accessToken)
    }
    if (result.status === 'invalid') onInvalid()
    return result.status
  }

  return {
    getToken: () => token,
    isExpiringSoon: () => isPastRenewalTime(),
    renew: () => {
      ongoingRenewal ??= renewOnce().finally(() => { ongoingRenewal = null })
      return ongoingRenewal
    },
    close: () => { token = null },
  }
}

/**
 * 通行証を受け取った時点から計り始め、先回りで取り直す時間が過ぎたかを返す関数を作る。
 *
 * 端末の時計はずれていることがあるので、期限の時刻とは比べず、経過した時間で判定する。
 * performance.now() は端末のスリープ中に止まることがあり、Date.now() は時計を直すとずれるため、長いほうを使う。
 * 時計が進められたときは早めに取り直すことになるが、通信が1回増えるだけで害はない。
 */
function startRenewalTimer(token: string): () => boolean {
  const renewAfterMs = readLifetimeMs(token) * RENEW_AT_LIFETIME_RATIO
  const startedAt = { clock: Date.now(), monotonic: performance.now() }

  return () => {
    const elapsedMs = Math.max(Date.now() - startedAt.clock, performance.now() - startedAt.monotonic)
    return elapsedMs >= renewAfterMs
  }
}

/** 通行証の有効期間。読めないときは無限とし、先回りせずサーバーの 401 に任せる。 */
function readLifetimeMs(token: string): number {
  const payload = readJwtPayload(token)
  if (typeof payload?.iat !== 'number' || typeof payload.exp !== 'number') return Infinity
  return (payload.exp - payload.iat) * 1000
}
