import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import TermsAgreementDialog from './TermsAgreementDialog'
import { sentAuthorizations, setTestAuthToken } from '../test/authToken'

/**
 * TermsAgreementDialog コンポーネントのテスト
 * Spec#109 で年齢確認チェックボックス追加に伴い、新規作成。
 */

// sonner (toast) のモック
vi.mock('sonner', () => ({
  toast: vi.fn(),
}))

// useAuth のモック
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    logout: vi.fn(),
  }),
}))

// fetch APIのモック
const mockFetch = vi.fn()
global.fetch = mockFetch

describe('TermsAgreementDialog', () => {
  const defaultProps = {
    open: true,
    onAgreed: vi.fn(),
    onCancelled: vi.fn(),
    onShowTerms: vi.fn(),
    onShowPrivacyPolicy: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    setTestAuthToken('test-token')
  })

  describe('Spec#109 - 年齢確認チェックボックス', () => {
    it('年齢確認チェックボックス（13歳以上）が表示される', () => {
      render(<TermsAgreementDialog {...defaultProps} />)

      expect(screen.getByRole('checkbox', { name: /13歳以上/ })).toBeInTheDocument()
    })

    it('年齢確認チェックボックスが未チェックでは「利用を開始する」ボタンが無効化される', async () => {
      const user = userEvent.setup()
      render(<TermsAgreementDialog {...defaultProps} />)

      // 規約・プライバシーはチェックするが、年齢確認は意図的にクリックしない
      const termsCheckbox = screen.getByRole('checkbox', { name: /利用規約/ })
      await user.click(termsCheckbox)
      const privacyCheckbox = screen.getByRole('checkbox', { name: /プライバシーポリシー/ })
      await user.click(privacyCheckbox)

      expect(screen.getByRole('button', { name: '利用を開始する' })).toBeDisabled()
    })

    it('3 つすべてチェックすると「利用を開始する」ボタンが有効化される', async () => {
      const user = userEvent.setup()
      render(<TermsAgreementDialog {...defaultProps} />)

      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))

      expect(screen.getByRole('button', { name: '利用を開始する' })).toBeEnabled()
    })
  })

  describe('Spec#144 - 規約同意では「ログインしました」トーストを出さない', () => {
    it('「利用を開始する」押下で onAgreed は呼ぶが「ログインしました」トーストは出さない', async () => {
      const user = userEvent.setup()
      const onAgreed = vi.fn()
      mockFetch.mockResolvedValue({ ok: true, status: 204, json: () => Promise.resolve({}) })

      render(<TermsAgreementDialog {...defaultProps} onAgreed={onAgreed} />)

      await user.click(screen.getByRole('checkbox', { name: /利用規約/ }))
      await user.click(screen.getByRole('checkbox', { name: /プライバシーポリシー/ }))
      await user.click(screen.getByRole('checkbox', { name: /13歳以上/ }))
      await user.click(screen.getByRole('button', { name: '利用を開始する' }))

      // 同意完了コールバックは呼ばれる（発火責務は App.tsx の coordinator に移譲）
      await waitFor(() => expect(onAgreed).toHaveBeenCalled())
      expect(sentAuthorizations(mockFetch.mock.calls)).toEqual(['Bearer test-token'])
      // 「ログインしました」トーストはこのダイアログからは出さない
      expect(toast).not.toHaveBeenCalledWith('ログインしました')
    })
  })

  it.each(['利用を開始する', 'キャンセル'])('Spec#163 - 「%s」で閉じたあとに別の人がログインしたら、はじめから同意してもらう', async (buttonName) => {
    // アプリでは、ログインしてもページが読み込み直されない
    mockFetch.mockResolvedValue({ ok: true, status: 204 })
    const user = userEvent.setup()
    const { rerender } = render(<TermsAgreementDialog {...defaultProps} />)
    for (const checkbox of screen.getAllByRole('checkbox')) await user.click(checkbox)
    await user.click(screen.getByRole('button', { name: buttonName }))

    rerender(<TermsAgreementDialog {...defaultProps} open={false} />)
    rerender(<TermsAgreementDialog {...defaultProps} />)

    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox).not.toBeChecked()
      expect(checkbox).toBeEnabled()
    }
    expect(screen.getByRole('button', { name: 'キャンセル' })).toBeEnabled()
  })

  it('Spec#163 - 「キャンセル」押下で、通行証を付けて登録の取り消しを送る', async () => {
    const user = userEvent.setup()
    const onCancelled = vi.fn()
    mockFetch.mockResolvedValue({ ok: true, status: 204 })

    render(<TermsAgreementDialog {...defaultProps} onCancelled={onCancelled} />)
    await user.click(screen.getByRole('button', { name: 'キャンセル' }))

    await waitFor(() => expect(onCancelled).toHaveBeenCalled())
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/users/me/cancel-registration'),
      { method: 'DELETE', headers: { Authorization: 'Bearer test-token' } }
    )
  })
})
