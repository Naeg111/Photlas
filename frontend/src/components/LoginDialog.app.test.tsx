import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginDialog } from './LoginDialog'
import { AppNetworkError, loginInApp } from '../native/appAuth'
import { loginWithProviderInApp, type SocialLoginResult } from '../native/appSocialLogin'
import { ApiError } from '../utils/apiClient'

const mockLogin = vi.fn()
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ login: mockLogin, isAuthenticated: false }),
}))
vi.mock('sonner', () => ({ toast: vi.fn() }))
vi.mock('../utils/nativeApp', () => ({ isNativeApp: () => true, getAppPlatform: () => 'ios' }))
vi.mock('../native/appSocialLogin', () => ({ loginWithProviderInApp: vi.fn() }))
const { mockCompleteLogin } = vi.hoisted(() => ({ mockCompleteLogin: vi.fn() }))
vi.mock('../hooks/useCompleteLogin', () => ({ useCompleteLogin: () => mockCompleteLogin }))
vi.mock('../native/appAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../native/appAuth')>()),
  loginInApp: vi.fn(),
}))

/** Spec#163: アプリでのログイン画面のテスト */
describe('LoginDialog（アプリ）', () => {
  const mockFetch = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = mockFetch
  })

  const callbacks = {
    onOpenChange: vi.fn(), onShowSignUp: vi.fn(), onShowPasswordReset: vi.fn(), onLinkRequired: vi.fn(),
  }

  const submit = async () => {
    const user = userEvent.setup()
    render(<LoginDialog open {...callbacks} />)
    await user.type(screen.getByLabelText('メールアドレス'), 'taro@example.com')
    await user.type(screen.getByLabelText('パスワード'), 'Password1')
    await user.click(screen.getByRole('button', { name: 'ログイン' }))
  }

  it('Spec#163 - いつもログインを保つので、「ログイン状態を保持する」の欄を出さない', () => {
    render(<LoginDialog open {...callbacks} />)

    expect(screen.queryByLabelText('ログイン状態を保持する')).not.toBeInTheDocument()
  })

  it('Spec#163 - ログインはネイティブ側に頼み、画面側からは通信しない', async () => {
    vi.mocked(loginInApp).mockResolvedValue({
      user: { id: 7, email: 'taro@example.com', username: 'taro' }, token: 'access-1',
    })

    await submit()

    expect(loginInApp).toHaveBeenCalledWith({ email: 'taro@example.com', password: 'Password1' })
    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockLogin).toHaveBeenCalledWith(expect.objectContaining({ userId: 7 }), 'access-1', expect.anything())
  })

  it.each([
    ['管理者', new ApiError('', 403, undefined, { code: 'ADMIN_APP_LOGIN_NOT_ALLOWED' }), '管理者は Web からログインしてください'],
    ['電波なし', new AppNetworkError(), '通信できませんでした。電波の状態を確かめて、もう一度お試しください。'],
    ['パスワード違い', new ApiError('', 401, undefined, { code: 'INVALID_CREDENTIALS' }), 'メールアドレスまたはパスワードが正しくありません'],
  ])('Spec#163 - ログインできない理由を出す（%s）', async (_name, error, message) => {
    vi.mocked(loginInApp).mockRejectedValue(error)

    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(mockLogin).not.toHaveBeenCalled()
  })

  describe('Google・LINE・Apple でのログイン', () => {
    beforeEach(() => {
      vi.stubEnv('VITE_OAUTH_ENABLED', 'true')
    })

    afterEach(() => vi.unstubAllEnvs())

    const clickProvider = async (name = 'Google で続ける') => {
      render(<LoginDialog open {...callbacks} />)
      await userEvent.click(screen.getByRole('button', { name }))
    }

    it('Spec#163 - ログインできたら、ログインした状態にして閉じる', async () => {
      vi.mocked(loginWithProviderInApp).mockResolvedValue({ status: 'loggedIn', accessToken: 'access-1' })

      await clickProvider('Apple で続ける')

      expect(loginWithProviderInApp).toHaveBeenCalledWith('apple', 'ja')
      expect(mockCompleteLogin).toHaveBeenCalledWith('access-1', { showsLoginToast: true })
      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
    })

    it('Spec#163 - 同じメールアドレスのアカウントがあれば、閉じて連携の確認に進む', async () => {
      vi.mocked(loginWithProviderInApp).mockResolvedValue({
        status: 'linkRequired', linkConfirmationToken: 'link-1', provider: 'GOOGLE',
      })

      await clickProvider()

      expect(callbacks.onLinkRequired).toHaveBeenCalledWith({ token: 'link-1', provider: 'GOOGLE' })
      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
      expect(mockCompleteLogin).not.toHaveBeenCalled()
    })

    it('Spec#163 - 途中で閉じたら、何も出さずにログイン画面に戻る', async () => {
      vi.mocked(loginWithProviderInApp).mockResolvedValue({ status: 'cancelled' })

      await clickProvider()

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(callbacks.onOpenChange).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Google で続ける' })).toBeEnabled()
    })

    it.each([
      ['停止中', new ApiError('', 403, undefined, { code: 'USER_SUSPENDED' }), 'アカウントが停止されています。'],
      ['時間切れ', new Error('incomplete'), 'ログインを完了できませんでした。もう一度お試しください。'],
    ])('Spec#163 - ログインできない理由を出し、もう一度押せるようにする（%s）', async (_name, error, message) => {
      vi.mocked(loginWithProviderInApp).mockRejectedValue(error)

      await clickProvider()

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(screen.getByRole('button', { name: 'Google で続ける' })).toBeEnabled()
    })

    it('Spec#163 - 終わるまで、ほかの方法でもログインできない', async () => {
      let finish: (result: SocialLoginResult) => void = () => {}
      vi.mocked(loginWithProviderInApp).mockReturnValue(new Promise(resolve => { finish = resolve }))

      await clickProvider()
      for (const name of ['Apple で続ける', 'Google で続ける', 'LINE で続ける', 'ログイン']) {
        expect(screen.getByRole('button', { name })).toBeDisabled()
      }

      await act(async () => finish({ status: 'cancelled' }))
      expect(screen.getByRole('button', { name: 'ログイン' })).toBeEnabled()
    })
  })
})
