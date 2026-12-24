import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginDialog } from './LoginDialog'
import { AppNetworkError, loginInApp } from '../native/appAuth'
import { ApiError } from '../utils/apiClient'

const mockLogin = vi.fn()
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ login: mockLogin, isAuthenticated: false }),
}))
vi.mock('sonner', () => ({ toast: vi.fn() }))
vi.mock('../utils/nativeApp', () => ({ isNativeApp: () => true }))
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

  const submit = async () => {
    const user = userEvent.setup()
    render(
      <LoginDialog open onOpenChange={vi.fn()} onShowSignUp={vi.fn()} onShowPasswordReset={vi.fn()} />
    )
    await user.type(screen.getByLabelText('メールアドレス'), 'taro@example.com')
    await user.type(screen.getByLabelText('パスワード'), 'Password1')
    await user.click(screen.getByRole('button', { name: 'ログイン' }))
  }

  it('Spec#163 - いつもログインを保つので、「ログイン状態を保持する」の欄を出さない', () => {
    render(
      <LoginDialog open onOpenChange={vi.fn()} onShowSignUp={vi.fn()} onShowPasswordReset={vi.fn()} />
    )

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
})
