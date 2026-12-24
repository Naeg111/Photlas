import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../utils/apiClient'
import { AppNetworkError, loginInApp, nativeAuth } from './appAuth'
import { PhotlasAuth, type NativeLoginAnswer } from './photlasAuth'
import { notifyIfMaintenance } from '../utils/maintenance'

vi.mock('./photlasAuth', () => ({
  PhotlasAuth: { login: vi.fn(), renew: vi.fn(), restore: vi.fn(), saveUser: vi.fn(), logout: vi.fn() },
}))
vi.mock('../utils/maintenance', () => ({ notifyIfMaintenance: vi.fn() }))

/** Spec#163: ネイティブ側のログインの処理とのつなぎのテスト */
describe('appAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('loginInApp', () => {
    const credentials = { email: 'taro@example.com', password: 'Password1' }

    const loginError = async (answer: NativeLoginAnswer): Promise<unknown> => {
      vi.mocked(PhotlasAuth.login).mockResolvedValue(answer)
      return loginInApp(credentials).then(() => undefined, (error: unknown) => error)
    }

    it('Spec#163 - ログインできたら、Web のログインの API と同じ形で返す', async () => {
      vi.mocked(PhotlasAuth.login).mockResolvedValue({
        status: 'loggedIn', accessToken: 'access-1', userJson: '{"id":7,"username":"taro"}',
      })

      const response = await loginInApp(credentials)

      expect(PhotlasAuth.login).toHaveBeenCalledWith(credentials)
      expect(response).toEqual({ user: { id: 7, username: 'taro' }, token: 'access-1' })
    })

    it('Spec#163 - サーバーに断られたら、Web と同じ ApiError にする', async () => {
      const error = await loginError({
        status: 'rejected', httpStatus: 403, body: '{"code":"EMAIL_NOT_VERIFIED"}',
      })

      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ status: 403, code: 'EMAIL_NOT_VERIFIED', retryAfterSeconds: undefined })
    })

    it('Spec#163 - 混雑（429）なら、待ち時間も渡す', async () => {
      const error = await loginError({ status: 'rejected', httpStatus: 429, body: '{}', retryAfter: '30' })

      expect(error).toMatchObject({ status: 429, retryAfterSeconds: 30 })
    })

    it('Spec#163 - 断られた理由が JSON でなくても、エラーとして扱える', async () => {
      const error = await loginError({ status: 'rejected', httpStatus: 502, body: '<html></html>' })

      expect(error).toMatchObject({ status: 502, code: undefined })
    })

    it('Spec#163 - メンテナンス中と分かったら知らせる', async () => {
      await loginError({ status: 'rejected', httpStatus: 503, body: '{"code":"MAINTENANCE"}' })

      expect(notifyIfMaintenance).toHaveBeenCalledWith('MAINTENANCE')
    })

    it('Spec#163 - 答えが届かなければ、通信できなかったエラーにする', async () => {
      await expect(loginError({ status: 'unreachable' })).resolves.toBeInstanceOf(AppNetworkError)
    })
  })

  describe('nativeAuth', () => {
    it('Spec#163 - 取り直せなかった理由がメンテナンス中なら知らせる', async () => {
      vi.mocked(PhotlasAuth.renew).mockResolvedValue({ status: 'unavailable', code: 'MAINTENANCE' })

      await expect(nativeAuth.renew()).resolves.toMatchObject({ status: 'unavailable' })

      expect(notifyIfMaintenance).toHaveBeenCalledWith('MAINTENANCE')
    })

    it('Spec#163 - 前のログインを読み戻す。ログインしていなければ null にする', async () => {
      vi.mocked(PhotlasAuth.restore).mockResolvedValueOnce({
        status: 'loggedIn', accessToken: 'access-1', userJson: '{}', isRenewed: false, code: 'MAINTENANCE',
      })
      vi.mocked(PhotlasAuth.restore).mockResolvedValueOnce({ status: 'loggedOut' })

      await expect(nativeAuth.restore()).resolves.toMatchObject({ accessToken: 'access-1', isRenewed: false })
      await expect(nativeAuth.restore()).resolves.toBeNull()
      expect(notifyIfMaintenance).toHaveBeenCalledWith('MAINTENANCE')
    })
  })
})
