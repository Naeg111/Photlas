import type { URLOpenListenerEvent } from '@capacitor/app'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, type MemoryRouterProps } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { buildNativeAuth } from './test/nativeAuth'
import { createAppAuthStorage } from './utils/appAuthStorage'
import { AUTH_CHANGED_EVENT, setAuthStorage, webAuthStorage } from './utils/authStorage'

/** Spec#163: アプリで、リンクから写真を開くときの App の動き。リンクの判定は useAppLinks・appLink のテストで確かめる */

const { listeners } = vi.hoisted(() => ({ listeners: new Set<(event: URLOpenListenerEvent) => void>() }))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (_name: string, listener: (event: URLOpenListenerEvent) => void) => {
      listeners.add(listener)
      return { remove: async () => { listeners.delete(listener) } }
    },
  },
}))
vi.mock('./utils/nativeApp', () => ({ isNativeApp: () => true, getAppPlatform: () => 'ios' }))
vi.mock('motion/react', () => ({
  motion: { div: ({ children, ...props }: any) => <div {...props}>{children}</div> },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  Toaster: () => null,
}))
vi.mock('./components/MapView', () => ({ default: () => <div data-testid="map-stub" /> }))
vi.mock('./components/PlaceSearchDialog', () => ({ PlaceSearchDialog: () => null }))
vi.mock('./components/PhotoDetailDialog', () => ({
  default: ({ open, singlePhotoId, onClose, onImageClick, onUserClick }: any) => open && (
    <div role="dialog" aria-label={`写真${singlePhotoId}`}>
      <button onClick={onClose}>写真を閉じる</button>
      <button onClick={() => onImageClick('https://cdn.photlas.jp/1.jpg')}>写真を拡大</button>
      <button onClick={() => onUserClick({ userId: 2, username: 'hanako' })}>投稿者を見る</button>
    </div>
  ),
}))
vi.mock('./components/PhotoLightbox', () => ({ PhotoLightbox: ({ open }: any) => open && <div>拡大表示</div> }))
vi.mock('./components/ProfileDialog', () => ({ default: ({ open }: any) => open && <div>プロフィール画面</div> }))
vi.mock('./components/TermsAgreementDialog', () => ({
  default: ({ open, onAgreed }: any) => open && <button onClick={onAgreed}>規約に同意</button>,
}))

type InitialEntry = NonNullable<MemoryRouterProps['initialEntries']>[number]

const photo = (photoId: number) => screen.queryByRole('dialog', { name: `写真${photoId}`, hidden: true })
const click = (name: string) => userEvent.click(screen.getByRole('button', { name, hidden: true }))
const openLink = (path: string) =>
  act(async () => listeners.forEach(listener => listener({ url: `https://photlas.jp${path}` })))

async function renderApp(initialEntry: InitialEntry = '/') {
  render(<MemoryRouter initialEntries={[initialEntry]}><App /></MemoryRouter>)
  // 前のログインを確かめ終わるまで待つ
  await act(async () => {})
}

function logIn(username: string) {
  const storage = createAppAuthStorage(buildNativeAuth())
  storage.save(`token-${username}`, JSON.stringify({ userId: 1, username, email: 'a@example.com', role: 101 }), true)
  setAuthStorage(storage)
}

