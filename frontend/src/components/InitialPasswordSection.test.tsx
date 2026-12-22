import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { InitialPasswordSection } from './InitialPasswordSection'
import i18n from '../i18n'
import { sentAuthorizations, setTestAuthToken } from '../test/authToken'
import { _resetRateLimitNotifyDebounce } from '../utils/notifyIfRateLimited'

/**
 * Spec#163（3.13）: Google・LINE・Apple だけで登録した人の、パスワードの設定の欄のテスト
 */
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const APPLE_NOTE =
  'Apple でのログインは iOS アプリだけで使えます。Web や Android でログインするには、パスワードが必要です。'
const VALID_PASSWORD = 'NewPass123'

describe('InitialPasswordSection', () => {
  const mockFetch = vi.fn()
  const defaultProps = {
    loginEmail: 'relay@privaterelay.appleid.com',
    isAppleOnly: false,
    shouldFocus: false,
    onPasswordSet: vi.fn(),
  }

  const respondWith = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      })
    )
  }

  const submit = async (password: string, confirmPassword = password) => {
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('新しいパスワード'), password)
    await user.type(screen.getByLabelText('新しいパスワード（確認）'), confirmPassword)
    await user.click(screen.getByRole('button', { name: 'パスワードを設定する' }))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    _resetRateLimitNotifyDebounce()
    mockFetch.mockReset()
    global.fetch = mockFetch
    setTestAuthToken('test-token')
  })

  afterEach(async () => {
    await i18n.changeLanguage('ja')
  })

  it('Spec#163 - 説明・ログインに使うメールアドレス・ログインし直しになる注意を出す', () => {
    render(<InitialPasswordSection {...defaultProps} />)

    expect(screen.getByRole('heading', { name: 'パスワードの設定' })).toBeInTheDocument()
    expect(
      screen.getByText('パスワードを設定すると、メールアドレスとパスワードでもログインできます。')
    ).toBeInTheDocument()
    expect(screen.getByLabelText('ログインに使うメールアドレス')).toHaveValue(defaultProps.loginEmail)
    expect(screen.getByText('設定すると、ログインし直しになります。')).toBeInTheDocument()
    expect(screen.queryByText(APPLE_NOTE)).not.toBeInTheDocument()
  })

  it('Spec#163 - Apple だけで登録した人には、Web や Android で必要なことを出す', () => {
    render(<InitialPasswordSection {...defaultProps} isAppleOnly />)

    expect(screen.getByText(APPLE_NOTE)).toBeInTheDocument()
  })

  it('Spec#163 - 言語設定が英語なら英語で出す', async () => {
    await i18n.changeLanguage('en')
    render(<InitialPasswordSection {...defaultProps} />)

    expect(screen.getByRole('heading', { name: 'Set Password' })).toBeInTheDocument()
  })

  it('Spec#163 - 「すすめ」から開いたときは、パスワードの入力欄を選んだ状態にする', () => {
    render(<InitialPasswordSection {...defaultProps} shouldFocus />)

    expect(screen.getByLabelText('新しいパスワード')).toHaveFocus()
  })

  it('Spec#163 - 通行証を付けて送り、設定できたら知らせる', async () => {
    respondWith(200, { message: 'パスワードを設定しました' })
    render(<InitialPasswordSection {...defaultProps} />)

    await submit(VALID_PASSWORD)

    await waitFor(() => expect(defaultProps.onPasswordSet).toHaveBeenCalledTimes(1))
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/v1/auth/oauth2/set-password')
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ password: VALID_PASSWORD }) })
    expect(sentAuthorizations(mockFetch.mock.calls)).toEqual(['Bearer test-token'])
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('Spec#163 - 両方を入力するまで、ボタンを押せない', async () => {
    render(<InitialPasswordSection {...defaultProps} />)
    const button = screen.getByRole('button', { name: 'パスワードを設定する' })
    expect(button).toBeDisabled()

    await userEvent.type(screen.getByLabelText('新しいパスワード'), VALID_PASSWORD)
    expect(button).toBeDisabled()
  })

  it.each([
    ['確認と違う', VALID_PASSWORD, 'NewPass124', '新しいパスワードが一致しません'],
    [
      '記号を含む',
      'NewPass123!',
      'NewPass123!',
      'パスワードは8〜20文字で、数字・小文字・大文字をそれぞれ1文字以上含め、記号は使用できません',
    ],
  ])('Spec#163 - 入力に誤りがあれば送らない（%s）', async (_name, password, confirmPassword, message) => {
    render(<InitialPasswordSection {...defaultProps} />)

    await submit(password, confirmPassword)

    expect(toast.error).toHaveBeenCalledWith(message)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it.each([
    ['すでに設定済み', 409, { code: 'PASSWORD_ALREADY_SET' }, 'パスワードはすでに設定されています'],
    ['サーバーの故障', 500, { code: 'INTERNAL_ERROR' }, 'パスワードの設定に失敗しました'],
  ])('Spec#163 - 設定できなければ理由を出し、ログインは保つ（%s）', async (_name, status, body, message) => {
    respondWith(status, body)
    render(<InitialPasswordSection {...defaultProps} />)

    await submit(VALID_PASSWORD)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    expect(defaultProps.onPasswordSet).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'パスワードを設定する' })).toBeEnabled()
  })

  it('Spec#163 - 電波がないときも、設定に失敗したことを出す', async () => {
    mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<InitialPasswordSection {...defaultProps} />)

    await submit(VALID_PASSWORD)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('パスワードの設定に失敗しました'))
  })

  it('Spec#163 - 混雑しているとき（429）は、待つ時間を出す', async () => {
    respondWith(429, { code: 'RATE_LIMIT_EXCEEDED' }, { 'Retry-After': '30' })
    render(<InitialPasswordSection {...defaultProps} />)

    await submit(VALID_PASSWORD)

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('30'))
  })
})
