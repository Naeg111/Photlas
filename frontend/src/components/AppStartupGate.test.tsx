import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppStartupGate } from './AppStartupGate'
import { MAINTENANCE_DETECTED_EVENT } from '../utils/maintenance'
import { getAppPlatform, isNativeApp } from '../utils/nativeApp'

vi.mock('../utils/nativeApp', () => ({ isNativeApp: vi.fn(), getAppPlatform: vi.fn() }))
vi.mock('../config/app', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config/app')>()),
  APP_STORE_URL: 'https://apps.apple.com/jp/app/photlas/id0000000000',
  GOOGLE_PLAY_URL: 'https://play.google.com/store/apps/details?id=jp.photlas.app',
}))

/** Spec#163: アプリの起動時の確認（最低バージョン・メンテナンス中・電波なし）のテスト */
describe('AppStartupGate', () => {
  const mockFetch = vi.fn<typeof fetch>()

  const respond = (status: number, body: unknown) =>
    mockFetch.mockImplementation(async () => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    }))
  const respondMinVersion = (iosMinVersion: string) =>
    respond(200, { iosMinVersion, androidMinVersion: '99.0.0' })
  const setOnline = (isOnline: boolean) =>
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(isOnline)

  const renderGate = async () => {
    render(<AppStartupGate><input aria-label="アプリの中身" /></AppStartupGate>)
    await act(async () => {})
  }
  const content = () => screen.queryByLabelText('アプリの中身')

  beforeEach(() => {
    mockFetch.mockReset()
    vi.mocked(isNativeApp).mockReturnValue(true)
    vi.mocked(getAppPlatform).mockReturnValue('ios')
    vi.stubGlobal('fetch', mockFetch)
    setOnline(true)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('Spec#163 - Web では確かめず、中身をそのまま出す', async () => {
    vi.mocked(isNativeApp).mockReturnValue(false)

    await renderGate()

    expect(content()).toBeInTheDocument()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  describe('最低バージョン', () => {
    it('Spec#163 - 最低バージョン以上なら、そのまま使える', async () => {
      respondMinVersion('0.0.0')

      await renderGate()

      expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining('/api/v1/app/version-requirements'), expect.anything())
      expect(content()).toBeInTheDocument()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('Spec#163 - 古い版なら、更新のお願いとストアへのリンクを出し、中身は出さない', async () => {
      respondMinVersion('99.0.0')

      await renderGate()

      expect(await screen.findByRole('alertdialog', { name: 'アップデートしてください' })).toBeInTheDocument()
      expect(screen.getByText('お使いのバージョンの Photlas は、使えなくなりました。App Store で最新版に更新してください。')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'App Store を開く' }))
        .toHaveAttribute('href', 'https://apps.apple.com/jp/app/photlas/id0000000000')
      expect(content()).not.toBeInTheDocument()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })

    it('Spec#163 - Android では、Google Play での更新をお願いする', async () => {
      vi.mocked(getAppPlatform).mockReturnValue('android')
      respondMinVersion('0.0.0')

      await renderGate()

      expect(await screen.findByText('お使いのバージョンの Photlas は、使えなくなりました。Google Play で最新版に更新してください。')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Google Play を開く' }))
        .toHaveAttribute('href', 'https://play.google.com/store/apps/details?id=jp.photlas.app')
    })

    it.each([
      ['故障（500）', () => respond(500, { code: 'INTERNAL_ERROR' })],
      ['通信の失敗', () => mockFetch.mockRejectedValue(new TypeError('Load failed'))],
      ['読めない内容', () => respond(200, null)],
    ])('Spec#163 - 最低バージョンが取れないときは、そのまま使える（%s）', async (_name, setUp) => {
      setUp()

      await renderGate()

      expect(content()).toBeInTheDocument()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })

  describe('メンテナンス中', () => {
    it('Spec#163 - 起動したときにメンテナンス中なら、その画面を出し、終わったら始める', async () => {
      respond(503, { code: 'MAINTENANCE' })
      await renderGate()

      expect(await screen.findByRole('alertdialog', { name: 'メンテナンス中です' })).toBeInTheDocument()
      expect(content()).not.toBeInTheDocument()

      respondMinVersion('0.0.0')
      await userEvent.click(screen.getByRole('button', { name: 'もう一度試す' }))

      await waitFor(() => expect(content()).toBeInTheDocument())
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('Spec#163 - まだ終わっていなければ、もう一度試しても画面を出したままにする', async () => {
      respond(503, { code: 'MAINTENANCE' })
      await renderGate()

      await userEvent.click(await screen.findByRole('button', { name: 'もう一度試す' }))

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('alertdialog', { name: 'メンテナンス中です' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'もう一度試す' })).toBeEnabled()
    })

    it('Spec#163 - 使っている途中でメンテナンスが始まったら上に重ね、入力した内容は残す', async () => {
      respondMinVersion('0.0.0')
      await renderGate()
      await userEvent.type(screen.getByLabelText('アプリの中身'), '入力の途中')

      act(() => { window.dispatchEvent(new Event(MAINTENANCE_DETECTED_EVENT)) })
      expect(screen.getByRole('alertdialog', { name: 'メンテナンス中です' })).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'もう一度試す' }))

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(content()).toHaveValue('入力の途中')
    })

    it('Spec#163 - もう一度試して通信できなければ、メンテナンス中の画面を残し、通信できなかったと知らせる', async () => {
      respond(503, { code: 'MAINTENANCE' })
      await renderGate()

      mockFetch.mockRejectedValue(new TypeError('Load failed'))
      await userEvent.click(await screen.findByRole('button', { name: 'もう一度試す' }))

      expect(await screen.findByText('通信できませんでした。電波の状態を確かめて、もう一度お試しください。')).toBeInTheDocument()
      expect(screen.getByRole('alertdialog', { name: 'メンテナンス中です' })).toBeInTheDocument()
    })
  })

  describe('電波がないとき', () => {
    const OFFLINE_MESSAGE = '通信できませんでした。電波の状態を確かめて、もう一度お試しください。'

    it('Spec#163 - 起動したときに電波がなければ知らせ、電波が戻ってから試すと始まる', async () => {
      setOnline(false)
      mockFetch.mockRejectedValue(new TypeError('Load failed'))
      await renderGate()

      expect(await screen.findByRole('alertdialog', { name: OFFLINE_MESSAGE })).toBeInTheDocument()
      expect(content()).not.toBeInTheDocument()

      setOnline(true)
      respondMinVersion('0.0.0')
      await userEvent.click(screen.getByRole('button', { name: 'もう一度試す' }))

      await waitFor(() => expect(content()).toBeInTheDocument())
    })
  })

  it.each([
    ['メンテナンス中', () => { respond(503, { code: 'MAINTENANCE' }) }],
    ['電波がない', () => { setOnline(false); mockFetch.mockRejectedValue(new TypeError('Load failed')) }],
  ])('Spec#163 - 続けて押しても、確認は1つずつしか行わない（%s）', async (_name, makeUnavailable) => {
    makeUnavailable()
    await renderGate()
    const retryButton = await screen.findByRole('button', { name: 'もう一度試す' })

    // 確認が重なると、先に始めた確認の古い結果が、あとから画面を書き換えるおそれがある
    mockFetch.mockClear()
    mockFetch.mockReturnValue(new Promise(() => {}))
    await userEvent.dblClick(retryButton)

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(retryButton).toBeDisabled()
  })
})