describe('App - Spec#163: リンクからアプリを開く', () => {
  /** /users/me の答え */
  let me: Record<string, unknown>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(localStorage.getItem).mockReturnValue(null)
    vi.mocked(sessionStorage.getItem).mockReturnValue(null)
    me = {}
    global.fetch = vi.fn(async (input: RequestInfo | URL) =>
      new Response(JSON.stringify(String(input).endsWith('/users/me') ? me : []), {
        headers: { 'Content-Type': 'application/json' },
      })
    ) as unknown as typeof fetch
    setAuthStorage(createAppAuthStorage(buildNativeAuth()))
  })

  afterEach(() => {
    cleanup()
    setAuthStorage(webAuthStorage)
    listeners.clear()
  })

  it('Spec#163 - 地図を見ているときに、リンクの写真を開く。閉じたあと、同じリンクからもう一度開ける', async () => {
    await renderApp()

    await openLink('/photo-viewer/12')
    expect(photo(12)).toBeInTheDocument()

    await click('写真を閉じる')
    expect(photo(12)).not.toBeInTheDocument()

    await openLink('/photo-viewer/12')
    expect(photo(12)).toBeInTheDocument()
  })

  it('Spec#163 - 別の写真や、その拡大表示・投稿者を見ていても、リンクの写真に切り替える', async () => {
    await renderApp()
    await openLink('/photo-viewer/12')
    await click('写真を拡大')
    await click('投稿者を見る')
    expect(screen.getByText('拡大表示')).toBeInTheDocument()

    await openLink('/photo-viewer/34')

    expect(photo(34)).toBeInTheDocument()
    expect(photo(12)).not.toBeInTheDocument()
    expect(screen.queryByText('拡大表示')).not.toBeInTheDocument()
    expect(screen.queryByText('プロフィール画面')).not.toBeInTheDocument()
  })

  it('Spec#163 - 同じ写真のリンクでも、上に重なっている画面を閉じて見せる', async () => {
    await renderApp()
    await openLink('/photo-viewer/12')
    await click('写真を拡大')

    await openLink('/photo-viewer/12')

    expect(photo(12)).toBeInTheDocument()
    expect(screen.queryByText('拡大表示')).not.toBeInTheDocument()
  })

  it('Spec#163 - 開いていたほかの画面は閉じて、リンクの写真だけを見せる', async () => {
    await renderApp()
    await click('メニュー')
    await click('ログイン')
    expect(screen.getByRole('dialog', { name: 'ログイン' })).toBeInTheDocument()

    await openLink('/photo-viewer/12')

    expect(photo(12)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'ログイン', hidden: true })).not.toBeInTheDocument()
  })

  it.each([
    { step: '利用規約の同意', profile: { requiresTermsAgreement: true }, finish: '規約に同意' },
    { step: '表示名の設定', profile: { usernameTemporary: true }, finish: '後で設定する' },
  ])('Spec#163 - $step が出ている間は開かず、終わったら開く', async ({ profile, finish }) => {
    me = profile
    logIn('taro')
    await renderApp()
    await screen.findByRole('button', { name: finish })

    await openLink('/photo-viewer/12')
    expect(photo(12)).not.toBeInTheDocument()

    await click(finish)
    expect(photo(12)).toBeInTheDocument()
  })

  it('Spec#163 - アカウントの連携を確認している間は開かず、終わったら開く', async () => {
    await renderApp({ pathname: '/', state: { linkConfirmationToken: 'link-token', provider: 'GOOGLE' } })
    await screen.findByRole('button', { name: 'キャンセル' })

    await openLink('/photo-viewer/12')
    expect(photo(12)).not.toBeInTheDocument()

    await click('キャンセル')
    expect(photo(12)).toBeInTheDocument()
  })

  it('Spec#163 - 写真を開いたあとに表示名の設定が出たら、写真はいったん隠れ、終わったら戻る', async () => {
    me = { usernameTemporary: true }
    logIn('taro')
    await renderApp('/photo-viewer/12')
    const finishButton = await screen.findByRole('button', { name: '後で設定する' })
    expect(photo(12)).not.toBeInTheDocument()

    await userEvent.click(finishButton)
    expect(photo(12)).toBeInTheDocument()
  })

  it('Spec#163 - ログアウトして別の人がログインしたら、その人の利用規約の同意を確かめ直す', async () => {
    logIn('taro')
    await renderApp()
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/users\/me$/), expect.anything()))
    expect(screen.queryByRole('button', { name: '規約に同意' })).not.toBeInTheDocument()

    setAuthStorage(createAppAuthStorage(buildNativeAuth()))
    act(() => { window.dispatchEvent(new Event(AUTH_CHANGED_EVENT)) })
    me = { requiresTermsAgreement: true }
    logIn('hanako')
    act(() => { window.dispatchEvent(new Event(AUTH_CHANGED_EVENT)) })

    expect(await screen.findByRole('button', { name: '規約に同意' })).toBeInTheDocument()
  })

  it('Spec#163 - ログインの戻り先のページは、アプリの一覧にない画面として扱わない', async () => {
    render(<MemoryRouter initialEntries={['/app/auth/callback?code=abc']}><App /></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: 'アプリに戻ってください' })).toBeInTheDocument()
  })
})
