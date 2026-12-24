import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OAUTH_LOGIN_TOAST_FLAG_KEY } from '../config/app'
import { isNativeApp } from '../utils/nativeApp'
import { useCompleteLogin } from './useCompleteLogin'

const { mockLogin, mockLogout } = vi.hoisted(() => ({ mockLogin: vi.fn(), mockLogout: vi.fn() }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ login: mockLogin, logout: mockLogout }) }))
vi.mock('../utils/nativeApp', () => ({ isNativeApp: vi.fn() }))

/** Spec#163: 通行証を受け取ったあとの、ログインの仕上げのテスト */
describe('useCompleteLogin', () => {
  const user = { userId: 7, username: 'taro', email: 'taro@example.com', role: 101, language: 'ko' }
  const mockFetch = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = mockFetch
    vi.mocked(isNativeApp).mockReturnValue(true)
  })

  const complete = (options?: { showsLoginToast: boolean }) =>
    renderHook(() => useCompleteLogin()).result.current('access-1', options)

  it('Spec#163 - ユーザー情報を取って、ログインした状態にする', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ ...user, snsLinks: [], hasPassword: false })))

    await complete()

    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toMatch(/\/api\/v1\/users\/me$/)
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer access-1')
    expect(mockLogin).toHaveBeenCalledWith(user, 'access-1', true)
    expect(sessionStorage.setItem).not.toHaveBeenCalled()
  })

  it('Spec#163 - 「ログインしました」を出すときは、ログインの前に目印を付ける', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify(user)))

    await complete({ showsLoginToast: true })

    expect(sessionStorage.setItem).toHaveBeenCalledWith(OAUTH_LOGIN_TOAST_FLAG_KEY, '1')
    expect(vi.mocked(sessionStorage.setItem).mock.invocationCallOrder[0])
      .toBeLessThan(mockLogin.mock.invocationCallOrder[0])
  })

  it.each([
    ['サーバーのエラー', () => Promise.resolve(new Response('', { status: 500 }))],
    ['電波なし', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('Spec#163 - ユーザー情報を取れなければ、ネイティブ側に残ったログインも消す（%s）', async (_name, respond) => {
    mockFetch.mockImplementation(respond)

    await expect(complete({ showsLoginToast: true })).rejects.toThrow()

    expect(mockLogout).toHaveBeenCalledOnce()
    expect(mockLogin).not.toHaveBeenCalled()
    expect(sessionStorage.setItem).not.toHaveBeenCalled()
  })

  it('Spec#163 - Web では、失敗しても今のログインの保存先に触らない', async () => {
    vi.mocked(isNativeApp).mockReturnValue(false)
    mockFetch.mockResolvedValue(new Response('', { status: 500 }))

    await expect(complete()).rejects.toThrow()

    expect(mockLogout).not.toHaveBeenCalled()
  })
})
