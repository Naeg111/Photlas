import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../utils/apiClient'
import { notifyIfMaintenance } from '../utils/maintenance'
import { AppNetworkError } from './appAuth'
import { confirmLinkInApp, finishLoginInApp, loginWithProviderInApp } from './appSocialLogin'
import { PhotlasAuth, type NativeSocialLoginAnswer } from './photlasAuth'

vi.mock('./photlasAuth', () => ({
  PhotlasAuth: { loginWithProvider: vi.fn(), loginWithApple: vi.fn(), finishLogin: vi.fn(), confirmLink: vi.fn() },
}))
vi.mock('../utils/maintenance', () => ({ notifyIfMaintenance: vi.fn() }))

/** Spec#163: Google・LINE・Apple のログインの、ネイティブ側とのつなぎのテスト */
describe('appSocialLogin', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const loginError = async (answer: NativeSocialLoginAnswer): Promise<unknown> => {
    vi.mocked(PhotlasAuth.loginWithProvider).mockResolvedValue(answer)
    return loginWithProviderInApp('google', 'ja').then(() => undefined, (error: unknown) => error)
  }

  it.each(['google', 'line'] as const)('Spec#163 - %s は、OS のログイン画面で行う', async (provider) => {
    vi.mocked(PhotlasAuth.loginWithProvider).mockResolvedValue({ status: 'loggedIn', accessToken: 'access-1' })

    await expect(loginWithProviderInApp(provider, 'ko')).resolves.toEqual({ status: 'loggedIn', accessToken: 'access-1' })

    expect(PhotlasAuth.loginWithProvider).toHaveBeenCalledWith({ provider, language: 'ko' })
  })

  it('Spec#163 - Apple は、iOS の標準機能で行う', async () => {
    vi.mocked(PhotlasAuth.loginWithApple).mockResolvedValue({ status: 'cancelled' })

    await expect(loginWithProviderInApp('apple', 'en')).resolves.toEqual({ status: 'cancelled' })

    expect(PhotlasAuth.loginWithApple).toHaveBeenCalledWith({ language: 'en' })
    expect(PhotlasAuth.loginWithProvider).not.toHaveBeenCalled()
  })

  it('Spec#163 - 連携の確認が必要なら、そのことを返す', async () => {
    const answer = { status: 'linkRequired', linkConfirmationToken: 'link-1', provider: 'GOOGLE' } as const
    vi.mocked(PhotlasAuth.finishLogin).mockResolvedValue(answer)

    await expect(finishLoginInApp('https://photlas.jp/app/auth/callback?code=abc')).resolves.toEqual(answer)

    expect(PhotlasAuth.finishLogin).toHaveBeenCalledWith({ url: 'https://photlas.jp/app/auth/callback?code=abc' })
  })

  it('Spec#163 - OS のログイン画面のほうで受け取っている戻り先なら、何も返さない', async () => {
    vi.mocked(PhotlasAuth.finishLogin).mockResolvedValue({ status: 'ignored' })

    await expect(finishLoginInApp('https://photlas.jp/app/auth/callback?code=abc')).resolves.toBeNull()
  })

  it('Spec#163 - 戻り先の URL で断られたときも、API に断られたときと同じ形のエラーにする', async () => {
    const byURL = await loginError({ status: 'refused', code: 'USER_SUSPENDED' })
    const byAPI = await loginError({ status: 'rejected', httpStatus: 403, body: '{"code":"USER_SUSPENDED"}' })

    for (const error of [byURL, byAPI]) {
      expect(error).toBeInstanceOf(ApiError)
      expect(error).toMatchObject({ status: 403, code: 'USER_SUSPENDED' })
    }
  })

  it('Spec#163 - メンテナンス中と分かったら知らせる', async () => {
    await loginError({ status: 'rejected', httpStatus: 503, body: '{"code":"MAINTENANCE"}' })

    expect(notifyIfMaintenance).toHaveBeenCalledWith('MAINTENANCE')
  })

  it('Spec#163 - 通信できないときと、最後までできなかったときを見分ける', async () => {
    await expect(loginError({ status: 'unreachable' })).resolves.toBeInstanceOf(AppNetworkError)

    for (const status of ['incomplete', 'unexpectedAnswer'] as const) {
      const error = await loginError({ status })
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(AppNetworkError)
    }
  })

  it('Spec#163 - 連携を確認できたら、通行証を返す', async () => {
    vi.mocked(PhotlasAuth.confirmLink).mockResolvedValue({ status: 'loggedIn', accessToken: 'access-1' })

    await expect(confirmLinkInApp('link-1')).resolves.toBe('access-1')

    expect(PhotlasAuth.confirmLink).toHaveBeenCalledWith({ token: 'link-1' })
  })

  it('Spec#163 - 連携の確認に、通行証以外の答えが返ったらエラーにする', async () => {
    vi.mocked(PhotlasAuth.confirmLink).mockResolvedValue({ status: 'cancelled' })

    await expect(confirmLinkInApp('link-1')).rejects.toThrow()
  })
})
