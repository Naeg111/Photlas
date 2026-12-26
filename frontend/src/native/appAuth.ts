import { ApiError } from '../utils/apiClient'
import type { NativeAuth } from '../utils/appAuthStorage'
import { parseRetryAfter } from '../utils/fetchJson'
import { notifyIfMaintenance } from '../utils/maintenance'
import type { LoginCredentials, LoginResponse } from '../utils/requestLogin'
import { PhotlasAuth, type NativeLoginFailure } from './photlasAuth'

/** Spec#163: アプリで、サーバーの答えが届かなかったときのエラー（電波なし・時間切れなど） */
export class AppNetworkError extends Error {
  constructor() {
    super('the server could not be reached')
    this.name = 'AppNetworkError'
  }
}

/**
 * Spec#163: アプリのログイン。更新用トークンを画面側に渡さないよう、通信はネイティブ側が行う。
 * 結果とエラーは、Web のログイン（`fetchJson`）と同じ形にそろえる。
 */
export async function loginInApp(credentials: LoginCredentials): Promise<LoginResponse> {
  const answer = await PhotlasAuth.login(credentials)
  if (answer.status !== 'loggedIn') throw buildLoginError(answer)
  return { user: JSON.parse(answer.userJson), token: answer.accessToken }
}

/** ログインできなかった答えを、画面側で扱うエラーにする */
export function buildLoginError(failure: NativeLoginFailure): Error {
  switch (failure.status) {
    case 'rejected':
      return buildRejectionError(failure)
    case 'unreachable':
      return new AppNetworkError()
    case 'unexpectedAnswer':
      return new Error('unexpected login answer')
  }
}

function buildRejectionError(failure: Extract<NativeLoginFailure, { status: 'rejected' }>): ApiError {
  const { httpStatus, body, retryAfter } = failure
  const retryAfterSeconds = httpStatus === 429 ? parseRetryAfter(retryAfter ?? null) : undefined
  const error = new ApiError(`Login failed: ${httpStatus}`, httpStatus, retryAfterSeconds, parseBody(body))
  notifyIfMaintenance(error.code)
  return error
}

/** 途中の機器が HTML などを返すこともあるので、JSON として読めなければ文字列のまま扱う */
function parseBody(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return body
  }
}

/** Spec#163: アプリ用のログインの保存先（`createAppAuthStorage`）が使う、ネイティブ側の処理 */
export const nativeAuth: NativeAuth = {
  renew: async () => {
    const answer = await PhotlasAuth.renew()
    if (answer.status === 'unavailable') notifyIfMaintenance(answer.code)
    return answer
  },
  restore: async () => {
    const answer = await PhotlasAuth.restore()
    if (answer.status === 'loggedOut') return null
    notifyIfMaintenance(answer.code)
    return answer
  },
  saveUser: (userJson) => PhotlasAuth.saveUser({ userJson }),
  logout: (options) => PhotlasAuth.logout(options),
}
