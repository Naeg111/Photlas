import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../components/ui/alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog'
import { getAppPlatform } from '../utils/nativeApp'
import { useBackButton } from './useBackButton'
import { useBackHandler } from './useBackHandler'

type BackListener = () => void

const { listeners, minimizeApp, removeListener } = vi.hoisted(() => ({
  listeners: [] as BackListener[],
  minimizeApp: vi.fn(async () => {}),
  removeListener: vi.fn(),
}))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (_name: string, listener: BackListener) => {
      listeners.push(listener)
      return { remove: removeListener }
    }),
    minimizeApp,
  },
}))
vi.mock('../utils/nativeApp', () => ({ getAppPlatform: vi.fn(), isNativeApp: () => true }))

/** Spec#163: Android の「戻る」の働き方（SPEC-0163 の 3.12）のテスト */
describe('useBackButton', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listeners.length = 0
    window.history.replaceState(null, '', '/')
    vi.mocked(getAppPlatform).mockReturnValue('android')
  })

  const wrapper = ({ children }: { children?: ReactNode }) => <BrowserRouter>{children}</BrowserRouter>
  /** 地図の画面だけを開いているところ */
  const renderFirstPage = () => renderHook(() => {
    useBackButton()
    return { path: useLocation().pathname, navigate: useNavigate() }
  }, { wrapper })
  /** 地図の画面から、1つ進んだところ */
  const renderSecondPage = () => {
    const page = renderFirstPage()
    act(() => { page.result.current.navigate('/about') })
    return page
  }
  const pressBack = () => act(async () => listeners.forEach(listener => listener()))

  const renderDialog = (content: Partial<Parameters<typeof DialogContent>[0]> = {}) => {
    const handleOpenChange = vi.fn()
    render(
      <Dialog open onOpenChange={handleOpenChange}>
        <DialogContent {...content}>
          <DialogTitle>写真の詳細</DialogTitle>
          <DialogDescription>説明</DialogDescription>
        </DialogContent>
      </Dialog>,
    )
    return handleOpenChange
  }

  it('Spec#163 - ダイアログが開いていれば、それを閉じ、画面は変えない', async () => {
    const { result } = renderSecondPage()
    const handleOpenChange = renderDialog()

    await pressBack()

    expect(handleOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(result.current.path).toBe('/about')
    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it('Spec#163 - ダイアログが重なっていれば、手前の1つだけを閉じる', async () => {
    renderSecondPage()
    const handleOpenChange = renderDialog()
    const handleConfirmChange = vi.fn()
    render(
      <AlertDialog open onOpenChange={handleConfirmChange}>
        <AlertDialogContent>
          <AlertDialogTitle>破棄しますか？</AlertDialogTitle>
          <AlertDialogDescription>説明</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>,
    )

    await pressBack()

    expect(handleConfirmChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(handleOpenChange).not.toHaveBeenCalled()
  })

  it('Spec#163 - 閉じてはいけないダイアログでは、何もしない', async () => {
    // 利用規約の同意（TermsAgreementDialog）は、Escape キーで閉じないようにしている
    const { result } = renderSecondPage()
    const handleOpenChange = renderDialog({ onEscapeKeyDown: (event) => event.preventDefault() })

    await pressBack()

    expect(handleOpenChange).not.toHaveBeenCalled()
    expect(result.current.path).toBe('/about')
    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it('Spec#163 - ダイアログがなければ、前の画面に戻る', async () => {
    const { result } = renderSecondPage()

    await pressBack()

    await waitFor(() => expect(result.current.path).toBe('/'))
    expect(minimizeApp).not.toHaveBeenCalled()
  })

  it('Spec#163 - 最初の画面なら、アプリを裏に回す', async () => {
    const { result } = renderFirstPage()

    await pressBack()

    expect(minimizeApp).toHaveBeenCalledOnce()
    expect(result.current.path).toBe('/')
  })

  describe('「戻る」を受け持つ画面', () => {
    it('Spec#163 - ダイアログより先に、いちばん新しく出した画面が受け持つ', async () => {
      const [older, newer] = [vi.fn(), vi.fn()]
      renderSecondPage()
      const handleOpenChange = renderDialog()
      renderHook(() => useBackHandler(older))
      const { unmount } = renderHook(() => useBackHandler(newer))

      await pressBack()
      expect(newer).toHaveBeenCalledOnce()
      expect(older).not.toHaveBeenCalled()

      unmount()
      await pressBack()
      expect(older).toHaveBeenCalledOnce()
      expect(handleOpenChange).not.toHaveBeenCalled()
    })

    it('Spec#163 - 「戻る」を効かせない画面では、何もしない', async () => {
      const { result } = renderSecondPage()
      renderHook(() => useBackHandler(null))

      await pressBack()

      expect(result.current.path).toBe('/about')
      expect(minimizeApp).not.toHaveBeenCalled()
    })

    it('Spec#163 - 出していない間は受け持たない', async () => {
      const handler = vi.fn()
      renderFirstPage()
      const { rerender } = renderHook(({ isActive }) => useBackHandler(handler, isActive), { initialProps: { isActive: false } })

      await pressBack()
      expect(handler).not.toHaveBeenCalled()

      rerender({ isActive: true })
      await pressBack()
      expect(handler).toHaveBeenCalledOnce()
      expect(minimizeApp).toHaveBeenCalledOnce()
    })
  })

  it('Spec#163 - 画面を閉じたら、受け取りをやめる', async () => {
    const { unmount } = renderSecondPage()

    await act(async () => unmount())

    expect(removeListener).toHaveBeenCalledOnce()
  })

  it.each(['ios', 'web'])('Spec#163 - 「戻る」のない場所（%s）では受け取らない', (platform) => {
    vi.mocked(getAppPlatform).mockReturnValue(platform)

    renderFirstPage()

    expect(listeners).toHaveLength(0)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
