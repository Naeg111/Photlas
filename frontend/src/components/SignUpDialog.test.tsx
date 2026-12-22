import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { SignUpDialog } from './SignUpDialog'
import i18n from '../i18n'
import { PLATFORM_TWITTER } from '../utils/codeConstants'

/**
 * SignUpDialog コンポーネントのテスト
 * Spec#26: 認証機能のモーダルベース移行
 */

// sonner (toast) のモック
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}))

// ProfileImageCropperのモック: レンダリング時にonCropCompleteを自動で呼び出す
vi.mock('./ProfileImageCropper', () => ({
  default: ({ onCropComplete }: { onCropComplete: (blob: Blob) => void }) => {
    // トリミング完了を即座にシミュレート
    setTimeout(() => {
      onCropComplete(new Blob(['cropped'], { type: 'image/jpeg' }))
    }, 0)
    return <div data-testid="cropper-modal">Cropper Mock</div>
  },
}))

// fetch APIのモック
const mockFetch = vi.fn()
global.fetch = mockFetch

// URL.createObjectURLのモック
global.URL.createObjectURL = vi.fn(() => 'blob:http://localhost/test-image')
global.URL.revokeObjectURL = vi.fn()

describe('SignUpDialog', () => {
  const defaultProps = {
    open: true,
    onOpenChange: vi.fn(),
    onShowTerms: vi.fn(),
    onShowPrivacyPolicy: vi.fn(),
    onShowLogin: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('UI Elements - UI要素', () => {
    it('renders dialog when open prop is true', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(screen.getByText('アカウントを新規登録')).toBeInTheDocument()
    })

    it('does not render dialog when open prop is false', () => {
      render(<SignUpDialog {...defaultProps} open={false} />)

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('renders profile image upload section', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByText('プロフィール画像（任意）')).toBeInTheDocument()
      expect(screen.getByText('画像を選択')).toBeInTheDocument()
    })

    it('renders display name input field', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByLabelText(/表示名/)).toBeInTheDocument()
    })

    it('renders email input field', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByLabelText(/メールアドレス/)).toBeInTheDocument()
    })

    it('renders password input field with toggle', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByLabelText(/^パスワード（必須）/)).toBeInTheDocument()
    })

    it('renders password confirmation input field with toggle', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByLabelText(/パスワード（確認用・必須）/)).toBeInTheDocument()
    })

    it('パスワード入力の maxLength 属性が 20 である', () => {
      render(<SignUpDialog {...defaultProps} />)
      const passwordInput = screen.getByLabelText(/^パスワード（必須）/)
      expect(passwordInput).toHaveAttribute('maxLength', '20')
    })

    it('パスワード（確認用）入力の maxLength 属性が 20 である', () => {
      render(<SignUpDialog {...defaultProps} />)
      const confirmInput = screen.getByLabelText(/パスワード（確認用・必須）/)
      expect(confirmInput).toHaveAttribute('maxLength', '20')
    })

    it('renders SNS links section', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByText('SNSリンク（任意）')).toBeInTheDocument()
    })

    it('renders terms of service section with checkbox', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByRole('link', { name: '利用規約' })).toBeInTheDocument()
      // Spec#104: プライバシーポリシーのチェックボックスも追加されたため、両方の「に同意する」が存在する
      expect(screen.getAllByText('に同意する').length).toBeGreaterThanOrEqual(1)
      expect(screen.getByRole('link', { name: 'プライバシーポリシー' })).toBeInTheDocument()
    })

    it('renders cancel button', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByRole('button', { name: '戻る' })).toBeInTheDocument()
    })

    it('renders register button', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByRole('button', { name: '登録する' })).toBeInTheDocument()
    })

    it('renders OAuth signup notice with link to login', () => {
      render(<SignUpDialog {...defaultProps} />)

      // 「Google、LINEアカウントで登録される方は こちら」リンク
      expect(screen.getByText(/Google、LINEアカウントで登録される方は/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'こちら' })).toBeInTheDocument()
    })

    it('renders terms link in checkbox label', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByRole('link', { name: '利用規約' })).toBeInTheDocument()
    })
  })

  describe('Password Strength Indicator - パスワード強度インジケーター', () => {
    it('shows "弱" when password is less than 8 characters', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Abc1234')

      expect(screen.getByText('弱')).toBeInTheDocument()
    })

    it('shows "中" when password has some requirements met', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Abcd1234')

      expect(screen.getByText('中')).toBeInTheDocument()
    })

    it('shows "強" when password is 12+ chars with all requirements', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Abcdefgh1234')

      expect(screen.getByText('強')).toBeInTheDocument()
    })
  })

  describe('Validation - バリデーション', () => {
    it('disables register button when display name is empty', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      // 表示名以外のフィールドを埋める
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))

      // 登録ボタンがdisabledであることを確認
      expect(screen.getByRole('button', { name: '登録する' })).toBeDisabled()
    })

    it('disables register button when email is empty', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))

      // 登録ボタンがdisabledであることを確認
      expect(screen.getByRole('button', { name: '登録する' })).toBeDisabled()
    })

    it.each([
      ['invalid-email', '@なし'],
      ['@', '@のみ'],
      ['user@', 'ドメインなし'],
      ['@example.com', 'ローカル部なし'],
      ['user@example', 'ドットなしドメイン'],
      ['user @example.com', 'スペース含み'],
      ['user@@example.com', '@が複数'],
    ])('shows error when email format is invalid (%s - %s)', async (invalidEmail) => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), invalidEmail)
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(screen.getByText('正しいメールアドレスの形式で入力してください')).toBeInTheDocument()
    })

    it('shows error when password is less than 8 characters', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Pass1')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Pass1')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(screen.getByText('パスワードは8文字以上20文字以内で入力してください')).toBeInTheDocument()
    })

    it('20 文字を超えるパスワードはブラウザ側で 20 文字に切り詰められる（maxLength 属性の効果）', async () => {
      // maxLength={20} を入力に付与したため、ブラウザが 21 文字目以降の入力を物理的に拒否する。
      // 旧来の「21 文字を入力するとフロント JS バリデーションでエラー表示」テストは、
      // この物理ガードによって 21 文字以上が入力できなくなったため、別の検証に置き換える。
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      const passwordInput = screen.getByLabelText(/^パスワード（必須）/) as HTMLInputElement
      await user.type(passwordInput, 'Password123456789012345') // 23 文字

      // maxLength=20 によって 20 文字までしか入力されない
      expect(passwordInput.value).toHaveLength(20)
      expect(passwordInput.value).toBe('Password123456789012')
    })

    it('shows error when password does not contain number', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'PasswordAbc')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'PasswordAbc')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(screen.getByText('パスワードには数字を1文字以上含めてください')).toBeInTheDocument()
    })

    it('shows error when password does not contain lowercase', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'PASSWORD123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'PASSWORD123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(screen.getByText('パスワードにはローマ字小文字を1文字以上含めてください')).toBeInTheDocument()
    })

    it('shows error when password does not contain uppercase', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(screen.getByText('パスワードにはローマ字大文字を1文字以上含めてください')).toBeInTheDocument()
    })

    it('shows error when password contains special characters', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password@123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password@123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(screen.getByText('パスワードに記号を含めることはできません')).toBeInTheDocument()
    })

    it('shows error when password confirmation does not match', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password456')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(screen.getByText('パスワードが一致しません')).toBeInTheDocument()
    })

    it('disables register button when terms are not agreed', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      // 利用規約に同意しない

      // 登録ボタンがdisabledであることを確認
      expect(screen.getByRole('button', { name: '登録する' })).toBeDisabled()
    })

    it('Spec#93 追加対応: 英語の設定では、メールアドレスの入力エラーが英語で表示される', async () => {
      await i18n.changeLanguage('en')
      try {
        const user = userEvent.setup()
        render(<SignUpDialog {...defaultProps} />)

        await user.type(screen.getByLabelText(/^Display Name/), 'testuser')
        await user.type(screen.getByLabelText(/^Email/), 'invalid-email')
        await user.type(screen.getByLabelText(/^Password \(required\)/), 'Password123')
        await user.type(screen.getByLabelText(/^Confirm Password/), 'Password123')
        await user.click(screen.getByRole('checkbox', { name: /Terms of Service/ }))
        await user.click(screen.getByRole('checkbox', { name: /Privacy Policy/ }))
        await user.click(screen.getByRole('checkbox', { name: /13 years/ }))
        await user.click(screen.getByRole('button', { name: 'Sign Up' }))

        expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument()
        expect(screen.queryByText('正しいメールアドレスの形式で入力してください')).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })
  })

  describe('API Integration - API連携', () => {
    it('Spec#93 - 今の表示言語（手動で選んだ言語）を language として登録 API に送る', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1, username: 'テストユーザー', email: 'test@example.com' }, token: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      try {
        render(<SignUpDialog {...defaultProps} />)

        await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
        await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
        await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
        await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
        await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
        await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
        await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))

        // 入力後に言語スイッチで韓国語へ切り替えてから登録する
        await act(async () => {
          await i18n.changeLanguage('ko')
        })
        await user.click(screen.getByRole('button', { name: i18n.t('auth.register') }))

        await waitFor(() => {
          expect(mockFetch).toHaveBeenCalledWith(
            expect.stringContaining('/auth/register'),
            expect.objectContaining({ body: expect.stringContaining('"language":"ko"') })
          )
        })
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('calls register API with form data on submit', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 1, username: 'テストユーザー', email: 'test@example.com' },
            token: 'test-jwt-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/auth/register'),
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({
              username: 'テストユーザー',
              email: 'test@example.com',
              password: 'Password123',
              // Spec#109: 利用規約・プライバシー・年齢確認の同意フィールド
              agreedToTerms: true,
              agreedToPrivacy: true,
              ageConfirmed: true,
              language: 'ja',
            }),
          })
        )
      })
    })

    it('shows toast and closes dialog on successful registration', async () => {
      const { toast } = await import('sonner')
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1 }, token: 'test-jwt-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(toast).toHaveBeenCalledWith('確認メールを送信しました。メール内のリンクをクリックして認証を完了してください。', { duration: 8000 })
        expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      })
    })

    it('uploads profile image after successful registration', async () => {
      const user = userEvent.setup()
      // 1) Registration API response
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 1, username: 'テストユーザー', email: 'test@example.com' },
            token: 'test-jwt-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 2) Presigned URL response
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          uploadUrl: 'https://s3.example.com/upload',
          objectKey: 'profile-images/1/test.png',
        }),
      })
      // 3) S3 upload response
      mockFetch.mockResolvedValueOnce({ ok: true })
      // 4) Register S3 key response
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ profileImageUrl: 'https://cdn.example.com/profile-images/1/test.png' }),
      })

      render(<SignUpDialog {...defaultProps} />)

      // プロフィール画像を選択（クロッパーモックが自動でトリミング完了する）
      const file = new File(['test'], 'test.png', { type: 'image/png' })
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(fileInput, file)

      // クロッパーモックのsetTimeoutが完了するのを待つ
      await waitFor(() => {
        expect(screen.getByAltText('')).toBeInTheDocument()
      }, { timeout: 1000 }).catch(() => {
        // プレビュー画像がない場合も続行
      })

      // フォームを入力して送信
      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        // Presigned URL取得にJWTトークンが使われていること
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/users/me/profile-image/presigned-url'),
          expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({
              Authorization: 'Bearer test-jwt-token',
            }),
          })
        )
        // S3キー登録が呼ばれていること
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/users/me/profile-image'),
          expect.objectContaining({
            method: 'PUT',
            headers: expect.objectContaining({
              Authorization: 'Bearer test-jwt-token',
            }),
          })
        )
      })

      // Spec#100 / Spec#124 - S3 PUT に必要なヘッダが揃っていること
      // 呼び出し順: 1) registration POST, 2) presigned-url POST, 3) S3 PUT, 4) profile-image PUT
      const s3PutCall = mockFetch.mock.calls[2]
      expect(s3PutCall[0]).toBe('https://s3.example.com/upload')
      const s3PutInit = s3PutCall[1] as RequestInit
      expect(s3PutInit.method).toBe('PUT')
      const s3PutHeaders = s3PutInit.headers as Record<string, string>
      // Spec#100: presigned URL の署名と整合させるため必須
      expect(s3PutHeaders['x-amz-tagging']).toBe('status=pending')
      // Spec#124: 同上、署名対象に含まれているため必須
      expect(s3PutHeaders['Cache-Control']).toBe('public, max-age=31536000, immutable')
      // Spec#162: 上書きを禁止する条件。同上、署名対象に含まれているため必須
      expect(s3PutHeaders['If-None-Match']).toBe('*')
    })

    it('Spec#162 - 審査で隔離された画像は、登録は成功したまま、設定できない理由を知らせる', async () => {
      const { toast } = await import('sonner')
      const user = userEvent.setup()
      mockFetch
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ user: { id: 1 }, token: 'test-jwt-token' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ uploadUrl: 'https://s3.example.com/upload', objectKey: 'profile-images/1/test.png' })
          )
        )
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'UPLOAD_QUARANTINED' }), { status: 400 }))

      render(<SignUpDialog {...defaultProps} />)
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(fileInput, new File(['test'], 'test.png', { type: 'image/png' }))
      await waitFor(() => {
        expect(screen.getByAltText('')).toBeInTheDocument()
      }, { timeout: 1000 }).catch(() => {
        // プレビュー画像がない場合も続行
      })
      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          'この画像はコンテンツポリシーに違反している可能性があるため、プロフィール画像に設定できません。'
        )
        expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      })
    })

    it('registration succeeds even if profile image upload fails', async () => {
      const { toast } = await import('sonner')
      const user = userEvent.setup()
      // 1) Registration API response
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 1, username: 'テストユーザー', email: 'test@example.com' },
            token: 'test-jwt-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 2) Presigned URL request fails
      mockFetch.mockResolvedValueOnce({ ok: false, status: 500 })

      render(<SignUpDialog {...defaultProps} />)

      // プロフィール画像を選択（クロッパーモックが自動でトリミング完了する）
      const file = new File(['test'], 'test.png', { type: 'image/png' })
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      await user.upload(fileInput, file)

      // クロッパーモックのsetTimeoutが完了するのを待つ
      await waitFor(() => {
        expect(screen.getByAltText('')).toBeInTheDocument()
      }, { timeout: 1000 }).catch(() => {
        // プレビュー画像がない場合も続行
      })

      // フォームを入力して送信
      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      // 画像アップロードが失敗しても登録自体は成功する
      await waitFor(() => {
        expect(toast).toHaveBeenCalledWith('確認メールを送信しました。メール内のリンクをクリックして認証を完了してください。', { duration: 8000 })
        expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      })
    })

    it('shows error when email is already in use (409)', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response('', { status: 409 })
      )

      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'existing@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(screen.getByText('このメールアドレスは既に登録されています')).toBeInTheDocument()
      })
    })

    // Spec#93: 409 のうち退会処理中のメールアドレスは code で見分け、表示言語の文言を出す
    const pendingDeletionError = () =>
      new Response(
        JSON.stringify({
          code: 'EMAIL_PENDING_DELETION',
          message: 'このメールアドレスは退会処理中のため、現在ご利用いただけません（サーバー）',
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      )

    it('Spec#93 - 登録済みのメールアドレス（409 EMAIL_ALREADY_IN_USE）は code から文言を出す', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 'EMAIL_ALREADY_IN_USE', message: 'このメールアドレスは既に登録されています（サーバー）' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'existing@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(await screen.findByText('このメールアドレスはすでに使用されています')).toBeInTheDocument()
      expect(screen.queryByText(/（サーバー）/)).not.toBeInTheDocument()
    })

    it('Spec#93 - 退会処理中のメールアドレス（409 EMAIL_PENDING_DELETION）は専用のメッセージを出す', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(pendingDeletionError())

      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'deleting@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      expect(
        await screen.findByText('このメールアドレスは退会処理中のため、現在ご利用いただけません')
      ).toBeInTheDocument()
      expect(screen.queryByText('このメールアドレスは既に登録されています')).not.toBeInTheDocument()
    })

    it('Spec#93 - 英語の設定では退会処理中のメッセージが英語で表示される', async () => {
      mockFetch.mockResolvedValueOnce(pendingDeletionError())
      await i18n.changeLanguage('en')
      try {
        const user = userEvent.setup()
        render(<SignUpDialog {...defaultProps} />)

        await user.type(screen.getByLabelText(/^Display Name/), 'testuser')
        await user.type(screen.getByLabelText(/^Email/), 'deleting@example.com')
        await user.type(screen.getByLabelText(/^Password \(required\)/), 'Password123')
        await user.type(screen.getByLabelText(/^Confirm Password/), 'Password123')
        await user.click(screen.getByRole('checkbox', { name: /Terms of Service/ }))
        await user.click(screen.getByRole('checkbox', { name: /Privacy Policy/ }))
        await user.click(screen.getByRole('checkbox', { name: /13 years/ }))
        await user.click(screen.getByRole('button', { name: 'Sign Up' }))

        expect(
          await screen.findByText(
            'This email address belongs to an account that is being deleted, so it cannot be used right now.'
          )
        ).toBeInTheDocument()
        expect(screen.queryByText(/退会処理中/)).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('shows generic error when registration fails', async () => {
      const user = userEvent.setup()
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(screen.getByText('登録に失敗しました。再度お試しください。')).toBeInTheDocument()
      })
    })
  })

  describe('Spec#109 - 年齢確認チェックボックス', () => {
    it('年齢確認チェックボックス（13歳以上）が表示される', () => {
      render(<SignUpDialog {...defaultProps} />)

      expect(screen.getByRole('checkbox', { name: /13歳以上/ })).toBeInTheDocument()
    })

    it('年齢確認チェックボックスが未チェックでは登録ボタンが無効化される', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      // 規約・プライバシーはチェックするが、年齢確認は意図的にクリックしない
      const termsCheckbox = screen.getByRole('checkbox', { name: /利用規約/ })
      await user.click(termsCheckbox)
      const privacyCheckbox = screen.getByRole('checkbox', { name: /プライバシーポリシー/ })
      await user.click(privacyCheckbox)

      expect(screen.getByRole('button', { name: '登録する' })).toBeDisabled()
    })

    it('3 つすべてチェックすると登録ボタンが有効化される', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))

      expect(screen.getByRole('button', { name: '登録する' })).toBeEnabled()
    })

    it('register API リクエストボディに 3 つの同意フィールドが含まれる', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 1, username: 'テストユーザー', email: 'test@example.com' },
            token: 'test-jwt-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<SignUpDialog {...defaultProps} />)

      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/auth/register'),
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({
              username: 'テストユーザー',
              email: 'test@example.com',
              password: 'Password123',
              agreedToTerms: true,
              agreedToPrivacy: true,
              ageConfirmed: true,
              language: 'ja',
            }),
          })
        )
      })
    })
  })

  describe('Dialog Transitions - ダイアログ遷移', () => {
    it('calls onShowLogin when OAuth signup notice link is clicked', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.click(screen.getByRole('button', { name: 'こちら' }))

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      expect(defaultProps.onShowLogin).toHaveBeenCalled()
    })

    it('calls onShowTerms when terms link is clicked', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.click(screen.getByRole('link', { name: '利用規約' }))

      expect(defaultProps.onShowTerms).toHaveBeenCalled()
    })

    it('closes dialog when cancel button is clicked', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.click(screen.getByRole('button', { name: '戻る' }))

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  describe('SNS Links - SNSリンク', () => {
    it('renders SNS link add button', () => {
      render(<SignUpDialog {...defaultProps} />)

      // SNSリンク追加ボタンがある
      expect(screen.getByRole('button', { name: 'SNSリンクを追加' })).toBeInTheDocument()
    })

    it('opens SNS link edit dialog when add button is clicked', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      // SNSリンク追加ボタンをクリック
      await user.click(screen.getByRole('button', { name: 'SNSリンクを追加' }))

      // Spec#102: 固定3行UI（Instagram/Threads/X）が表示される
      await waitFor(() => {
        expect(screen.getByTestId('sns-link-edit-dialog')).toBeInTheDocument()
      })
      expect(screen.getByTestId('sns-url-input-instagram')).toBeInTheDocument()
      expect(screen.getByTestId('sns-url-input-threads')).toBeInTheDocument()
      expect(screen.getByTestId('sns-url-input-x')).toBeInTheDocument()
    })

    it('sends SNS links to server after successful registration', async () => {
      const user = userEvent.setup()
      // 1) Registration API response
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 1, username: 'テストユーザー', email: 'test@example.com' },
            token: 'test-jwt-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 2) SNS links API response
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ snsLinks: [] }),
      })

      render(<SignUpDialog {...defaultProps} />)

      // SNSリンク編集ダイアログを開いてリンクを入力
      await user.click(screen.getByRole('button', { name: 'SNSリンクを追加' }))

      await waitFor(() => {
        expect(screen.getByTestId('sns-link-edit-dialog')).toBeInTheDocument()
      })

      // X 欄に URL を入力
      const urlInput = screen.getByTestId('sns-url-input-x')
      await user.type(urlInput, 'https://x.com/testuser')

      // ダイアログ内の保存ボタンをクリック
      await user.click(screen.getByRole('button', { name: '保存' }))

      // ダイアログが閉じるのを待つ
      await waitFor(() => {
        expect(screen.queryByTestId('sns-link-edit-dialog')).not.toBeInTheDocument()
      })

      // フォームを入力して送信
      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        // SNSリンクAPIが呼ばれていること
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/users/me/sns-links'),
          expect.objectContaining({
            method: 'PUT',
            headers: expect.objectContaining({
              Authorization: 'Bearer test-jwt-token',
            }),
            body: JSON.stringify({
              snsLinks: [{ platform: PLATFORM_TWITTER, url: 'https://x.com/testuser' }],
            }),
          })
        )
      })
    })

    it('does not send empty SNS links to server', async () => {
      const { toast } = await import('sonner')
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: { id: 1, username: 'テストユーザー', email: 'test@example.com' },
            token: 'test-jwt-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

      render(<SignUpDialog {...defaultProps} />)

      // SNSリンクは入力しない（空のまま）

      // フォームを入力して送信
      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(toast).toHaveBeenCalledWith('確認メールを送信しました。メール内のリンクをクリックして認証を完了してください。', { duration: 8000 })
      })

      // SNSリンクAPIが呼ばれていないこと
      const snsCalls = mockFetch.mock.calls.filter(
        (call) => typeof call[0] === 'string' && call[0].includes('/sns-links')
      )
      expect(snsCalls).toHaveLength(0)
    })
  })

  // ============================================================
  // 利用規約表示の改善
  // ============================================================

  describe('利用規約表示', () => {
    it('利用規約の冒頭テキストがダイアログ内に表示されない', () => {
      render(<SignUpDialog {...defaultProps} />)

      // 利用規約の全文表示リンクがない（冒頭表示がない）
      expect(screen.queryByText('利用規約の全文を表示')).not.toBeInTheDocument()
    })

    it('利用規約のチェックボックスラベルにリンクが含まれる', () => {
      render(<SignUpDialog {...defaultProps} />)

      // 「利用規約」がリンクとして存在する
      expect(screen.getByRole('link', { name: '利用規約' })).toBeInTheDocument()
    })
  })

  // Spec#96 PR2a: 429 レート制限ハンドリング（パターンA: フォーム送信系）
  describe('Rate Limit (429) - レート制限', () => {
    const fillRequiredFields = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      // Spec#109: 年齢確認も同時にチェック
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
    }

    it('登録で429を受信したらレート制限メッセージをインライン表示する', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response('Too many requests', {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Retry-After': '60' },
        })
      )

      render(<SignUpDialog {...defaultProps} />)
      await fillRequiredFields(user)
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(
          screen.getByText('リクエストが多すぎます。60 秒後に再度お試しください。')
        ).toBeInTheDocument()
      })
    })

    it('登録で429を受信したら登録ボタンがクールダウン表示で無効化される', async () => {
      const user = userEvent.setup()
      mockFetch.mockResolvedValueOnce(
        new Response('Too many requests', {
          status: 429,
          headers: { 'Retry-After': '60' },
        })
      )

      render(<SignUpDialog {...defaultProps} />)
      await fillRequiredFields(user)
      await user.click(screen.getByRole('button', { name: '登録する' }))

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

      render(<SignUpDialog {...defaultProps} />)
      await fillRequiredFields(user)
      await user.click(screen.getByRole('button', { name: '登録する' }))

      await waitFor(() => {
        expect(
          screen.getByText('リクエストが多すぎます。60 秒後に再度お試しください。')
        ).toBeInTheDocument()
      })
    })
  })

  // ---------- Phase 8e: OAuth ボタン削除 + onBack props ----------

  describe('Phase 8e/8r-2 - OAuth ボタン削除 + 「戻る」で Method Dialog に戻る', () => {
    it('OAuthButtons（SNS登録ボタン）が表示されない', () => {
      render(<SignUpDialog {...defaultProps} />)
      expect(screen.queryByRole('button', { name: 'Google で新規登録' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'LINE で新規登録' })).not.toBeInTheDocument()
    })

    it('OAuth の「または」区切り線も表示されない', () => {
      render(<SignUpDialog {...defaultProps} />)
      expect(screen.queryByText('または')).not.toBeInTheDocument()
    })

    it('onBack prop があるとき、戻るボタンクリックで onBack が呼ばれる', async () => {
      const user = userEvent.setup()
      const onBack = vi.fn()
      render(<SignUpDialog {...defaultProps} onBack={onBack} />)

      await user.click(screen.getByRole('button', { name: '戻る' }))

      expect(onBack).toHaveBeenCalled()
      // onBack 優先時は onOpenChange(false) は呼ばない（親で dialog 切替を制御）
      expect(defaultProps.onOpenChange).not.toHaveBeenCalledWith(false)
    })

    it('onBack prop が無いとき（既存挙動）は従来通り onOpenChange(false) が呼ばれる', async () => {
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await user.click(screen.getByRole('button', { name: '戻る' }))

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  describe('Spec#118 - 登録壁経由の登録成功イベント', () => {
    let mockGtag: ReturnType<typeof vi.fn>

    beforeEach(() => {
      mockGtag = vi.fn()
      vi.stubGlobal('gtag', mockGtag)
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    async function fillRequiredFieldsAndSubmit(user: ReturnType<typeof userEvent.setup>) {
      await user.type(screen.getByLabelText(/表示名/), 'テストユーザー')
      await user.type(screen.getByLabelText(/メールアドレス/), 'test@example.com')
      await user.type(screen.getByLabelText(/^パスワード（必須）/), 'Password123')
      await user.type(screen.getByLabelText(/パスワード（確認用・必須）/), 'Password123')
      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '登録する' }))
    }

    it('Spec#118 - triggeredFromWall=true で登録成功時に registration_wall_signup_success が送信される', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1 }, token: 'test-jwt-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} triggeredFromWall />)

      await fillRequiredFieldsAndSubmit(user)

      await waitFor(() => {
        expect(mockGtag).toHaveBeenCalledWith('event', 'registration_wall_signup_success')
      })
    })

    it('Spec#118 - triggeredFromWall=false（既定）なら登録成功でも壁の success イベントは送信されない', async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: 1 }, token: 'test-jwt-token' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      const user = userEvent.setup()
      render(<SignUpDialog {...defaultProps} />)

      await fillRequiredFieldsAndSubmit(user)

      await waitFor(() => {
        expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
      })
      expect(mockGtag).not.toHaveBeenCalledWith('event', 'registration_wall_signup_success')
    })
  })
})
