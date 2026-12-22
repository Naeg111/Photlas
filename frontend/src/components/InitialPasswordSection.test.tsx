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
const APPLE_RELAY_NOTE = 'Apple でメールを非公開にしているときは、Apple の転送先に届きます。'
const CODE_INVALID_MESSAGE = '確認コードが違うか、期限が切れています'
const VALID_CODE = '123456'
const VALID_PASSWORD = 'NewPass123'

describe('InitialPasswordSection', () => {
  const mockFetch = vi.fn()
  const defaultProps = {
    loginEmail: 'relay@privaterelay.appleid.com',
    isAppleOnly: false,
    shouldFocus: false,
    onPasswordSet: vi.fn(),
  }

  const respondOnce = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      })
    )
  }

  const clickSendCode = () => userEvent.click(screen.getByRole('button', { name: '確認コードを送る' }))

  /** 確認コードを送り、コードとパスワードを入力する段階まで進める。 */
  const renderCodeSent = async (props: Partial<typeof defaultProps> = {}) => {
    respondOnce(200)
    render(<InitialPasswordSection {...defaultProps} {...props} />)
    await clickSendCode()
    await screen.findByLabelText('確認コード')
    mockFetch.mockClear()
  }

  const submit = async ({ code = VALID_CODE, password = VALID_PASSWORD, confirmPassword = password } = {}) => {
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('確認コード'), code)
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

  describe('確認コードを送る段階', () => {
    it('Spec#163 - 説明・ログインに使うメールアドレス・確認コードを送ることを出す', () => {
      render(<InitialPasswordSection {...defaultProps} />)

      expect(screen.getByRole('heading', { name: 'パスワードの設定' })).toBeInTheDocument()
      expect(
        screen.getByText('パスワードを設定すると、メールアドレスとパスワードでもログインできます。')
      ).toBeInTheDocument()
      expect(screen.getByLabelText('ログインに使うメールアドレス')).toHaveValue(defaultProps.loginEmail)
      expect(
        screen.getByText('本人か確かめるため、このメールアドレスに確認コードを送ります。')
      ).toBeInTheDocument()
      expect(screen.queryByLabelText('新しいパスワード')).not.toBeInTheDocument()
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
      expect(screen.getByRole('button', { name: 'Send verification code' })).toBeInTheDocument()
    })

    it('Spec#163 - 「すすめ」から開いたときは、確認コードを送るボタンを選んだ状態にする', () => {
      render(<InitialPasswordSection {...defaultProps} shouldFocus />)

      expect(screen.getByRole('button', { name: '確認コードを送る' })).toHaveFocus()
    })

    it('Spec#163 - 通行証を付けて送ってもらい、確認コードの入力欄を選んだ状態にする', async () => {
      respondOnce(200)
      render(<InitialPasswordSection {...defaultProps} />)

      await clickSendCode()

      expect(await screen.findByLabelText('確認コード')).toHaveFocus()
      const [url, init] = mockFetch.mock.calls[0]
      expect(url).toBe('/api/v1/auth/oauth2/password-code')
      expect(init).toMatchObject({ method: 'POST' })
      expect(sentAuthorizations(mockFetch.mock.calls)).toEqual(['Bearer test-token'])
      expect(toast.error).not.toHaveBeenCalled()
    })

    it.each([
      ['サーバーの故障', 500, { code: 'INTERNAL_ERROR' }, '確認コードを送れませんでした'],
      ['すでに設定済み', 409, { code: 'PASSWORD_ALREADY_SET' }, 'パスワードはすでに設定されています'],
      [
        '送れる回数の上限',
        429,
        { code: 'PASSWORD_CODE_QUOTA_EXCEEDED' },
        '確認コードを送れる回数の上限に達しました。しばらくしてから、もう一度お試しください',
      ],
    ])('Spec#163 - 送れなければ理由を出し、入力の段階に進まない（%s）', async (_name, status, body, message) => {
      respondOnce(status, body)
      render(<InitialPasswordSection {...defaultProps} />)

      await clickSendCode()

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
      expect(screen.queryByLabelText('確認コード')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: '確認コードを送る' })).toBeEnabled()
    })
  })

  describe('確認コードとパスワードを入力する段階', () => {
    it('Spec#163 - 届かないときの案内・ログインし直しになる注意を出す', async () => {
      await renderCodeSent()

      expect(
        screen.getByText(
          '確認コードを送りました。10分以内に入力してください。届かないときは、迷惑メールのフォルダーも確認してください。'
        )
      ).toBeInTheDocument()
      expect(screen.getByText('設定すると、ログインし直しになります。')).toBeInTheDocument()
      expect(screen.queryByText(APPLE_RELAY_NOTE)).not.toBeInTheDocument()
    })

    it('Spec#163 - Apple だけで登録した人には、Apple の転送先に届くことを出す', async () => {
      await renderCodeSent({ isAppleOnly: true })

      expect(screen.getByText(APPLE_RELAY_NOTE)).toBeInTheDocument()
    })

    it('Spec#163 - 通行証を付けて確認コードとパスワードを送り、設定できたら知らせる', async () => {
      await renderCodeSent()
      respondOnce(200, { message: 'パスワードを設定しました' })

      await submit()

      await waitFor(() => expect(defaultProps.onPasswordSet).toHaveBeenCalledTimes(1))
      const [url, init] = mockFetch.mock.calls[0]
      expect(url).toBe('/api/v1/auth/oauth2/set-password')
      expect(init).toMatchObject({
        method: 'POST',
        body: JSON.stringify({ password: VALID_PASSWORD, code: VALID_CODE }),
      })
      expect(sentAuthorizations(mockFetch.mock.calls)).toEqual(['Bearer test-token'])
      expect(toast.error).not.toHaveBeenCalled()
    })

    it.each([
      ['全角の数字', '１２３４５６'],
      ['前後に空白', ' 123456 '],
    ])('Spec#163 - 確認コードは半角の数字にそろえて送る（%s）', async (_name, code) => {
      await renderCodeSent()
      respondOnce(200)

      await submit({ code })

      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
      expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({ code: VALID_CODE })
    })

    it('Spec#163 - 3つとも入力するまで、ボタンを押せない', async () => {
      await renderCodeSent()
      const button = screen.getByRole('button', { name: 'パスワードを設定する' })
      expect(button).toBeDisabled()

      await userEvent.type(screen.getByLabelText('新しいパスワード'), VALID_PASSWORD)
      await userEvent.type(screen.getByLabelText('新しいパスワード（確認）'), VALID_PASSWORD)
      expect(button).toBeDisabled()

      await userEvent.type(screen.getByLabelText('確認コード'), VALID_CODE)
      expect(button).toBeEnabled()
    })

    it.each([
      ['確認コードが6桁でない', { code: '12345' }, CODE_INVALID_MESSAGE],
      ['確認と違う', { confirmPassword: 'NewPass124' }, '新しいパスワードが一致しません'],
      [
        '記号を含む',
        { password: 'NewPass123!' },
        'パスワードは8〜20文字で、数字・小文字・大文字をそれぞれ1文字以上含め、記号は使用できません',
      ],
    ])('Spec#163 - 入力に誤りがあれば送らない（%s）', async (_name, input, message) => {
      await renderCodeSent()

      await submit(input)

      expect(toast.error).toHaveBeenCalledWith(message)
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it.each([
      ['確認コードが無効', 400, { code: 'PASSWORD_CODE_INVALID' }, CODE_INVALID_MESSAGE],
      ['すでに設定済み', 409, { code: 'PASSWORD_ALREADY_SET' }, 'パスワードはすでに設定されています'],
      ['サーバーの故障', 500, { code: 'INTERNAL_ERROR' }, 'パスワードの設定に失敗しました'],
    ])('Spec#163 - 設定できなければ理由を出し、ログインは保つ（%s）', async (_name, status, body, message) => {
      await renderCodeSent()
      respondOnce(status, body)

      await submit()

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
      expect(defaultProps.onPasswordSet).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'パスワードを設定する' })).toBeEnabled()
    })

    it('Spec#163 - 電波がないときも、設定に失敗したことを出す', async () => {
      await renderCodeSent()
      mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))

      await submit()

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('パスワードの設定に失敗しました'))
    })

    it('Spec#163 - 混雑しているとき（429）は、待つ時間を出す', async () => {
      await renderCodeSent()
      respondOnce(429, { code: 'RATE_LIMIT_EXCEEDED' }, { 'Retry-After': '30' })

      await submit()

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('30'))
    })

    it('Spec#163 - コードを送り直すと、使えなくなった前のコードを欄から消し、パスワードは残す', async () => {
      await renderCodeSent()
      respondOnce(200)
      await userEvent.type(screen.getByLabelText('確認コード'), '111111')
      await userEvent.type(screen.getByLabelText('新しいパスワード'), VALID_PASSWORD)

      await userEvent.click(screen.getByRole('button', { name: 'コードをもう一度送る' }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('確認コードをもう一度送りました'))
      expect(mockFetch.mock.calls[0][0]).toBe('/api/v1/auth/oauth2/password-code')
      expect(screen.getByLabelText('確認コード')).toHaveValue('')
      expect(screen.getByLabelText('新しいパスワード')).toHaveValue(VALID_PASSWORD)
    })

    it('Spec#163 - 送り直せなかったときは理由を出し、入力した確認コードを残す', async () => {
      await renderCodeSent()
      respondOnce(500, { code: 'INTERNAL_ERROR' })
      await userEvent.type(screen.getByLabelText('確認コード'), VALID_CODE)

      await userEvent.click(screen.getByRole('button', { name: 'コードをもう一度送る' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('確認コードを送れませんでした'))
      expect(toast.success).not.toHaveBeenCalled()
      expect(screen.getByLabelText('確認コード')).toHaveValue(VALID_CODE)
    })
  })
})
