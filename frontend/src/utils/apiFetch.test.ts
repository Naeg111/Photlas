import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from './apiFetch'
import { MAINTENANCE_DETECTED_EVENT } from './maintenance'
import { isNativeApp } from './nativeApp'

vi.mock('./nativeApp', () => ({ isNativeApp: vi.fn(() => true) }))

/** Spec#163: API への通信の共通の処理（メンテナンス中の検知）のテスト */
describe('apiFetch', () => {
  const mockFetch = vi.fn<typeof fetch>()
  const handleMaintenance = vi.fn()

  beforeEach(() => {
    mockFetch.mockReset()
    handleMaintenance.mockReset()
    vi.mocked(isNativeApp).mockReturnValue(true)
    vi.stubGlobal('fetch', mockFetch)
    window.addEventListener(MAINTENANCE_DETECTED_EVENT, handleMaintenance)
  })

  afterEach(() => {
    window.removeEventListener(MAINTENANCE_DETECTED_EVENT, handleMaintenance)
    vi.unstubAllGlobals()
  })

  const respond = (status: number, body: string) => mockFetch.mockResolvedValue(new Response(body, { status }))

  it('Spec#163 - 渡された内容をそのまま送り、応答を返す', async () => {
    respond(200, '{"ok":true}')

    const response = await apiFetch('/api/v1/spots', { method: 'GET' })

    expect(mockFetch).toHaveBeenCalledWith('/api/v1/spots', { method: 'GET' })
    await expect(response.json()).resolves.toEqual({ ok: true })
  })

  it('Spec#163 - メンテナンス中の 503 なら知らせ、本文は呼び出し元も読める', async () => {
    respond(503, '{"code":"MAINTENANCE"}')

    const response = await apiFetch('/api/v1/spots')

    expect(handleMaintenance).toHaveBeenCalledTimes(1)
    await expect(response.json()).resolves.toEqual({ code: 'MAINTENANCE' })
  })

  it.each([
    ['故障の 503（HTML）', 503, '<html></html>'],
    ['ほかのコードの 503', 503, '{"code":"INTERNAL_ERROR"}'],
    ['503 以外', 500, '{"code":"MAINTENANCE"}'],
  ])('Spec#163 - メンテナンス中でなければ知らせない（%s）', async (_name, status, body) => {
    respond(status, body)

    await apiFetch('/api/v1/spots')

    expect(handleMaintenance).not.toHaveBeenCalled()
  })

  it('Spec#163 - Web では知らせない', async () => {
    vi.mocked(isNativeApp).mockReturnValue(false)
    respond(503, '{"code":"MAINTENANCE"}')

    await apiFetch('/api/v1/spots')

    expect(handleMaintenance).not.toHaveBeenCalled()
  })
})
