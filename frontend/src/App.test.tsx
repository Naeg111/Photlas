import { useEffect } from 'react'
import { render, screen, cleanup, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import i18n from './i18n'
import { sentAuthorizations } from './test/authToken'
import { createAppAuthStorage } from './utils/appAuthStorage'
import { buildNativeAuth } from './test/nativeAuth'
import { setAuthStorage, webAuthStorage } from './utils/authStorage'
import { ROLE_ADMIN } from './utils/codeConstants'
import { isNativeApp } from './utils/nativeApp'
import App from './App'
import { SPLASH_SCREEN_DURATION_MS, INITIAL_SPOTS_SPLASH_TIMEOUT_MS, MAP_LOAD_NOTICE_DELAY_MS } from './config/app'

/**
 * App コンポーネントのテスト
 * Spec#28: App.tsx再構築と不要ファイル削除
 *
 * モーダルベースのナビゲーションを使用
 */

// Spec#163: アプリでの振る舞いのテスト用
vi.mock('./utils/nativeApp', () => ({ isNativeApp: vi.fn(() => false), getAppPlatform: vi.fn(() => 'web') }))

// motion/react のモック（アニメーションを無効化）
vi.mock('motion/react', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

// Mapbox GL JS (react-map-gl) のモック
const { mockMap, MapMock, mapLoad } = vi.hoisted(() => {
  const mockMap = {
    setZoom: vi.fn(),
    getZoom: vi.fn(() => 11),
    getCenter: vi.fn(() => ({ lng: 139.7454, lat: 35.6585 })),
    getBounds: vi.fn(() => ({
      getNorth: () => 35.7,
      getSouth: () => 35.6,
      getEast: () => 139.8,
      getWest: () => 139.7,
    })),
    flyTo: vi.fn(),
    jumpTo: vi.fn(),
    once: vi.fn(),
    setLanguage: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    addSource: vi.fn(),
    addLayer: vi.fn(),
    addImage: vi.fn(),
    hasImage: vi.fn(() => false),
    getSource: vi.fn(() => ({ setData: vi.fn() })),
    removeSource: vi.fn(),
    removeLayer: vi.fn(),
    getLayer: vi.fn(() => undefined),
    setLayoutProperty: vi.fn(),
    dragRotate: { enable: vi.fn(), disable: vi.fn() },
    touchPitch: { enable: vi.fn(), disable: vi.fn() },
    touchZoomRotate: { enableRotation: vi.fn(), disableRotation: vi.fn() },
  }

  // isHeld を true にすると、finish を呼ぶまで地図の読み込みが終わらない
  const mapLoad = { isHeld: false, finish: () => {} }

  // 本物の Mapbox と同じく、load はマウント後に1回だけ出す。
  // 描画のたびに呼ぶと「onLoad → ピン取得 → setSpots → 再描画 → onLoad …」と再描画が終わらず、
  // React の更新回数の上限に当たって、たまに Maximum update depth exceeded で失敗する。
  const MapMock = ({ children, onLoad }: any) => {
    useEffect(() => {
      mapLoad.finish = () => onLoad?.({ target: mockMap })
      if (!mapLoad.isHeld) mapLoad.finish()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return <div data-testid="mapbox-map">{children}</div>
  }

  return { mockMap, MapMock, mapLoad }
})

vi.mock('react-map-gl', () => ({
  default: MapMock,
  Map: MapMock,
  Marker: ({ children }: any) => <div>{children}</div>,
  AttributionControl: () => null,
}))

// Mapbox Search/Geocoding API のモック
vi.mock('@mapbox/search-js-core', () => ({
  SearchBoxCore: vi.fn(() => ({
    suggest: vi.fn(),
    retrieve: vi.fn(),
  })),
  GeocodingCore: vi.fn(() => ({
    forward: vi.fn(),
  })),
  SessionToken: vi.fn(),
}))

// sonner (toast) のモック（Spec#144: ログイン完了トーストの発火を検証するため）
// App.tsx は toast(...) / toast.success / toast.error / toast.info を使うため callable + サブメソッドにする。
// ui/sonner ラッパーが 'sonner' の Toaster を参照するため Toaster も提供する。
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
  Toaster: () => null,
}))

// fetch APIのモック
global.fetch = vi.fn(() =>
  Promise.resolve({
    ok: true,
    json: () => Promise.resolve([]),
  }) as any
)

// localStorage と sessionStorage のモック
const localStorageMock = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
}
const sessionStorageMock = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
}
Object.defineProperty(window, 'localStorage', { value: localStorageMock })
Object.defineProperty(window, 'sessionStorage', { value: sessionStorageMock })

// Image コンストラクタのモック（@radix-ui/react-avatar用）
class MockImage {
  src: string = ''
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  addEventListener = vi.fn()
  removeEventListener = vi.fn()
}
vi.stubGlobal('Image', MockImage)

/**
 * SplashScreenをスキップしてメインコンテンツを表示する
 * fake timersが有効な状態で呼び出す必要がある
 */
function skipSplashScreen() {
  // Spec#156: スプラッシュ解除条件に「初回ピン取得完了」が加わった。テスト環境では実フェッチの
  // マイクロタスク解決タイミングに依存しないよう、ピン待ち上限(INITIAL_SPOTS_SPLASH_TIMEOUT_MS)まで
  // 進めてフォールバック解除を確実に発火させる（最低表示 2 秒もこの間に経過する）。
  act(() => {
    vi.advanceTimersByTime(INITIAL_SPOTS_SPLASH_TIMEOUT_MS)
  })
}

/**
 * Radix UIのPresenceコンポーネントがfake timersで無限ループするため、
 * ダイアログ操作を行うテストではスプラッシュ画面スキップ後にreal timersへ切り替える。
 * 戻り値のuserEventインスタンスをダイアログ操作に使用すること。
 */
function switchToRealTimers() {
  vi.useRealTimers()
  return userEvent.setup()
}

