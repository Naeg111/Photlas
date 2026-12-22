import { beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { AccountSettingsDialog } from './AccountSettingsDialog'
import type { LoginMethods } from '../hooks/useLoginMethods'
import { setTestAuthToken } from '../test/authToken'

/**
 * Spec#163（3.13）: アカウント設定で、パスワードのない人にだけ設定の欄を出すことのテスト
 */
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { mockLogout, mockUseLoginMethods } = vi.hoisted(() => ({
  mockLogout: vi.fn(),
  mockUseLoginMethods: vi.fn<() => LoginMethods | null>(),
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ getAuthToken: () => 'test-token', logout: mockLogout }),
}))
vi.mock('../hooks/useLoginMethods', () => ({ useLoginMethods: mockUseLoginMethods }))

const APPLE_NOTE = /Apple でのログインは iOS アプリだけで使えます/

describe('AccountSettingsDialog - パスワードの設定', () => {
  const mockFetch = vi.fn()
  const handleOpenChange = vi.fn()
  const handleInitialPasswordSet = vi.fn()

  const renderDialog = (loginMethods: LoginMethods | null) => {
    mockUseLoginMethods.mockReturnValue(loginMethods)
    render(
      <MemoryRouter>
        <AccountSettingsDialog
          open
          onOpenChange={handleOpenChange}
          currentEmail="user@example.com"
          onInitialPasswordSet={handleInitialPasswordSet}
        />
      </MemoryRouter>
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockReset()
    global.fetch = mockFetch
    setTestAuthToken('test-token')
  })

  it('Spec#163 - パスワードのない人には、変更の代わりに設定の欄を出す', () => {
    renderDialog({ hasPassword: false, oauthProviders: ['GOOGLE'] })

    expect(screen.getByRole('heading', { name: 'パスワードの設定' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'パスワードの変更' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('ログインに使うメールアドレス')).toHaveValue('user@example.com')
    expect(screen.queryByText(APPLE_NOTE)).not.toBeInTheDocument()
  })

  it.each<[string, LoginMethods | null]>([
    ['パスワードがある', { hasPassword: true, oauthProviders: ['GOOGLE'] }],
    ['調べられなかった', null],
  ])('Spec#163 - 今までどおり変更の欄を出す（%s）', (_name, loginMethods) => {
    renderDialog(loginMethods)

    expect(screen.getByRole('heading', { name: 'パスワードの変更' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'パスワードの設定' })).not.toBeInTheDocument()
  })

  it('Spec#163 - つながっている SNS が Apple だけなら、Apple の説明を出す', () => {
    renderDialog({ hasPassword: false, oauthProviders: ['APPLE'] })

    expect(screen.getByText(APPLE_NOTE)).toBeInTheDocument()
  })

  it('Spec#163 - Google や LINE ともつながっていれば、Apple の説明を出さない', () => {
    renderDialog({ hasPassword: false, oauthProviders: ['APPLE', 'LINE'] })

    expect(screen.queryByText(APPLE_NOTE)).not.toBeInTheDocument()
  })

  it('Spec#163 - 設定できたらログアウトし、画面を閉じてログイン画面を開いてもらう', async () => {
    mockFetch.mockImplementation(async () => new Response(null, { status: 200 }))
    renderDialog({ hasPassword: false, oauthProviders: ['GOOGLE'] })

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '確認コードを送る' }))
    await user.type(await screen.findByLabelText('確認コード'), '123456')
    await user.type(screen.getByLabelText('新しいパスワード'), 'NewPass123')
    await user.type(screen.getByLabelText('新しいパスワード（確認）'), 'NewPass123')
    await user.click(screen.getByRole('button', { name: 'パスワードを設定する' }))

    await waitFor(() => expect(handleInitialPasswordSet).toHaveBeenCalledTimes(1))
    expect(toast.success).toHaveBeenCalledWith(
      'パスワードを設定しました。新しいパスワードでログインしてください',
      expect.anything()
    )
    expect(mockLogout).toHaveBeenCalledTimes(1)
    expect(handleOpenChange).toHaveBeenCalledWith(false)
  })
})
