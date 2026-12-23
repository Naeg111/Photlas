/**
 * Spec#163: ログインが要る通信の共通の処理。
 *
 * ログイン中のユーザーとしてサーバーに送る通信は、すべてこれ（JSON なら `fetchJson` の `requireAuth`）を通す。
 * 新規登録や SNS 連携の直後など、まだ保存していない通行証を使う通信だけは対象外。
 */
import { readErrorCode } from './apiErrorMessage'
import { apiFetch } from './apiFetch'
import { getAuthStorage, type RenewableSession } from './authStorage'

const ACCESS_TOKEN_INVALID_CODE = 'ACCESS_TOKEN_INVALID'

export interface AuthFetchInit extends Omit<RequestInit, 'headers' | 'body'> {
  headers?: Record<string, string> | Headers
  /** 通行証を取り直したあと同じ本文をもう一度送るので、一度しか読めない ReadableStream は渡せない */
  body?: Exclude<BodyInit, ReadableStream>
}

/**
 * 通行証が切れているのに、今は取り直せないときのエラー（電波なし・混雑・サーバーの故障・メンテナンス）。
 * 401 を返すと各画面がログアウトしてしまうため、通信の失敗と同じく例外で知らせる。
 */
export class TokenRenewalUnavailableError extends Error {
  constructor() {
    super('access token could not be renewed')
    this.name = 'TokenRenewalUnavailableError'
  }
}

/**
 * 前のログインで送った通信が 401 になったが、もう別のログインに替わっているときのエラー。
 * 401 を返すと、起動時の確認（`App.tsx`）などが、いまログインしている人をログアウトさせてしまうため。
 */
export class LoginReplacedError extends Error {
  constructor() {
    super('another login has started')
    this.name = 'LoginReplacedError'
  }
}

/**
 * 通行証を付けて送る。ログインしていなければ、付けずに送る。
 * アプリでは、期限が近ければ先に取り直し、切れていたら取り直して1回だけやり直す。
 */
export async function authFetch(url: string, init: AuthFetchInit = {}): Promise<Response> {
  const storage = getAuthStorage()
  const session = storage.getRenewableSession()
  if (!session) return fetchWithToken(url, init, storage.getToken())

  const response = await fetchWithSession(session, url, init)
  if (response.status === 401 && isReplaced(session)) throw new LoginReplacedError()
  return response
}

async function fetchWithSession(session: RenewableSession, url: string, init: AuthFetchInit): Promise<Response> {
  // 失敗しても今の通行証がまだ使えるので、結果は見ずに送る
  if (session.isExpiringSoon()) await session.renew()

  const sentToken = session.getToken()
  const response = await fetchWithToken(url, init, sentToken)
  if (!sentToken || !(await isAccessTokenInvalid(response))) return response

  const newToken = await renewUsedToken(session, sentToken)
  return newToken ? fetchWithToken(url, init, newToken) : response
}

/** 切れた通行証の代わりを返す。ログインが切れた・ログアウトしたときは null。 */
async function renewUsedToken(session: RenewableSession, usedToken: string): Promise<string | null> {
  // ほかの通信が先に取り直していれば、取り直さずにその通行証を使う
  if (session.getToken() === usedToken) {
    const status = await session.renew()
    if (status === 'unavailable') throw new TokenRenewalUnavailableError()
  }
  return session.getToken()
}

/** 送っている間に、別のログインに替わったか。ログアウトしただけなら false */
function isReplaced(session: RenewableSession): boolean {
  const current = getAuthStorage().getRenewableSession()
  return current !== null && current !== session
}

/** パスワード違いなど、ほかの理由の 401 と見分ける。本文は呼び出し元も読むので、写しを読む。 */
async function isAccessTokenInvalid(response: Response): Promise<boolean> {
  if (response.status !== 401) return false
  return (await readErrorCode(response.clone())) === ACCESS_TOKEN_INVALID_CODE
}

function fetchWithToken(url: string, init: AuthFetchInit, token: string | null): Promise<Response> {
  if (!token) return apiFetch(url, init)
  return apiFetch(url, { ...init, headers: withAuthorization(init.headers, token) })
}

function withAuthorization(headers: AuthFetchInit['headers'], token: string): AuthFetchInit['headers'] {
  const authorization = `Bearer ${token}`
  if (!(headers instanceof Headers)) return { ...headers, Authorization: authorization }

  const merged = new Headers(headers)
  merged.set('Authorization', authorization)
  return merged
}
