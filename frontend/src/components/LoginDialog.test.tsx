import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { LoginDialog } from './LoginDialog'

/**
 * LoginDialog コンポーネントのテスト
 * Spec#26: 認証機能のモーダルベース移行
 */

// AuthContextのモック
const mockLogin = vi.fn()
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    login: mockLogin,
    isAuthenticated: false,
  }),
}))

// sonner (toast) のモック
vi.mock('sonner', () => ({
  toast: vi.fn(),
}))

// fetch APIのモック
const mockFetch = vi.fn()
global.fetch = mockFetch

describe('LoginDialog', () => {
  const defaultProps = {
    open: true,
    onOpenChange: vi.fn(),
    onShowSignUp: vi.fn(),
    onShowPasswordReset: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('UI Elements - UI要素', () => {
    it('renders dialog when open prop is true', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    })

    it('does not render dialog when open prop is false', () => {
      render(<LoginDialog {...defaultProps} open={false} />)

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('renders email input field', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByLabelText('メールアドレス')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('example@photlas.com')).toBeInTheDocument()
    })

    it('renders password input field with toggle button', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByLabelText('パスワード')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('パスワードを入力')).toBeInTheDocument()
      // パスワード表示/非表示ボタン
      expect(screen.getByRole('button', { name: /パスワードを表示|パスワードを非表示/ })).toBeInTheDocument()
    })

    it('renders remember me checkbox', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByLabelText('ログイン状態を保持する')).toBeInTheDocument()
    })

    it('Spec#5 - 「ログイン状態を保持する」は最初はチェックされていない', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByLabelText('ログイン状態を保持する')).not.toBeChecked()
    })

    it('Spec#5 - チェックを入れて閉じ、もう一度開くと「ログイン状態を保持する」は外れている', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<LoginDialog {...defaultProps} />)

      await user.click(screen.getByLabelText('ログイン状態を保持する'))
      expect(screen.getByLabelText('ログイン状態を保持する')).toBeChecked()

      rerender(<LoginDialog {...defaultProps} open={false} />)
      rerender(<LoginDialog {...defaultProps} open />)

      expect(screen.getByLabelText('ログイン状態を保持する')).not.toBeChecked()
    })

    it('renders login button', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByRole('button', { name: 'ログイン' })).toBeInTheDocument()
    })

    it('renders forgot password link', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByText('パスワードをお忘れですか？')).toBeInTheDocument()
    })

    it('renders sign up link', () => {
      render(<LoginDialog {...defaultProps} />)

      expect(screen.getByText('新規登録')).toBeInTheDocument()
    })
  })

  describe('Password Toggle - パスワード表示切替', () => {
    it('toggles password visibility when eye button is clicked', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      const passwordInput = screen.getByLabelText('パスワード')
      expect(passwordInput).toHaveAttribute('type', 'password')

      const toggleButton = screen.getByRole('button', { name: /パスワードを表示/ })
      await user.click(toggleButton)

      expect(passwordInput).toHaveAttribute('type', 'text')
    })
  })

  describe('Password Max Length - パスワード上限文字数', () => {
    it('パスワード入力の maxLength 属性が 20 である', () => {
      render(<LoginDialog {...defaultProps} />)
      const passwordInput = screen.getByLabelText('パスワード')
      expect(passwordInput).toHaveAttribute('maxLength', '20')
    })
  })

  describe('Validation - バリデーション', () => {
    it('shows error when submitting with empty fields', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      const loginButton = screen.getByRole('button', { name: 'ログイン' })
      await user.click(loginButton)

      expect(screen.getByText('メールアドレスとパスワードを入力してください')).toBeInTheDocument()
    })

    it('shows error when only email is entered', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      expect(screen.getByText('メールアドレスとパスワードを入力してください')).toBeInTheDocument()
    })

    it('shows error when only password is entered', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('パスワード'), 'password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      expect(screen.getByText('メールアドレスとパスワードを入力してください')).toBeInTheDocument()
    })
  })

  describe('API Integration - API連携', () => {
    it('calls login API with email and password on submit', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1, email: 'test@example.com', username: 'testuser', role: 'user' }, token: 'test-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/auth/login'),
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ email: 'test@example.com', password: 'Password123' }),
          })
        )
      })
    })

    it('calls AuthContext login and shows toast on successful login', async () => {
      const { toast } = await import('sonner')
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1, email: 'test@example.com', username: 'testuser', role: 'user' }, token: 'test-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(mockLogin).toHaveBeenCalledWith(
          { userId: 1, email: 'test@example.com', username: 'testuser', role: 'user' },
          'test-token',
          false // 「ログイン状態を保持する」は最初はチェックされていない（Spec#5）
        )
        expect(toast).toHaveBeenCalledWith('ログインしました')
        expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      })
    })

    it('Spec#93 - ログインレスポンスの language（DB の言語設定）を AuthContext の login に渡す', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 1, email: 'test@example.com', username: 'testuser', role: 'user', language: 'ko' },
            token: 'test-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(mockLogin).toHaveBeenCalledWith(
          expect.objectContaining({ userId: 1, language: 'ko' }),
          'test-token',
          false // チェックボックスは操作していないので、初期値（チェックなし）のまま
        )
      })
    })

    it('passes rememberMe=true when checkbox is checked', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1, email: 'test@example.com', username: 'testuser', role: 'user' }, token: 'test-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      // 最初はチェックされていないので、クリックでチェックを入れる
      await user.click(screen.getByLabelText('ログイン状態を保持する'))
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(mockLogin).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          true // rememberMe is true (checked)
        )
      })
    })

    it('shows error message when login fails with 401', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response('', { status: 401 })
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'WrongPassword123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(screen.getByText('メールアドレスまたはパスワードが正しくありません')).toBeInTheDocument()
      })
    })

    it('shows email not verified error and resend button when 403', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'EMAIL_NOT_VERIFIED',
            message: 'メールアドレスが認証されていません。認証メール内のリンクをクリックしてください。',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(screen.getByText('メールアドレスが認証されていません。認証メール内のリンクをクリックしてください。')).toBeInTheDocument()
        expect(screen.getByText('認証メールを再送信する')).toBeInTheDocument()
      })
    })

    it('resends verification email when resend button is clicked', async () => {
      const { toast } = await import('sonner')
      const user = userEvent.setup()
      // 1) Login response: email not verified
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'EMAIL_NOT_VERIFIED',
            message: 'メールアドレスが認証されていません。認証メール内のリンクをクリックしてください。',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(screen.getByText('認証メールを再送信する')).toBeInTheDocument()
      })

      // 2) Resend verification response
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }))

      await user.click(screen.getByText('認証メールを再送信する'))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/auth/resend-verification'),
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ email: 'test@example.com' }),
          })
        )
      })
      await waitFor(() => {
        expect(toast).toHaveBeenCalledWith('認証メールを再送信しました。メールをご確認ください。')
      })
    })

    it('shows error message when network error occurs', async () => {
      const user = userEvent.setup()
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(screen.getByText('ログインに失敗しました')).toBeInTheDocument()
      })
    })

    it('shows loading state during API call', async () => {
      const user = userEvent.setup()
      let resolvePromise: (value: Response) => void
      mockFetch.mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolvePromise = resolve
        })
      )

      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      // ローディング中はボタンが無効化される
      expect(screen.getByRole('button', { name: 'ログイン' })).toBeDisabled()

      // API完了
      resolvePromise!(
        new Response(
          JSON.stringify({ user: { id: 1, email: 'test@example.com', username: 'testuser' }, token: 'test-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })
  })

  describe('Spec#163 - Enter キーでの送信', () => {
    const submitByEnter = async () => {
      render(<LoginDialog {...defaultProps} />)
      await userEvent.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await userEvent.type(screen.getByLabelText('パスワード'), 'Password123{Enter}')
    }

    it('Spec#163 - 答えを待っている間にもう一度押しても、ログインを重ねて送らない', async () => {
      mockFetch.mockReturnValueOnce(new Promise(() => {}))
      await submitByEnter()

      await userEvent.type(screen.getByLabelText('パスワード'), '{Enter}')
      await userEvent.type(screen.getByLabelText('メールアドレス'), '{Enter}')

      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('Spec#163 - 混雑（429）の待ち時間の間は送らない', async () => {
      mockFetch.mockResolvedValueOnce(new Response('{}', {
        status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
      }))
      await submitByEnter()
      expect(await screen.findByRole('button', { name: /送信（あと 30 秒）/ })).toBeDisabled()

      await userEvent.type(screen.getByLabelText('パスワード'), '{Enter}')

      expect(mockFetch).toHaveBeenCalledTimes(1)
    })
  })

  describe('Dialog Transitions - ダイアログ遷移', () => {
    it('calls onShowSignUp when sign up link is clicked', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      await user.click(screen.getByText('新規登録'))

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      expect(defaultProps.onShowSignUp).toHaveBeenCalled()
    })

    it('calls onShowPasswordReset when forgot password link is clicked', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      await user.click(screen.getByText('パスワードをお忘れですか？'))

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      expect(defaultProps.onShowPasswordReset).toHaveBeenCalled()
    })
  })

  // Spec#54: アカウント停止テスト
  describe('アカウント停止', () => {
    it('永久停止アカウントのログイン時にエラーメッセージが表示される', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 'ACCOUNT_SUSPENDED', message: 'アカウントが停止されています' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )

      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'suspended@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(screen.getByText('アカウントが停止されています。詳しくはお問い合わせください。')).toBeInTheDocument()
      })
    })
  })

  describe('ヘッダー固定構造', () => {
    it('DialogContentがflex column構造で、ヘッダーとスクロール領域が分離されている', () => {
      render(<LoginDialog {...defaultProps} />)

      const dialogContent = document.querySelector('[data-slot="dialog-content"]')
      expect(dialogContent).toBeInTheDocument()
      // padding:0でflex column構造
      expect(dialogContent).toHaveStyle({ display: 'flex', flexDirection: 'column', padding: '0px' })
    })
  })

  // Spec#96 PR2a: 429 レート制限ハンドリング（パターンA: フォーム送信系）
  describe('Rate Limit (429) - レート制限', () => {
    it('ログインで429を受信したらレート制限メッセージをインラインで表示する', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response('Too many requests', {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Retry-After': '60' },
        })
      )

      render(<LoginDialog {...defaultProps} />)
      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(
          screen.getByText('リクエストが多すぎます。60 秒後に再度お試しください。')
        ).toBeInTheDocument()
      })
    })

    it('ログインで429を受信したらログインボタンがクールダウン表示で無効化される', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response('Too many requests', {
          status: 429,
          headers: { 'Retry-After': '60' },
        })
      )

      render(<LoginDialog {...defaultProps} />)
      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        const button = screen.getByRole('button', { name: /送信（あと 60 秒）/ })
        expect(button).toBeDisabled()
      })
    })

    it('Retry-Afterヘッダが欠落していてもデフォルト60秒でクールダウンする', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response('Too many requests', {
          status: 429,
        })
      )

      render(<LoginDialog {...defaultProps} />)
      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(
          screen.getByText('リクエストが多すぎます。60 秒後に再度お試しください。')
        ).toBeInTheDocument()
      })
    })

    it('認証メール再送で429を受信したら再送ボタンがクールダウン表示で無効化される', async () => {
      const user = userEvent.setup()
      // 1) 403 EMAIL_NOT_VERIFIED で再送リンクを出す
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'EMAIL_NOT_VERIFIED',
            message: 'メールアドレスが認証されていません。',
          }),
          {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )

      render(<LoginDialog {...defaultProps} />)
      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(screen.getByText('認証メールを再送信する')).toBeInTheDocument()
      })

      // 2) 再送で 429 を返す
      mockFetch.mockResolvedValueOnce(
        new Response('Too many requests', {
          status: 429,
          headers: { 'Retry-After': '60' },
        })
      )

      await user.click(screen.getByText('認証メールを再送信する'))

      await waitFor(() => {
        // 再送ボタンは cooldown 表示になる（「あと 60 秒」を含む）
        const resendButton = screen.getByRole('button', { name: /あと 60 秒/ })
        expect(resendButton).toBeDisabled()
      })
    })
  })

  // ---------- Phase 8d: SNS ボタンを通常ログインフォームの上部に移動 ----------

  describe('Phase 8d - SNS ボタン上部移動 + <hr> 区切り', () => {
    it('SNS ボタン (Google / LINE) がメール入力欄より前（上）に表示される', () => {
      render(<LoginDialog {...defaultProps} />)
      const googleBtn = screen.getByRole('button', { name: 'Google で続ける' })
      const lineBtn = screen.getByRole('button', { name: 'LINE で続ける' })
      const emailInput = screen.getByLabelText('メールアドレス')

      // DOM 上の表示順序: Google → LINE → メール入力欄
      const positions = [
        googleBtn.compareDocumentPosition(lineBtn),
        lineBtn.compareDocumentPosition(emailInput),
      ]
      // DOCUMENT_POSITION_FOLLOWING = 4 が含まれていれば順序 OK
      positions.forEach((pos) => {
        expect(pos & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      })
    })

    it('SNS ボタンとメール入力欄の間に <hr>（border-t border-gray-200）が存在する', () => {
      const { baseElement } = render(<LoginDialog {...defaultProps} />)
      const hr = baseElement.querySelector('hr')
      expect(hr).not.toBeNull()
      // クラス名の期待（border-t border-gray-200）
      expect(hr?.className).toMatch(/border-t/)
    })

    it('[Q4] OAuth 無効（env 未設定）でも SNS ボタンは表示され disabled 状態になる', () => {
      render(<LoginDialog {...defaultProps} />)
      const googleBtn = screen.getByRole('button', { name: 'Google で続ける' })
      const lineBtn = screen.getByRole('button', { name: 'LINE で続ける' })
      expect(googleBtn).toBeInTheDocument()
      expect(lineBtn).toBeInTheDocument()
      expect(googleBtn).toBeDisabled()
      expect(lineBtn).toBeDisabled()
    })

    it('OAuth の「または」区切り線は LoginDialog では表示されない（hideDivider）', () => {
      render(<LoginDialog {...defaultProps} />)
      expect(screen.queryByText('または')).not.toBeInTheDocument()
    })
  })

  describe('Spec#118 - 登録壁経由のログイン成功イベント', () => {
    let mockGtag: ReturnType<typeof vi.fn>

    beforeEach(() => {
      mockGtag = vi.fn()
      vi.stubGlobal('gtag', mockGtag)
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1, email: 'test@example.com', username: 'testuser', role: 'user' }, token: 'test-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('Spec#118 - triggeredFromWall=true でログイン成功時に registration_wall_login_success が送信される', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} triggeredFromWall />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(mockGtag).toHaveBeenCalledWith('event', 'registration_wall_login_success')
      })
    })

    it('Spec#118 - triggeredFromWall=false（既定）ならログイン成功でも壁の success イベントは送信されない', async () => {
      const user = userEvent.setup()
      render(<LoginDialog {...defaultProps} />)

      await user.type(screen.getByLabelText('メールアドレス'), 'test@example.com')
      await user.type(screen.getByLabelText('パスワード'), 'Password123')
      await user.click(screen.getByRole('button', { name: 'ログイン' }))

      await waitFor(() => {
        expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      })
      expect(mockGtag).not.toHaveBeenCalledWith('event', 'registration_wall_login_success')
    })
  })
})