/**
 * AppをMemoryRouterでラップしてレンダリングする
 */
function renderApp(initialEntries: string[] = ['/']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <App />
    </MemoryRouter>
  )
}

describe('App - Spec#28: App.tsx再構築', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    localStorageMock.getItem.mockReturnValue(null)
    sessionStorageMock.getItem.mockReturnValue(null)
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    document.body.innerHTML = ''
  })

  describe('SplashScreen Integration - スプラッシュ画面', () => {
    it('displays SplashScreen on initial load', () => {
      renderApp()
      expect(screen.getByTestId('splash-screen')).toBeInTheDocument()
    })

    it('hides SplashScreen after 2 seconds', () => {
      renderApp()
      expect(screen.getByTestId('splash-screen')).toBeInTheDocument()
      skipSplashScreen()
      expect(screen.queryByTestId('splash-screen')).not.toBeInTheDocument()
    })

    it('shows main content after SplashScreen disappears', () => {
      renderApp()
      skipSplashScreen()
      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
    })
  })

  describe('Spec#163: 地図をなかなか読み込めないとき', () => {
    beforeEach(() => { mapLoad.isHeld = true })

    afterEach(() => {
      mapLoad.isHeld = false
      vi.mocked(isNativeApp).mockReturnValue(false)
    })

    const waitForNoticeDelay = () => act(() => { vi.advanceTimersByTime(MAP_LOAD_NOTICE_DELAY_MS) })

    it('Spec#163 - アプリでは15秒たったら知らせ、裏で読み込みが終わったら自動で閉じて始める', () => {
      vi.mocked(isNativeApp).mockReturnValue(true)
      renderApp()

      waitForNoticeDelay()
      expect(screen.getByRole('alertdialog')).toBeInTheDocument()

      act(() => mapLoad.finish())
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(screen.queryByTestId('splash-screen')).not.toBeInTheDocument()
    })

    it('Spec#163 - アプリで15秒より前に始まっていれば、あとから知らせを出さない', () => {
      vi.mocked(isNativeApp).mockReturnValue(true)
      renderApp()
      act(() => mapLoad.finish())
      skipSplashScreen()

      waitForNoticeDelay()

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('Spec#163 - Web では、今までどおりスプラッシュのまま待つ', () => {
      renderApp()

      waitForNoticeDelay()

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(screen.getByTestId('splash-screen')).toBeInTheDocument()
    })
  })

  describe('Spec#156: スプラッシュはピン取得完了まで待つ', () => {
    it('初回ピン取得が完了しないうちは、2秒経過してもスプラッシュは解除されない', () => {
      // 初回フェッチが永遠に resolve しない（hang）→ onInitialSpotsLoaded が発火しない
      global.fetch = vi.fn(() => new Promise(() => {})) as unknown as typeof fetch

      renderApp()
      // 最低表示時間(2秒)だけ進める。地図ロード完了(mapReady)は、描画後の effect が onLoad を呼んだ時点で立つが、
      // ピン取得が未完了なのでゲートは解除されない。
      act(() => {
        vi.advanceTimersByTime(SPLASH_SCREEN_DURATION_MS)
      })

      expect(screen.getByTestId('splash-screen')).toBeInTheDocument()
    })

    it('地図ロード・2秒経過・初回ピン取得完了が揃うとスプラッシュが解除される', async () => {
      // 初回フェッチは空配列で即 resolve → onInitialSpotsLoaded が発火する
      global.fetch = vi.fn(() =>
        Promise.resolve({ ok: true, json: async () => [] })
      ) as unknown as typeof fetch

      renderApp()
      expect(screen.getByTestId('splash-screen')).toBeInTheDocument()

      // 最低表示時間(2秒)を進める。ピン取得(フェッチ)のマイクロタスク解決は waitFor 側で待つ。
      act(() => {
        vi.advanceTimersByTime(SPLASH_SCREEN_DURATION_MS)
      })

      // mapReady + 2秒経過 + ピン取得完了 の3条件が揃い解除される
      await waitFor(() => {
        expect(screen.queryByTestId('splash-screen')).not.toBeInTheDocument()
      })
    })

    it('ピン取得が返らなくても、待ち上限(10秒)でスプラッシュは解除される（フォールバック）', () => {
      global.fetch = vi.fn(() => new Promise(() => {})) as unknown as typeof fetch

      renderApp()
      act(() => {
        vi.advanceTimersByTime(INITIAL_SPOTS_SPLASH_TIMEOUT_MS)
      })

      expect(screen.queryByTestId('splash-screen')).not.toBeInTheDocument()
    })

    it('スプラッシュが解除されるまでに、初回ピン取得は1回だけ呼ばれる（地図の再描画で取得が繰り返されない）', async () => {
      const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: async () => [] }))
      global.fetch = fetchMock as unknown as typeof fetch
      const spotsFetchCount = () =>
        (fetchMock.mock.calls as unknown[][]).filter(([url]) => String(url).includes('/spots?')).length

      renderApp()
      act(() => {
        vi.advanceTimersByTime(SPLASH_SCREEN_DURATION_MS)
      })

      // 解除はピン取得の完了後なので、解除された時点で取得結果の反映（setSpots）と再描画も済んでいる
      await waitFor(() => {
        expect(screen.queryByTestId('splash-screen')).not.toBeInTheDocument()
      })
      expect(spotsFetchCount()).toBe(1)
    })
  })

  describe('Main Layout - メインレイアウト', () => {
    it('renders MapView as main content', () => {
      renderApp()
      skipSplashScreen()
      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
    })

    it('renders filter button in top-left area', () => {
      renderApp()
      skipSplashScreen()
      // Spec#28: フィルターボタンはSlidersHorizontalアイコンを使用
      const filterButton = screen.getByRole('button', { name: /フィルター/i })
      expect(filterButton).toBeInTheDocument()
    })

    it('renders menu button in top-right area', () => {
      renderApp()
      skipSplashScreen()
      // Spec#28: メニューボタンはMenuアイコンを使用
      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      expect(menuButton).toBeInTheDocument()
    })

    it('renders post button (FAB) in bottom-right area', () => {
      renderApp()
      skipSplashScreen()
      // Spec#28: 投稿ボタンはPlusアイコンを使用
      const postButton = screen.getByRole('button', { name: /投稿/i })
      expect(postButton).toBeInTheDocument()
    })

    it('Spec#93 追加対応: 英語の設定では、地図のボタンが英語の名前で読み上げられる', async () => {
      await i18n.changeLanguage('en')
      try {
        renderApp()
        skipSplashScreen()

        for (const name of ['Filter', 'Menu', 'Zoom in', 'Zoom out', 'Reset to north', 'Current location', 'Post']) {
          expect(screen.getByRole('button', { name })).toBeInTheDocument()
        }
        // 場所検索は PC 用とモバイル用の 2 つ
        expect(screen.getAllByRole('button', { name: 'Search places' })).toHaveLength(2)
        expect(screen.queryByRole('button', { name: 'フィルター' })).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('Spec#70 - フィルター/メニューボタンのコンテナがsafe-area-inset-topを考慮している', () => {
      renderApp()
      skipSplashScreen()
      const filterButton = screen.getByRole('button', { name: /フィルター/i })
      const container = filterButton.parentElement
      expect(container?.className).toContain('safe-area-inset-top')
    })
  })

  describe('Dialog State Management - ダイアログ状態管理', () => {
    it('opens FilterPanel when filter button is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderApp()
      skipSplashScreen()

      const filterButton = screen.getByRole('button', { name: /フィルター/i })
      await user.click(filterButton)

      // FilterPanelが表示される（カテゴリボタンの存在で確認）
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /自然風景/ })).toBeInTheDocument()
      })
    })

    it('opens TopMenuPanel when menu button is clicked', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderApp()
      skipSplashScreen()

      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      await user.click(menuButton)

      // TopMenuPanelが表示される（ログインボタンがある）
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /ログイン/i })).toBeInTheDocument()
      })
    })

    it('opens LoginRequiredDialog when post button is clicked while not authenticated', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderApp()
      skipSplashScreen()

      const postButton = screen.getByRole('button', { name: /投稿/i })
      await user.click(postButton)

      // 未ログイン時はLoginRequiredDialogが表示される
      await waitFor(() => {
        expect(screen.getByText('ログインが必要です')).toBeInTheDocument()
      })
    })
  })

  describe('Dialog Transitions - ダイアログ間遷移', () => {
    it('transitions from LoginRequiredDialog to LoginDialog when login button is clicked', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // 投稿ボタンをクリックしてLoginRequiredDialogを開く
      const postButton = screen.getByRole('button', { name: /投稿/i })
      await user.click(postButton)

      await waitFor(() => {
        expect(screen.getByText('ログインが必要です')).toBeInTheDocument()
      })

      // ログインボタンをクリック
      const loginButton = screen.getByRole('button', { name: 'ログイン' })
      await user.click(loginButton)

      // LoginDialogが表示される（ログインダイアログのタイトル）
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })
    })

    it('[Spec#104] transitions from LoginRequiredDialog directly to SignUpDialog when signup button is clicked', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // 投稿ボタンをクリックしてLoginRequiredDialogを開く
      const postButton = screen.getByRole('button', { name: /投稿/i })
      await user.click(postButton)

      await waitFor(() => {
        expect(screen.getByText('ログインが必要です')).toBeInTheDocument()
      })

      // 新規アカウント作成ボタンをクリック
      const signUpButton = screen.getByRole('button', { name: /新規アカウント作成/i })
      await user.click(signUpButton)

      // Spec#104: SignUpMethodDialog 削除に伴い、SignUpDialog が直接開く
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'アカウントを新規登録' })).toBeInTheDocument()
      })
    })

    it('transitions from TopMenuPanel to LoginDialog when login is clicked', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // メニューボタンをクリック
      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      await user.click(menuButton)

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /ログイン/i })).toBeInTheDocument()
      })

      // ログインボタンをクリック
      const loginButton = screen.getByRole('button', { name: /ログイン/i })
      await user.click(loginButton)

      // LoginDialogが表示される（ログインダイアログのタイトル）
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })
    })

    it('[Spec#104] TopMenuPanel does not have signup button (removed)', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // メニューボタンをクリック
      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      await user.click(menuButton)

      await waitFor(() => {
        // ログインボタンは存在する
        expect(screen.getByRole('button', { name: /ログイン/i })).toBeInTheDocument()
      })

      // Spec#104: 「新規アカウント作成」ボタンは削除されている
      expect(screen.queryByRole('button', { name: /新規アカウント作成/i })).not.toBeInTheDocument()
    })

    it('transitions from LoginDialog to PasswordResetDialog', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // メニュー → ログインダイアログを開く
      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      await user.click(menuButton)

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /ログイン/i })).toBeInTheDocument()
      })

      const loginButton = screen.getByRole('button', { name: /ログイン/i })
      await user.click(loginButton)

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })

      // パスワードをお忘れですか？リンクをクリック
      const resetLink = screen.getByText(/パスワードをお忘れですか？/i)
      await user.click(resetLink)

      // PasswordResetDialogが表示される
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /パスワードリセット/i })).toBeInTheDocument()
      })
    })

    it('[Spec#104] transitions from LoginDialog directly to SignUpDialog', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // メニュー → ログインダイアログを開く
      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      await user.click(menuButton)

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /ログイン/i })).toBeInTheDocument()
      })

      const loginButton = screen.getByRole('button', { name: /ログイン/i })
      await user.click(loginButton)

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })

      // Spec#104: 「新規登録」リンクから SignUpDialog に直接遷移（SignUpMethodDialog 経由なし）
      const signUpLink = screen.getByText(/新規登録/i)
      await user.click(signUpLink)

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'アカウントを新規登録' })).toBeInTheDocument()
      })
    })

    it('[Spec#104] transitions from SignUpDialog to LoginDialog (LoginRequired → SignUp → Login)', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // 投稿 → LoginRequiredDialog → 新規アカウント作成 → SignUpDialog が直接開く
      const postButton = screen.getByRole('button', { name: /投稿/i })
      await user.click(postButton)

      await waitFor(() => {
        expect(screen.getByText('ログインが必要です')).toBeInTheDocument()
      })

      const signUpButton = screen.getByRole('button', { name: /新規アカウント作成/i })
      await user.click(signUpButton)

      // Spec#104: SignUpDialog が直接開く（SignUpMethodDialog 経由なし）
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'アカウントを新規登録' })).toBeInTheDocument()
      })

      // SignUpDialog 内の「Google、LINEアカウントで登録される方は こちら」リンクをクリック
      const loginLink = screen.getByRole('button', { name: 'こちら' })
      await user.click(loginLink)

      // LoginDialog が表示される
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })
    })
  })

  describe('Terms and Privacy Dialogs - 利用規約・プライバシーポリシー', () => {
    it('opens TermsOfServicePage when terms link is clicked from SignUpDialog', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // SignUpDialogを開く
      const postButton = screen.getByRole('button', { name: /投稿/i })
      await user.click(postButton)

      await waitFor(() => {
        expect(screen.getByText('ログインが必要です')).toBeInTheDocument()
      })

      const signUpButton = screen.getByRole('button', { name: /新規アカウント作成/i })
      await user.click(signUpButton)

      // Spec#104: SignUpDialog が直接開く（SignUpMethodDialog 経由なし）
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'アカウントを新規登録' })).toBeInTheDocument()
      })

      // 利用規約リンクをクリック
      const termsLink = screen.getByRole('link', { name: '利用規約' })
      await user.click(termsLink)

      // TermsOfServicePageが表示される
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: '利用規約' })).toBeInTheDocument()
      })
    })
  })

  describe('Routing - ルーティング', () => {
    it('renders main content at root path', () => {
      renderApp(['/'])
      skipSplashScreen()
      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
    })
  })

  describe('Authenticated User - 認証済みユーザー', () => {
    beforeEach(() => {
      // 認証済み状態をシミュレート
      localStorageMock.getItem.mockImplementation((key: string) => {
        if (key === 'auth_token') return 'fake-token'
        if (key === 'auth_user') return JSON.stringify({ userId: 1, email: 'test@example.com', username: 'testuser', role: 'user' })
        return null
      })
    })

    it('opens PhotoContributionDialog when post button is clicked while authenticated', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      const postButton = screen.getByRole('button', { name: /投稿/i })
      await user.click(postButton)

      // 認証済みなのでPhotoContributionDialogが表示される（LoginRequiredDialogではない）
      await waitFor(() => {
        expect(screen.getByText('写真を投稿')).toBeInTheDocument()
      })
      expect(screen.queryByText('ログインが必要です')).not.toBeInTheDocument()
    })

    it('shows authenticated menu items in TopMenuPanel', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      await user.click(menuButton)

      // 認証済みメニュー項目が表示される
      await waitFor(() => {
        expect(screen.getByText(/プロフィール/)).toBeInTheDocument()
      })
      // 行きたい場所リストは一時非表示
      expect(screen.getByText(/アカウント設定/)).toBeInTheDocument()
      expect(screen.getByText(/ログアウト/)).toBeInTheDocument()

      // 未認証メニュー項目は表示されない
      expect(screen.queryByRole('button', { name: /^ログイン$/i })).not.toBeInTheDocument()
      expect(screen.queryByText(/新規アカウント作成/)).not.toBeInTheDocument()
    })

    it('Spec#163 - アプリで通行証が切れていて今は取り直せないときは、ログアウトせず再試行できるようにする', async () => {
      const expiredToken = `header.${btoa(JSON.stringify({ iat: 1000, exp: 4600 }))}.signature`
      const storage = createAppAuthStorage(buildNativeAuth())
      storage.save(expiredToken, JSON.stringify({ userId: 1, username: 'testuser', email: 'a@b.com' }), true)
      setAuthStorage(storage)
      vi.stubGlobal('fetch', vi.fn(async () =>
        new Response(JSON.stringify({ code: 'ACCESS_TOKEN_INVALID' }), { status: 401 })
      ))
      const toastErrorSpy = vi.spyOn(toast, 'error')

      try {
        renderApp()
        skipSplashScreen()
        switchToRealTimers()

        await waitFor(() => {
          expect(toastErrorSpy).toHaveBeenCalledWith(
            'ユーザー情報の取得に失敗しました',
            expect.objectContaining({ action: expect.objectContaining({ label: '再試行' }) })
          )
        })
        expect(storage.getToken()).toBe(expiredToken)
      } finally {
        setAuthStorage(webAuthStorage)
        toastErrorSpy.mockRestore()
        vi.unstubAllGlobals()
      }
    })

    it('Spec#163 - 「パスワード設定のすすめ」から設定でき、終わったらログアウトしてログイン画面を出す', async () => {
      const respondJson = (body: unknown) =>
        new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/password-recommendation')) {
          return respondJson({ shouldRecommend: true, provider: 'GOOGLE' })
        }
        if (url.endsWith('/users/me')) {
          return respondJson({ userId: 1, hasPassword: false, oauthProviders: ['GOOGLE'] })
        }
        return respondJson([])
      })
      vi.stubGlobal('fetch', fetchMock)

      try {
        renderApp()
        skipSplashScreen()
        const user = switchToRealTimers()

        await user.click(await screen.findByRole('button', { name: 'パスワードを設定する' }))

        const sendCodeButton = await screen.findByRole('button', { name: '確認コードを送る' })
        await waitFor(() => expect(sendCodeButton).toHaveFocus())
        await user.click(sendCodeButton)
        await user.type(await screen.findByLabelText('確認コード'), '123456')
        await user.type(screen.getByLabelText('新しいパスワード'), 'NewPass123')
        await user.type(screen.getByLabelText('新しいパスワード（確認）'), 'NewPass123')
        await user.click(screen.getByRole('button', { name: 'パスワードを設定する' }))

        expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
        expect(screen.queryByText('アカウント設定')).not.toBeInTheDocument()
        expect(localStorageMock.removeItem).toHaveBeenCalledWith('auth_token')
        const setPasswordCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/set-password'))
        expect(sentAuthorizations([setPasswordCall!])).toEqual(['Bearer fake-token'])
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('opens AccountSettingsDialog from TopMenuPanel', async () => {
      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      const menuButton = screen.getByRole('button', { name: /メニュー/i })
      await user.click(menuButton)

      await waitFor(() => {
        expect(screen.getByText(/アカウント設定/)).toBeInTheDocument()
      })

      const accountSettingsButton = screen.getByText(/アカウント設定/)
      await user.click(accountSettingsButton)

      // AccountSettingsDialogが表示される
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'アカウント設定' })).toBeInTheDocument()
      })
    })

    it('ログアウトのお知らせは言語設定に合わせて出る（英語なら Logged out）', async () => {
      await i18n.changeLanguage('en')
      try {
        renderApp()
        skipSplashScreen()
        const user = switchToRealTimers()

        await user.click(screen.getByRole('button', { name: 'Menu' }))
        await user.click(await screen.findByText('Log Out'))

        await waitFor(() => expect(toast).toHaveBeenCalledWith('Logged out'))
        expect(toast).not.toHaveBeenCalledWith('ログアウトしました')
      } finally {
        await i18n.changeLanguage('ja')
      }
    })
  })

  /**
   * Spec#99: アカウントリンク確認フロー統合テスト
   *
   * OAuthCallbackPage が `/` に linkConfirmationToken / provider 付き state で
   * 遷移してきた場合、App.tsx は LinkAccountConfirmDialog を開く。
   * これは Spec#81 で実装漏れていたフローで、Spec#99 で修正対象。
   */
  describe('Spec#99: アカウントリンク確認フロー', () => {
    function renderAppWithLinkState(state: {
      linkConfirmationToken: string
      provider: string
    }) {
      return render(
        <MemoryRouter
          initialEntries={[{ pathname: '/', state }]}
        >
          <App />
        </MemoryRouter>
      )
    }

    it('location.state.linkConfirmationToken があると LinkAccountConfirmDialog が開く（Google）', async () => {
      renderAppWithLinkState({
        linkConfirmationToken: 'link-token-xyz',
        provider: 'GOOGLE',
      })
      skipSplashScreen()

      await waitFor(() => {
        expect(screen.getByText('既存アカウントとの連携確認')).toBeInTheDocument()
      })
      // 説明文（DialogDescription）に Google が含まれる
      // Cookie バナー等にも "Google" が出る可能性があるため、ダイアログ内の存在のみ検証
      const descriptions = screen.getAllByText(/Google/)
      expect(descriptions.length).toBeGreaterThan(0)
    })

    it('location.state.linkConfirmationToken があると LinkAccountConfirmDialog が開く（LINE）', async () => {
      renderAppWithLinkState({
        linkConfirmationToken: 'link-token-abc',
        provider: 'LINE',
      })
      skipSplashScreen()

      await waitFor(() => {
        expect(screen.getByText('既存アカウントとの連携確認')).toBeInTheDocument()
      })
      // 説明文に LINE が含まれる
      const description = screen.getAllByText(/LINE/)
      expect(description.length).toBeGreaterThan(0)
    })

    it('location.state.linkConfirmationToken がない場合、LinkAccountConfirmDialog は開かない', async () => {
      renderApp() // 通常の '/' マウント
      skipSplashScreen()

      // 初期表示完了まで待つ（マップが表示される）
      await waitFor(() => {
        expect(screen.queryByText('既存アカウントとの連携確認')).not.toBeInTheDocument()
      })
    })
  })

  /**
   * Spec#99: OAuth 新規登録直後の仮表示名設定ダイアログ表示。
   * OAuthCallbackPage が `/?requires_username_setup=1` に遷移してきた場合、
   * App.tsx で {@link UsernameSetupDialog} を開くべき（Spec#81 の実装漏れ）。
   *
   * テスト前提: 認証済みユーザーが localStorage に存在することをモックする。
   */
  describe('Spec#99: OAuth 新規登録の仮表示名設定ダイアログ', () => {
    function renderAppAtPath(path: string) {
      return render(
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      )
    }

    function setAuthenticatedUser() {
      localStorageMock.getItem.mockImplementation((key: string) => {
        if (key === 'auth_token') return 'test-jwt-token'
        if (key === 'auth_user') {
          return JSON.stringify({
            userId: 1,
            username: 'user_abc1234',
            email: 'oauth@example.com',
            role: 'USER',
            language: 'ja',
          })
        }
        return null
      })
    }

    it('[Spec#104] /users/me が usernameTemporary=true を返すと UsernameSetupDialog が開く', async () => {
      setAuthenticatedUser()
      // /users/me が usernameTemporary=true を返すモック（Spec#104 §4.18）
      ;(global.fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
        if (typeof url === 'string' && url.includes('/users/me')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({
              userId: 1,
              username: 'user_abc1234',
              email: 'oauth@example.com',
              language: 'ja',
              requiresTermsAgreement: false,
              usernameTemporary: true,
            }),
          } as Response)
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) } as Response)
      })
      renderAppAtPath('/')
      skipSplashScreen()
      vi.useRealTimers()  // /users/me の async fetch 解決のため real timers に切り替え

      await waitFor(() => {
        expect(screen.getByText('表示名を設定')).toBeInTheDocument()
      })
    })

    it('[Spec#104] /users/me が usernameTemporary=false の場合、UsernameSetupDialog は開かない', async () => {
      setAuthenticatedUser()
      ;(global.fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
        if (typeof url === 'string' && url.includes('/users/me')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({
              userId: 1,
              username: 'user_abc1234',
              email: 'oauth@example.com',
              language: 'ja',
              requiresTermsAgreement: false,
              usernameTemporary: false,
            }),
          } as Response)
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) } as Response)
      })
      renderAppAtPath('/')
      skipSplashScreen()

      // 初期表示完了まで待つ
      await waitFor(() => {
        expect(screen.queryByText('表示名を設定')).not.toBeInTheDocument()
      })
    })

    it('未認証時は UsernameSetupDialog は開かない（マウント時 /users/me チェックがスキップされる）', async () => {
      // localStorage は空（setAuthenticatedUser を呼ばない）
      renderAppAtPath('/')
      skipSplashScreen()

      await waitFor(() => {
        expect(screen.queryByText('表示名を設定')).not.toBeInTheDocument()
      })
    })
  })

  /**
   * Spec#110: メール認証完了マーカーによるログインダイアログ自動表示
   *
   * メール認証ページ（タブ2）が localStorage に email_just_verified を書き込むと、
   * 元のタブ（タブ1）の App.tsx が storage イベントを検知してログインダイアログを開く。
   * 既にログイン中の場合は無視する（誤動作防止）。
   * ダイアログを開いた直後にマーカーを削除する。
   */
  describe('Spec#110: メール認証完了によるログインダイアログ自動表示', () => {
    const EMAIL_JUST_VERIFIED_KEY = 'email_just_verified'

    /**
     * 別タブからの localStorage 変更をシミュレートする
     * （window.dispatchEvent で StorageEvent を発火）
     */
    function dispatchEmailVerifiedStorageEvent() {
      window.dispatchEvent(new StorageEvent('storage', {
        key: EMAIL_JUST_VERIFIED_KEY,
        newValue: String(Date.now()),
        oldValue: null,
      }))
    }

    it('未ログイン時、storage イベントでログインダイアログが開く', async () => {
      renderApp()
      skipSplashScreen()
      switchToRealTimers()

      // 別タブからの認証完了通知をシミュレート
      act(() => {
        dispatchEmailVerifiedStorageEvent()
      })

      // ログインダイアログが開く
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })
    })

    it('ログインダイアログが開いた後、localStorage からマーカーが削除される', async () => {
      // setItem の引数を記録するため、特定の値が残っているかを直接 localStorage 上で確認する
      let currentValue: string | null = null
      localStorageMock.getItem.mockImplementation((key: string) => {
        if (key === EMAIL_JUST_VERIFIED_KEY) return currentValue
        return null
      })
      localStorageMock.setItem.mockImplementation((key: string, value: string) => {
        if (key === EMAIL_JUST_VERIFIED_KEY) currentValue = value
      })
      localStorageMock.removeItem.mockImplementation((key: string) => {
        if (key === EMAIL_JUST_VERIFIED_KEY) currentValue = null
      })

      // マーカーが書き込まれている状態を作る
      currentValue = String(Date.now())

      renderApp()
      skipSplashScreen()
      switchToRealTimers()

      act(() => {
        dispatchEmailVerifiedStorageEvent()
      })

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })

      // マーカー削除呼び出しが行われたことを確認
      expect(localStorageMock.removeItem).toHaveBeenCalledWith(EMAIL_JUST_VERIFIED_KEY)
    })

    it('既にログイン中の場合、storage イベントでログインダイアログは開かない', async () => {
      // 認証済み状態をシミュレート
      localStorageMock.getItem.mockImplementation((key: string) => {
        if (key === 'auth_token') return 'fake-token'
        if (key === 'auth_user') return JSON.stringify({ userId: 1, email: 'test@example.com', username: 'testuser', role: 'user' })
        return null
      })

      renderApp()
      skipSplashScreen()
      switchToRealTimers()

      act(() => {
        dispatchEmailVerifiedStorageEvent()
      })

      // 少し待ってからログインダイアログが開いていないことを確認
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(screen.queryByRole('heading', { name: 'ログイン' })).not.toBeInTheDocument()
    })

    it('別キーの storage イベントは無視される', async () => {
      renderApp()
      skipSplashScreen()
      switchToRealTimers()

      // 関係ないキーの storage イベント
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', {
          key: 'some_other_key',
          newValue: 'value',
          oldValue: null,
        }))
      })

      await new Promise(resolve => setTimeout(resolve, 100))
      expect(screen.queryByRole('heading', { name: 'ログイン' })).not.toBeInTheDocument()
    })
  })

  /**
   * Spec#110: メールアドレス変更完了マーカーによる強制ログアウト＋ログインダイアログ表示
   *
   * メールアドレス変更確認ページが localStorage に email_just_changed を書き込むと、
   * 元のタブの App.tsx が storage イベントを検知して既存セッションをログアウトし、
   * ログインダイアログを開く（新メアドで再ログインを強制する）。
   * email_just_verified と異なり、ログイン中の場合も処理を実行する（むしろログイン中が前提）。
   */
  describe('Spec#110: メールアドレス変更完了による再ログイン強制', () => {
    const EMAIL_JUST_CHANGED_KEY = 'email_just_changed'

    function dispatchEmailChangedStorageEvent() {
      window.dispatchEvent(new StorageEvent('storage', {
        key: EMAIL_JUST_CHANGED_KEY,
        newValue: String(Date.now()),
        oldValue: null,
      }))
    }

    beforeEach(() => {
      // 認証済み状態をシミュレート（メアド変更時の前提）
      localStorageMock.getItem.mockImplementation((key: string) => {
        if (key === 'auth_token') return 'fake-token'
        if (key === 'auth_user') return JSON.stringify({ userId: 1, email: 'old@example.com', username: 'testuser', role: 'user' })
        return null
      })
    })

    it('email_just_changed 検知でログアウトしてからログインダイアログが開く', async () => {
      renderApp()
      skipSplashScreen()
      switchToRealTimers()

      // ログイン中なのでメニューにアカウント設定がある状態（後で消えるはず）
      act(() => {
        dispatchEmailChangedStorageEvent()
      })

      // ログインダイアログが開く
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })
    })

    it('email_just_changed 検知でマーカーが localStorage から削除される', async () => {
      renderApp()
      skipSplashScreen()
      switchToRealTimers()

      act(() => {
        dispatchEmailChangedStorageEvent()
      })

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })

      expect(localStorageMock.removeItem).toHaveBeenCalledWith(EMAIL_JUST_CHANGED_KEY)
    })

    it('ログアウト処理（auth_token削除）が呼ばれる', async () => {
      renderApp()
      skipSplashScreen()
      switchToRealTimers()

      act(() => {
        dispatchEmailChangedStorageEvent()
      })

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
      })

      // logout() は localStorage の auth_token / auth_user / sessionStorage の同キーを削除する
      expect(localStorageMock.removeItem).toHaveBeenCalledWith('auth_token')
      expect(localStorageMock.removeItem).toHaveBeenCalledWith('auth_user')
    })
  })

  describe('Spec#163: アプリでの振る舞い', () => {
    beforeEach(() => {
      vi.mocked(isNativeApp).mockReturnValue(true)
    })

    afterEach(() => {
      vi.mocked(isNativeApp).mockReturnValue(false)
      setAuthStorage(webAuthStorage)
    })

    it('Spec#163 - 起動したときに位置情報を使わず（許可の確認を出さず）、IP から国を判断する', async () => {
      const queryPermission = vi.fn()
      const getCurrentPosition = vi.fn()
      vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition }, permissions: { query: queryPermission } })

      try {
        renderApp()

        await vi.waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/geo/my-country'), expect.anything()))
        expect(queryPermission).not.toHaveBeenCalled()
        expect(getCurrentPosition).not.toHaveBeenCalled()
        // 国を判断するのは、スプラッシュの裏で行う
        expect(screen.getByTestId('splash-screen')).toBeInTheDocument()
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('Spec#163 - 前のログインを確かめ終わるまで、起動の画面を出しておく', async () => {
      let finishRestore: () => void = () => {}
      const restore = () => new Promise<null>(resolve => { finishRestore = () => resolve(null) })
      setAuthStorage(createAppAuthStorage(buildNativeAuth({ restore })))

      renderApp()
      skipSplashScreen()
      expect(screen.getByTestId('splash-screen')).toBeInTheDocument()

      await act(async () => finishRestore())
      expect(screen.queryByTestId('splash-screen')).not.toBeInTheDocument()
    })

    it('Spec#163 - 管理者用のメニューと管理画面を出さない', async () => {
      const storage = createAppAuthStorage(buildNativeAuth())
      storage.save('fake-token', JSON.stringify({ userId: 1, username: 'admin', email: 'a@b.com', role: ROLE_ADMIN }), true)
      storage.restore = null
      setAuthStorage(storage)

      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()
      await user.click(screen.getByRole('button', { name: /メニュー/i }))
      expect(await screen.findByText(/アカウント設定/)).toBeInTheDocument()
      expect(screen.queryByText(/モデレーション/)).not.toBeInTheDocument()
      cleanup()

      renderApp(['/manage/moderation'])
      expect(await screen.findByText(/ページが見つかりません/)).toBeInTheDocument()
    })
  })

  describe('Spec#111: 位置情報許可状態に応じた autoCenter のタイミング', () => {
    let originalGeolocation: Geolocation | undefined
    let originalPermissions: Permissions | undefined
    const mockGetCurrentPosition = vi.fn()

    beforeEach(() => {
      originalGeolocation = navigator.geolocation
      originalPermissions = navigator.permissions
      Object.defineProperty(navigator, 'geolocation', {
        value: { getCurrentPosition: mockGetCurrentPosition, watchPosition: vi.fn(), clearWatch: vi.fn() },
        configurable: true,
      })
      mockGetCurrentPosition.mockReset()
    })

    afterEach(() => {
      if (originalGeolocation) {
        Object.defineProperty(navigator, 'geolocation', {
          value: originalGeolocation,
          configurable: true,
        })
      }
      if (originalPermissions) {
        Object.defineProperty(navigator, 'permissions', {
          value: originalPermissions,
          configurable: true,
        })
      }
    })

    it('Spec#111 - permissions=granted の場合、スプラッシュ解除前に getCurrentPosition が呼ばれる', async () => {
      Object.defineProperty(navigator, 'permissions', {
        value: {
          query: vi.fn().mockResolvedValue({ state: 'granted' }),
        },
        configurable: true,
      })

      renderApp()

      // スプラッシュ表示中（解除タイマー未経過）
      // 短時間 await で permissions.query → autoCenter() の起動を待つ
      await waitFor(() => {
        expect(mockGetCurrentPosition).toHaveBeenCalled()
      }, { timeout: 1500 })

      // スプラッシュはまだ表示されている
      expect(screen.queryByTestId('splash-screen')).toBeInTheDocument()
    })

    it('Spec#111 - permissions=denied の場合、スプラッシュ解除前に IP国判定が走る', async () => {
      Object.defineProperty(navigator, 'permissions', {
        value: {
          query: vi.fn().mockResolvedValue({ state: 'denied' }),
        },
        configurable: true,
      })
      // denied のため getCurrentPosition は失敗で返す
      mockGetCurrentPosition.mockImplementation((_success: PositionCallback, error?: PositionErrorCallback) => {
        error?.({ code: 1, message: 'denied' } as GeolocationPositionError)
      })

      renderApp()

      // スプラッシュ表示中に getCurrentPosition の呼び出しが起きること
      await waitFor(() => {
        expect(mockGetCurrentPosition).toHaveBeenCalled()
      }, { timeout: 1500 })

      // スプラッシュはまだ表示されている
      expect(screen.queryByTestId('splash-screen')).toBeInTheDocument()
    })

    it('Spec#111 - permissions=prompt の場合、スプラッシュ解除前は getCurrentPosition を呼ばない', async () => {
      Object.defineProperty(navigator, 'permissions', {
        value: {
          query: vi.fn().mockResolvedValue({ state: 'prompt' }),
        },
        configurable: true,
      })

      renderApp()

      // スプラッシュ表示時間（1秒分）経過させる（まだ解除されない）
      act(() => {
        vi.advanceTimersByTime(1000)
      })

      // この時点では prompt のため getCurrentPosition は呼ばれない
      expect(mockGetCurrentPosition).not.toHaveBeenCalled()

      // スプラッシュ解除（残り時間も進める）
      skipSplashScreen()

      // スプラッシュ解除後に呼ばれる
      await waitFor(() => {
        expect(mockGetCurrentPosition).toHaveBeenCalled()
      }, { timeout: 1500 })
    })
  })

  /**
   * Spec#144: OAuth ログイン完了トーストの発火タイミング。
   *
   * - 既存ユーザー（ダイアログ無し）: OAuthフラグあり + スプラッシュ解除後に「ログインしました」
   * - 新規ユーザー（ユーザー名ダイアログ）: ダイアログを閉じた時に1回だけ
   * - 再訪/後回し（OAuthフラグ無し）: 誤発火しない
   */
  describe('Spec#144: OAuth ログイン完了トースト', () => {
    const OAUTH_FLAG = 'photlas_oauth_login_just_completed'

    function setAuthenticatedUser() {
      localStorageMock.getItem.mockImplementation((key: string) => {
        if (key === 'auth_token') return 'test-jwt-token'
        if (key === 'auth_user') {
          return JSON.stringify({
            userId: 1,
            username: 'user_abc1234',
            email: 'oauth@example.com',
            role: 'USER',
            language: 'ja',
          })
        }
        return null
      })
    }

    function mockUsersMe(body: Record<string, unknown>) {
      ;(global.fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
        if (typeof url === 'string' && url.includes('/users/me')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve(body),
          } as Response)
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) } as Response)
      })
    }

    function setOAuthFlag(present: boolean) {
      sessionStorageMock.getItem.mockImplementation((key: string) =>
        present && key === OAUTH_FLAG ? '1' : null
      )
    }

    function loginSuccessCallCount() {
      return (toast as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(
        (c: unknown[]) => c[0] === 'ログインしました'
      ).length
    }

    it('既存ユーザー: OAuthフラグあり + ダイアログ無し → スプラッシュ解除後に「ログインしました」が出る', async () => {
      setAuthenticatedUser()
      setOAuthFlag(true)
      mockUsersMe({ userId: 1, requiresTermsAgreement: false, usernameTemporary: false })

      renderApp()
      skipSplashScreen()
      vi.useRealTimers()

      await waitFor(() => expect(toast).toHaveBeenCalledWith('ログインしました'))
    })

    it('既存ユーザー: スプラッシュ表示中は出さず、解除後に出す', async () => {
      setAuthenticatedUser()
      setOAuthFlag(true)
      mockUsersMe({ userId: 1, requiresTermsAgreement: false, usernameTemporary: false })

      renderApp()
      // /users/me を解決させる（スプラッシュは未解除のまま）
      await waitFor(() =>
        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining('/users/me'),
          expect.anything()
        )
      )
      // スプラッシュ表示中はまだ出ない
      expect(toast).not.toHaveBeenCalledWith('ログインしました')

      // スプラッシュ解除 → 発火
      skipSplashScreen()
      vi.useRealTimers()
      await waitFor(() => expect(toast).toHaveBeenCalledWith('ログインしました'))
    })

    it('再訪ユーザー: OAuthフラグ無し + ダイアログ無し → トーストを出さない', async () => {
      setAuthenticatedUser()
      setOAuthFlag(false)
      mockUsersMe({ userId: 1, requiresTermsAgreement: false, usernameTemporary: false })

      renderApp()
      skipSplashScreen()
      vi.useRealTimers()
      await waitFor(() =>
        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining('/users/me'),
          expect.anything()
        )
      )
      await new Promise((r) => setTimeout(r, 50))
      expect(toast).not.toHaveBeenCalledWith('ログインしました')
    })

    it('新規ユーザー: フラグあり + ユーザー名ダイアログ → 閉じるまで出ず、閉じたら1回だけ出る', async () => {
      setAuthenticatedUser()
      setOAuthFlag(true)
      mockUsersMe({
        userId: 1,
        username: 'user_abc1234',
        requiresTermsAgreement: false,
        usernameTemporary: true,
      })

      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      // ユーザー名ダイアログが表示される
      await waitFor(() => expect(screen.getByText('表示名を設定')).toBeInTheDocument())
      // この時点ではまだ出ない
      expect(toast).not.toHaveBeenCalledWith('ログインしました')

      // 「後で設定する」で閉じる
      await user.click(screen.getByRole('button', { name: '後で設定する' }))

      await waitFor(() => expect(toast).toHaveBeenCalledWith('ログインしました'))
      // 二重発火しない
      expect(loginSuccessCallCount()).toBe(1)
    })

    it('後回しユーザー再訪: フラグ無し + ユーザー名ダイアログ → 閉じてもトーストを出さない', async () => {
      setAuthenticatedUser()
      setOAuthFlag(false)
      mockUsersMe({
        userId: 1,
        username: 'user_abc1234',
        requiresTermsAgreement: false,
        usernameTemporary: true,
      })

      renderApp()
      skipSplashScreen()
      const user = switchToRealTimers()

      await waitFor(() => expect(screen.getByText('表示名を設定')).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: '後で設定する' }))

      await new Promise((r) => setTimeout(r, 50))
      expect(toast).not.toHaveBeenCalledWith('ログインしました')
    })
  })
})
