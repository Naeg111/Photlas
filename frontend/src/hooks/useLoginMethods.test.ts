import { beforeEach, describe, it, expect, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useLoginMethods } from './useLoginMethods'
import { sentAuthorizations, setTestAuthToken } from '../test/authToken'

/**
 * Spec#163: パスワードの有無と、つながっている SNS を調べるフックのテスト
 */
const mockFetch = vi.fn()

function respondWith(body: unknown, status = 200) {
  mockFetch.mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  )
}

describe('useLoginMethods', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    global.fetch = mockFetch
    setTestAuthToken('test-token')
  })

  it('Spec#163 - 自分の情報の API から、パスワードの有無と SNS を返す', async () => {
    respondWith({ userId: 1, hasPassword: false, oauthProviders: ['APPLE'] })

    const { result } = renderHook(() => useLoginMethods())

    expect(result.current).toBeNull()
    await waitFor(() => {
      expect(result.current).toEqual({ hasPassword: false, oauthProviders: ['APPLE'] })
    })
    expect(mockFetch.mock.calls[0][0]).toBe('/api/v1/users/me')
    expect(sentAuthorizations(mockFetch.mock.calls)).toEqual(['Bearer test-token'])
  })

  it.each([
    ['サーバーのエラー', () => respondWith({}, 500)],
    ['電波なし', () => mockFetch.mockRejectedValue(new TypeError('Failed to fetch'))],
    ['項目のない応答', () => respondWith({ userId: 1 })],
  ])('Spec#163 - 調べられなかったら null のままにする（%s）', async (_name, arrange) => {
    arrange()

    const { result } = renderHook(() => useLoginMethods())

    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(result.current).toBeNull()
  })
})
