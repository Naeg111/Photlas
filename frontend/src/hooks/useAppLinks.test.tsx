import type { URLOpenListenerEvent } from '@capacitor/app'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finishLoginInApp } from '../native/appSocialLogin'
import { PhotlasAuth } from '../native/photlasAuth'
import { getAppPlatform, isNativeApp } from '../utils/nativeApp'
import { useAppLinks } from './useAppLinks'
import { useLeaveGuard } from './useLeaveGuard'

const { auth, listeners, removeListener, completeLogin } = vi.hoisted(() => ({
  auth: { isRestoring: false },
  listeners: [] as ((event: URLOpenListenerEvent) => void)[],
  removeListener: vi.fn(),
  completeLogin: vi.fn(),
}))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (_name: string, listener: (event: URLOpenListenerEvent) => void) => {
      listeners.push(listener)
      return { remove: removeListener }
    }),
  },
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('../utils/nativeApp', () => ({ isNativeApp: vi.fn(), getAppPlatform: vi.fn() }))
vi.mock('../native/appSocialLogin', () => ({ finishLoginInApp: vi.fn() }))
vi.mock('../native/photlasAuth', () => ({
  PhotlasAuth: { addListener: vi.fn(async () => ({ remove: removeListener })) },
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('./useCompleteLogin', () => ({ useCompleteLogin: () => completeLogin }))

/** Spec#163: OS から渡されたリンクを、アプリの中で開く処理のテスト */
describe('useAppLinks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listeners.length = 0
    auth.isRestoring = false
    vi.mocked(isNativeApp).mockReturnValue(true)
    vi.mocked(getAppPlatform).mockReturnValue('ios')
  })

  const renderAppLinks = (firstPath = '/about') => renderHook(() => {
    useAppLinks()
    return { ...useLocation(), navigationType: useNavigationType() }
  }, {
    wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[firstPath]}>{children}</MemoryRouter>,
  })
  const openUrl = (url: string) => act(async () => listeners.forEach(listener => listener({ url })))

  const CALLBACK_URL = 'https://photlas.jp/app/auth/callback?code=abc'

  it('Spec#163 - 一覧にあるリンクは、同じ画面へ移る', async () => {
    const { result } = renderAppLinks()

    await openUrl('https://photlas.jp/verify-email?token=abc')

    expect(result.current.pathname + result.current.search).toBe('/verify-email?token=abc')
  })

  it.each([
    ['地図の画面で写真を開いたときは', '/', '/photo-viewer/12', 'REPLACE'],
    ['地図の画面でほかの画面を開いたときは', '/', '/reset-password', 'PUSH'],
    ['ほかの画面で写真を開いたときは', '/about', '/photo-viewer/12', 'PUSH'],
  ])('Spec#163 - %s、閉じたあとの「戻る」が空振りしない履歴にする', async (_name, firstPath, path, navigationType) => {
    // 写真を閉じると、その履歴は地図の画面に変わる。地図の画面に重ねて増やすと、同じ画面が2つ並ぶ
    const { result } = renderAppLinks(firstPath)

    await openUrl(`https://photlas.jp${path}`)

    expect(result.current).toMatchObject({ pathname: path, navigationType })
  })

  it('Spec#163 - 一覧にないリンクでは、画面を変えない', async () => {
    const { result } = renderAppLinks()

    await openUrl('https://evil.example/verify-email?token=abc')

    expect(result.current.pathname).toBe('/about')
  })

  it('Spec#163 - 途中の入力がある画面が出ているときは、確かめてから移る', async () => {
    const guard = vi.fn()
    renderHook(() => useLeaveGuard(guard))
    const { result } = renderAppLinks()

    await openUrl('https://photlas.jp/photo-viewer/12')
    expect(result.current.pathname).toBe('/about')

    act(() => guard.mock.calls[0][0]())
    expect(result.current.pathname).toBe('/photo-viewer/12')
  })

  it('Spec#163 - ログインの戻り先なら、ログインを終える', async () => {
    vi.mocked(finishLoginInApp).mockResolvedValue({ status: 'loggedIn', accessToken: 'access-1' })
    const { result } = renderAppLinks()

    await openUrl(CALLBACK_URL)

    expect(finishLoginInApp).toHaveBeenCalledWith(CALLBACK_URL)
    expect(completeLogin).toHaveBeenCalledWith('access-1', { showsLoginToast: true })
    expect(result.current.pathname).toBe('/about')
  })

  it('Spec#163 - 連携の確認が必要なら、確認の画面を出すために地図の画面へ移る', async () => {
    vi.mocked(finishLoginInApp).mockResolvedValue({
      status: 'linkRequired', linkConfirmationToken: 'link-1', provider: 'LINE',
    })
    const { result } = renderAppLinks()

    await openUrl(CALLBACK_URL)

    expect(result.current).toMatchObject({
      pathname: '/', state: { linkConfirmationToken: 'link-1', provider: 'LINE' },
    })
    expect(completeLogin).not.toHaveBeenCalled()
  })

  it.each([
    ['自分が始めていないログイン', () => vi.mocked(finishLoginInApp).mockRejectedValue(new Error('incomplete'))],
    ['ユーザー情報を取れない', () => {
      vi.mocked(finishLoginInApp).mockResolvedValue({ status: 'loggedIn', accessToken: 'access-1' })
      completeLogin.mockRejectedValueOnce(new Error('500'))
    }],
  ])('Spec#163 - ログインを終えられなければ、お知らせを出す（%s）', async (_name, prepare) => {
    prepare()
    renderAppLinks()

    await openUrl(CALLBACK_URL)

    expect(toast.error).toHaveBeenCalledWith('ログインを完了できませんでした。もう一度お試しください。')
  })

  it('Spec#163 - OS のログイン画面でも受け取っている戻り先なら、何も出さない', async () => {
    vi.mocked(finishLoginInApp).mockResolvedValue(null)
    const { result } = renderAppLinks()

    await openUrl(CALLBACK_URL)

    expect(completeLogin).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(result.current.pathname).toBe('/about')
  })

  it('Spec#163 - ログインの画面を出している間にアプリが閉じられたら、開き直したあとに届く戻り先でログインを終える', async () => {
    const loginReturnUrl = 'photlas://app/auth/callback?code=abc'
    vi.mocked(getAppPlatform).mockReturnValue('android')
    vi.mocked(finishLoginInApp).mockResolvedValue({ status: 'loggedIn', accessToken: 'access-1' })
    renderAppLinks()

    const [eventName, notifyReturned] = vi.mocked(PhotlasAuth.addListener).mock.calls[0]
    await act(async () => notifyReturned({ url: loginReturnUrl }))

    expect(eventName).toBe('loginReturned')
    expect(finishLoginInApp).toHaveBeenCalledWith(loginReturnUrl)
    expect(completeLogin).toHaveBeenCalledWith('access-1', { showsLoginToast: true })
  })

  it('Spec#163 - 画面を閉じたら、受け取りをやめる', async () => {
    vi.mocked(getAppPlatform).mockReturnValue('android')
    const { unmount } = renderAppLinks()

    await act(async () => unmount())

    expect(removeListener).toHaveBeenCalledTimes(2)
  })

  it('Spec#163 - 起動した直後は、前のログインを確かめ終わってから受け取る', () => {
    auth.isRestoring = true
    const { rerender } = renderAppLinks()
    expect(listeners).toHaveLength(0)

    auth.isRestoring = false
    rerender()
    expect(listeners).toHaveLength(1)
  })

  it('Spec#163 - Web では受け取らない（ブラウザがそのまま開く）', () => {
    vi.mocked(isNativeApp).mockReturnValue(false)

    renderAppLinks()

    expect(listeners).toHaveLength(0)
  })
})
