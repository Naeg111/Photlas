import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { INITIAL_SPOTS_SPLASH_TIMEOUT_MS } from './config/app'
import i18n from './i18n'
import { fakePlugin, recordingState, resetFakeRecording } from './test/fakeRecording'
import { buildNativeAuth } from './test/nativeAuth'
import { createAppAuthStorage, type NativeAuth } from './utils/appAuthStorage'
import { setAuthStorage, webAuthStorage } from './utils/authStorage'

/** Spec#164: 地図の画面から、位置の記録を使うときの App の動き。記録の画面そのものは RecordingFeature のテストで確かめる */

vi.mock('./native/photlasRecording', async () => (await import('./test/fakeRecording')).fakeRecordingModule)
vi.mock('./utils/nativeApp', () => ({ isNativeApp: () => true, getAppPlatform: () => 'ios' }))
vi.mock('@capacitor/app', () => ({ App: { addListener: async () => ({ remove: async () => {} }) } }))
vi.mock('motion/react', () => ({
  motion: { div: ({ children, ...props }: any) => <div {...props}>{children}</div> },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  Toaster: () => null,
}))
vi.mock('./components/MapView', () => ({
  default: function MapStub({ onMapReady }: { onMapReady?: () => void }) {
    // 地図の準備ができるまで、起動したときのロゴの画面が閉じない
    useEffect(() => onMapReady?.(), [onMapReady])
    return <div data-testid="map-stub" />
  },
}))
vi.mock('./components/PlaceSearchDialog', () => ({ PlaceSearchDialog: () => null }))

const track = {
  id: 1, startedAt: Date.UTC(2026, 11, 26, 9), timeZone: 'Asia/Tokyo', durationSeconds: 60, pointCount: 2,
  endReason: 'manual' as const,
}
const click = (name: string) => userEvent.click(screen.getByRole('button', { name, hidden: true }))

async function renderApp(nativeAuth: NativeAuth) {
  setAuthStorage(createAppAuthStorage(nativeAuth))
  render(<MemoryRouter><App /></MemoryRouter>)
  // 前のログインを確かめ終わるまで待つ
  await act(async () => {})
}

const loggedIn = () => buildNativeAuth({
  logout: vi.fn(async () => {}),
  renew: vi.fn(async () => ({ status: 'renewed' as const, accessToken: 'access-2' })),
  restore: vi.fn(async () => ({
    accessToken: 'access-1',
    userJson: JSON.stringify({ userId: 1, username: 'taro', email: 'taro@example.com', role: 0 }),
    isRenewed: true,
  })),
})

describe('Spec#164 - 地図の画面の、位置の記録', () => {
  beforeEach(async () => {
    resetFakeRecording()
    await i18n.changeLanguage('ja')
    global.fetch = vi.fn(async () => new Response(JSON.stringify([]), { status: 200 }))
  })

  afterEach(() => {
    cleanup()
    setAuthStorage(webAuthStorage)
  })

  it('記録を使えない環境（Web など）では、ボタンもメニューの項目も出ない', async () => {
    recordingState.isAvailable = false
    await renderApp(loggedIn())
    await click('メニュー')

    for (const name of ['位置を記録する', '位置の記録', '時刻合わせ用の QR コード']) {
      expect(screen.queryByRole('button', { name, hidden: true })).not.toBeInTheDocument()
    }
  })

  it('ログインしていなければ、記録を始めず、ログインを案内する', async () => {
    await renderApp(buildNativeAuth())

    await click('位置を記録する')

    expect(await screen.findByRole('dialog', { name: 'ログインが必要です' })).toBeInTheDocument()
    expect(fakePlugin.start).not.toHaveBeenCalled()
  })

  it.each([
    ['位置の記録', '位置の記録'],
    ['時刻合わせ用の QR コード', '時刻合わせ用の QR コード'],
  ])('メニューの「%s」から開ける', async (item, title) => {
    await renderApp(loggedIn())
    await click('メニュー')

    await click(item)

    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument()
  })

  it('たまっていた知らせは、起動したときのロゴの画面が閉じてから出す', async () => {
    recordingState.notices = ['interrupted']
    vi.useFakeTimers()
    try {
      await renderApp(loggedIn())
      expect(screen.queryByText('アプリが終了したため、記録が途中で停止しました。')).not.toBeInTheDocument()

      await act(async () => vi.advanceTimersByTime(INITIAL_SPOTS_SPLASH_TIMEOUT_MS))

      expect(screen.getByText('アプリが終了したため、記録が途中で停止しました。')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  describe('ログアウト', () => {
    it('記録が残っていれば、先に「位置の記録も消える」と確かめる', async () => {
      recordingState.tracks = [track]
      const nativeAuth = loggedIn()
      await renderApp(nativeAuth)
      await click('メニュー')

      await click('ログアウト')
      const confirm = await screen.findByRole('alertdialog', { name: '位置の記録も削除されます' })
      expect(nativeAuth.logout).not.toHaveBeenCalled()
      await userEvent.click(within(confirm).getByRole('button', { name: 'キャンセル' }))
      expect(nativeAuth.logout).not.toHaveBeenCalled()

      await click('ログアウト')
      await userEvent.click(await screen.findByRole('button', { name: '続ける' }))

      expect(nativeAuth.logout).toHaveBeenCalledWith({ isExpired: false })
    })

    it('記録がなければ、確かめずにログアウトする', async () => {
      const nativeAuth = loggedIn()
      await renderApp(nativeAuth)
      await click('メニュー')

      await click('ログアウト')
      await act(async () => {})

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(nativeAuth.logout).toHaveBeenCalledTimes(1)
    })
  })

  it('サーバーにログインが切れたと言われてログアウトするときは、ログイン切れとして記録を消す', async () => {
    const nativeAuth = loggedIn()
    global.fetch = vi.fn(async () => new Response('{}', { status: 401 }))

    await renderApp(nativeAuth)
    await act(async () => {})

    expect(nativeAuth.logout).toHaveBeenCalledWith({ isExpired: true })
  })
})
