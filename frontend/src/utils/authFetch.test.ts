import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { authFetch, LoginReplacedError, TokenRenewalUnavailableError } from './authFetch'
import { buildNativeAuth } from '../test/nativeAuth'
import { createAppAuthStorage, type RenewalResult } from './appAuthStorage'
import { setAuthStorage, webAuthStorage, type AuthStorage } from './authStorage'

/**
 * Spec#163: ログインが要る通信の共通の処理のテスト
 */
const URL = '/api/v1/users/me'
const HOUR_MS = 60 * 60 * 1000

function buildToken(name: string): string {
  return `${name}.${btoa(JSON.stringify({ iat: 1000, exp: 4600 }))}.signature`
}

const FIRST_TOKEN = buildToken('first')
const SECOND_TOKEN = buildToken('second')

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const expiredResponse = () => jsonResponse(401, { code: 'ACCESS_TOKEN_INVALID' })
const okResponse = () => jsonResponse(200, { userId: 1 })

describe('authFetch', () => {
  const mockFetch = vi.fn<typeof fetch>()

  /** 送った順に、付けた通行証を返す */
  const sentTokens = () =>
    mockFetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('Authorization'))

  beforeEach(() => {
    mockFetch.mockReset()
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    setAuthStorage(webAuthStorage)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  describe('Web', () => {
    const useWebToken = (token: string | null) => {
      setAuthStorage({ ...webAuthStorage, getToken: () => token })
    }

    it('Spec#163 - 通行証を付け、渡された内容はそのまま送る', async () => {
      useWebToken('web-token')
      mockFetch.mockResolvedValue(okResponse())

      await authFetch(URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{"language":"ja"}',
      })

      expect(mockFetch).toHaveBeenCalledWith(URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer web-token' },
        body: '{"language":"ja"}',
      })
    })

    it('Spec#163 - Headers で渡されたヘッダーにも通行証を足し、元の Headers は変えない', async () => {
      useWebToken('web-token')
      mockFetch.mockResolvedValue(okResponse())
      const headers = new Headers({ 'Content-Type': 'application/json' })

      await authFetch(URL, { headers })

      const sent = new Headers(mockFetch.mock.calls[0][1]?.headers)
      expect(sent.get('Content-Type')).toBe('application/json')
      expect(sent.get('Authorization')).toBe('Bearer web-token')
      expect(headers.has('Authorization')).toBe(false)
    })

    it('Spec#163 - ログインしていなければ、通行証を付けずに送る', async () => {
      useWebToken(null)
      mockFetch.mockResolvedValue(okResponse())

      await authFetch(URL)

      expect(sentTokens()).toEqual([null])
    })

    it('Spec#163 - 通行証が切れていても取り直さず、401 をそのまま返す', async () => {
      useWebToken('web-token')
      mockFetch.mockResolvedValue(expiredResponse())

      const response = await authFetch(URL)

      expect(response.status).toBe(401)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })
  })

  describe('アプリ', () => {
    const requestRenewal = vi.fn<() => Promise<RenewalResult>>()
    let storage: AuthStorage

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date', 'performance'] })
      requestRenewal.mockReset()
      requestRenewal.mockResolvedValue({ status: 'renewed', accessToken: SECOND_TOKEN })
      storage = createAppAuthStorage(buildNativeAuth({ renew: requestRenewal }))
      storage.save(FIRST_TOKEN, '{"userId":1}', true)
      setAuthStorage(storage)
    })

    it('Spec#163 - 期限が近づいていたら、先に取り直してから送る', async () => {
      vi.advanceTimersByTime(HOUR_MS)
      mockFetch.mockResolvedValue(okResponse())

      await authFetch(URL)

      expect(sentTokens()).toEqual([`Bearer ${SECOND_TOKEN}`])
    })

    it('Spec#163 - 先回りの取り直しができなくても、今の通行証で送る', async () => {
      vi.advanceTimersByTime(HOUR_MS)
      requestRenewal.mockResolvedValue({ status: 'unavailable' })
      mockFetch.mockResolvedValue(okResponse())

      const response = await authFetch(URL)

      expect(response.status).toBe(200)
      expect(sentTokens()).toEqual([`Bearer ${FIRST_TOKEN}`])
    })

    it('Spec#163 - 通行証が切れていたら、取り直して1回だけ同じ内容でやり直す', async () => {
      mockFetch.mockResolvedValueOnce(expiredResponse()).mockResolvedValueOnce(okResponse())

      const response = await authFetch(URL, { method: 'POST', body: '{"a":1}' })

      expect(response.status).toBe(200)
      expect(sentTokens()).toEqual([`Bearer ${FIRST_TOKEN}`, `Bearer ${SECOND_TOKEN}`])
      expect(mockFetch.mock.calls[1][1]).toMatchObject({ method: 'POST', body: '{"a":1}' })
    })

    it('Spec#163 - やり直しても切れていると言われたら、くり返さずに 401 を返す', async () => {
      mockFetch.mockImplementation(async () => expiredResponse())

      const response = await authFetch(URL)

      expect(response.status).toBe(401)
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(requestRenewal).toHaveBeenCalledTimes(1)
    })

    it('Spec#163 - 同時に切れた通信は、1回の取り直しで全部やり直す', async () => {
      mockFetch.mockImplementation(async (_url, init) => {
        const sent = new Headers(init?.headers).get('Authorization')
        return sent === `Bearer ${SECOND_TOKEN}` ? okResponse() : expiredResponse()
      })

      const responses = await Promise.all([authFetch(URL), authFetch(URL), authFetch(URL)])

      expect(responses.map(response => response.status)).toEqual([200, 200, 200])
      expect(requestRenewal).toHaveBeenCalledTimes(1)
    })

    it('Spec#163 - ほかの通信が取り直したあとに切れていると分かったら、新しい通行証でやり直すだけにする', async () => {
      mockFetch.mockImplementationOnce(async () => {
        await storage.getRenewableSession()?.renew()
        return expiredResponse()
      })
      mockFetch.mockResolvedValueOnce(okResponse())

      const response = await authFetch(URL)

      expect(response.status).toBe(200)
      expect(requestRenewal).toHaveBeenCalledTimes(1)
    })

    it('Spec#163 - パスワード違いなどの 401 では取り直さず、本文も読めるまま返す', async () => {
      mockFetch.mockResolvedValue(jsonResponse(401, { code: 'INVALID_CREDENTIALS' }))

      const response = await authFetch(URL)

      await expect(response.json()).resolves.toEqual({ code: 'INVALID_CREDENTIALS' })
      expect(requestRenewal).not.toHaveBeenCalled()
    })

    it('Spec#163 - 「無効」と言われたらログアウトし、元の 401 を本文も読めるまま返す', async () => {
      requestRenewal.mockResolvedValue({ status: 'invalid' })
      mockFetch.mockResolvedValue(expiredResponse())

      const response = await authFetch(URL)

      expect(response.status).toBe(401)
      await expect(response.json()).resolves.toEqual({ code: 'ACCESS_TOKEN_INVALID' })
      expect(storage.getToken()).toBeNull()
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('Spec#163 - 今は取り直せないときは、ログインを保ち、401 ではなく通信の失敗として知らせる', async () => {
      requestRenewal.mockResolvedValue({ status: 'unavailable' })
      mockFetch.mockResolvedValue(expiredResponse())

      await expect(authFetch(URL)).rejects.toBeInstanceOf(TokenRenewalUnavailableError)

      expect(storage.getToken()).toBe(FIRST_TOKEN)
    })

    it('Spec#163 - 取り直しを待つ間に画面が通信を中止したら、やり直さず中止として知らせ、ログインは保つ', async () => {
      const controller = new AbortController()
      // 本物の fetch と同じく、中止済みの signal を渡されたら送らずに AbortError にする
      mockFetch.mockImplementation(async (_url, init) => {
        init?.signal?.throwIfAborted()
        return expiredResponse()
      })
      requestRenewal.mockImplementation(async () => {
        controller.abort()
        return { status: 'renewed', accessToken: SECOND_TOKEN }
      })

      await expect(authFetch(URL, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
      expect(storage.getToken()).toBe(SECOND_TOKEN)
    })

    it('Spec#163 - 送っている間に別の人がログインしたら、前の人の操作をその人の通行証でやり直さない', async () => {
      mockFetch.mockImplementationOnce(async () => {
        storage.clear()
        storage.save(buildToken('other'), '{"userId":2}', true)
        return expiredResponse()
      })

      await expect(authFetch(URL, { method: 'DELETE' })).rejects.toBeInstanceOf(LoginReplacedError)

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(storage.getToken()).toBe(buildToken('other'))
    })

    it('Spec#163 - 取り直しを待つ間に別の人がログインしたら、画面がその人をログアウトさせないよう、401 を返さない', async () => {
      mockFetch.mockResolvedValue(expiredResponse())
      requestRenewal.mockImplementation(async () => {
        storage.clear()
        storage.save(buildToken('other'), '{"userId":2}', true)
        return { status: 'invalid' }
      })

      await expect(authFetch(URL)).rejects.toBeInstanceOf(LoginReplacedError)

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(storage.getToken()).toBe(buildToken('other'))
    })

    it('Spec#163 - ログインしていなければ、通行証を付けずに送る', async () => {
      storage.clear()
      mockFetch.mockResolvedValue(okResponse())

      await authFetch(URL)

      expect(sentTokens()).toEqual([null])
      expect(requestRenewal).not.toHaveBeenCalled()
    })
  })
})
