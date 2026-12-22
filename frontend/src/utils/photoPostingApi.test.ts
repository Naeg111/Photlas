import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ApiError } from './apiClient'
import {
  createPhoto,
  fetchPhotoStatuses,
  fetchPostQuota,
  getPhotoUploadUrl,
  type CreatePhotoRequest,
} from './photoPostingApi'

/**
 * Spec#162: 投稿画面が使う API（アップロード URL の発行・投稿・残り枚数・審査の状態）
 */

const CREATE_REQUEST: CreatePhotoRequest = {
  s3ObjectKey: 'uploads/1/a.jpg',
  takenAt: '2025-11-11T14:30:00',
  latitude: 35,
  longitude: 139,
  categories: ['夜景'],
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

describe('photoPostingApi', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(localStorage.getItem).mockImplementation((key) => (key === 'auth_token' ? 'fake-token' : null))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.mocked(localStorage.getItem).mockReset()
  })

  function lastCall() {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    return { url, init, headers: new Headers(init.headers) }
  }

  it.each([
    ['アップロード URL の発行', () => getPhotoUploadUrl({ extension: 'jpg', contentType: 'image/jpeg' }), '/photos/upload-url'],
    ['投稿', () => createPhoto(CREATE_REQUEST), '/photos'],
  ])('%s は、ログインのトークンを付けて POST する', async (_label, call, path) => {
    fetchMock.mockResolvedValue(jsonResponse(200, { objectKey: 'key' }))

    await expect(call()).resolves.toEqual({ objectKey: 'key' })

    const { url, init, headers } = lastCall()
    expect(url.endsWith(path)).toBe(true)
    expect(init.method).toBe('POST')
    expect(headers.get('Authorization')).toBe('Bearer fake-token')
    expect(headers.get('Content-Type')).toBe('application/json')
  })

  it.each([
    ['アップロード URL の発行', () => getPhotoUploadUrl({ extension: 'jpg', contentType: 'image/jpeg' }), 'UPLOAD_URL_QUOTA_EXCEEDED'],
    ['投稿', () => createPhoto(CREATE_REQUEST), 'POST_QUOTA_EXCEEDED'],
  ])('%s が断られたら、エラーコードと待ち時間を読み取る', async (_label, call, code) => {
    fetchMock.mockResolvedValue(jsonResponse(429, { code }, { 'Retry-After': '7200' }))

    const error = await call().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 429, code, retryAfterSeconds: 7200 })
  })

  it('途中で止められるよう、中断の合図を渡す', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}))
    const { signal } = new AbortController()

    await createPhoto(CREATE_REQUEST, { signal })

    expect(lastCall().init.signal).toBe(signal)
  })

  it('残り枚数を、ログインのトークンを付けて取る', async () => {
    const quota = { postLimit: 100, postsRemaining: 63, retryAfterSeconds: null }
    fetchMock.mockResolvedValue(jsonResponse(200, quota))

    await expect(fetchPostQuota()).resolves.toEqual(quota)

    const { url, headers } = lastCall()
    expect(url.endsWith('/users/me/post-quota')).toBe(true)
    expect(headers.get('Authorization')).toBe('Bearer fake-token')
  })

  it('審査の状態を、写真の ID をまとめて渡して取る', async () => {
    const statuses = [{ photoId: 1, moderationStatus: 1002 }]
    fetchMock.mockResolvedValue(jsonResponse(200, statuses))

    await expect(fetchPhotoStatuses([1, 2, 3])).resolves.toEqual(statuses)

    const { url, headers } = lastCall()
    expect(url.endsWith('/photos/statuses?ids=1,2,3')).toBe(true)
    expect(headers.get('Authorization')).toBe('Bearer fake-token')
  })
})
