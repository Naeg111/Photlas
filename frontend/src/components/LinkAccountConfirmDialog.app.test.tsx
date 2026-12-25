import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppNetworkError } from '../native/appAuth'
import { confirmLinkInApp } from '../native/appSocialLogin'
import LinkAccountConfirmDialog from './LinkAccountConfirmDialog'

vi.mock('../utils/nativeApp', () => ({ isNativeApp: () => true }))
vi.mock('../native/appSocialLogin', () => ({ confirmLinkInApp: vi.fn() }))

/** Spec#163: アプリでの連携の確認のテスト */
describe('LinkAccountConfirmDialog（アプリ）', () => {
  const mockFetch = vi.fn()
  const callbacks = { onClose: vi.fn(), onLinked: vi.fn() }

  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = mockFetch
  })

  const clickLink = async () => {
    render(<LinkAccountConfirmDialog open linkConfirmationToken="link-1" provider="APPLE" {...callbacks} />)
    await userEvent.click(screen.getByRole('button', { name: '連携する' }))
  }

  it('Spec#163 - 更新用トークンを画面側に渡さないよう、ネイティブ側に頼む', async () => {
    vi.mocked(confirmLinkInApp).mockResolvedValue('access-1')

    await clickLink()

    expect(confirmLinkInApp).toHaveBeenCalledWith('link-1')
    expect(mockFetch).not.toHaveBeenCalled()
    expect(callbacks.onLinked).toHaveBeenCalledWith('access-1')
    expect(callbacks.onClose).toHaveBeenCalled()
  })

  it('Spec#163 - Apple との連携だと分かるようにする', () => {
    render(<LinkAccountConfirmDialog open linkConfirmationToken="link-1" provider="APPLE" {...callbacks} />)

    expect(screen.getAllByText(/Appleと連携してログインしますか/)[0]).toBeInTheDocument()
  })

  it('Spec#163 - 電波がなければ、そのことを伝える', async () => {
    vi.mocked(confirmLinkInApp).mockRejectedValue(new AppNetworkError())

    await clickLink()

    expect(await screen.findByRole('alert'))
      .toHaveTextContent('通信できませんでした。電波の状態を確かめて、もう一度お試しください。')
    expect(callbacks.onLinked).not.toHaveBeenCalled()
  })
})
