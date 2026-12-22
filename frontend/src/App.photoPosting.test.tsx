import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import App from './App'
import { INITIAL_SPOTS_SPLASH_TIMEOUT_MS } from './config/app'
import { MODERATION_STATUS_PUBLISHED } from './utils/codeConstants'
import { fetchPhotoStatuses } from './utils/photoPostingApi'

/**
 * Spec#162 3.6・3.7: 投稿画面からの知らせ（投稿できた・ログインが切れた・閉じた）を受けた、App の動き。
 * 投稿画面の中身と、審査の確かめ方の細かい決まりは、それぞれのファイルのテストで確かめる。
 */

vi.mock('motion/react', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

const { MapMock } = vi.hoisted(() => {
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

  const MapMock = ({ children, onLoad }: any) => {
    if (onLoad) {
      onLoad({ target: mockMap })
    }
    return <div data-testid="mapbox-map">{children}</div>
  }

  return { MapMock }
})

vi.mock('react-map-gl', () => ({
  default: MapMock,
  Map: MapMock,
  Marker: ({ children }: any) => <div>{children}</div>,
  AttributionControl: () => null,
}))

// 地図はスタブに置き換える。本物の MapView はピンの取得などで state を更新し、偽のタイマーのもとで act の警告を出すため。
// App が ref 経由で呼ぶメソッドだけを持たせる。
const { mockRefreshSpots } = vi.hoisted(() => ({ mockRefreshSpots: vi.fn() }))
vi.mock('./components/MapView', async () => {
  const { forwardRef, useImperativeHandle } = await import('react')
  const MapViewStub = forwardRef(function MapViewStub(_props: unknown, ref) {
    useImperativeHandle(ref, () => ({
      refreshSpots: mockRefreshSpots,
      autoCenter: vi.fn(),
      startGlobeRotationImmediately: vi.fn(),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
      resetNorthHeading: vi.fn(),
      centerOnUserLocation: vi.fn(),
      flyToPlace: vi.fn(),
      showShootingLocationPin: vi.fn(),
      clearShootingLocationPin: vi.fn(),
    }))
    return <div data-testid="map-stub" />
  })
  return { default: MapViewStub }
})

vi.mock('@mapbox/search-js-core', () => ({
  SearchBoxCore: vi.fn(() => ({ suggest: vi.fn(), retrieve: vi.fn() })),
  GeocodingCore: vi.fn(() => ({ forward: vi.fn() })),
  SessionToken: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
  Toaster: () => null,
}))

// 投稿画面は、知らせを送るボタンだけのスタブに置き換える
vi.mock('./components/PhotoContributionDialog', () => ({
  PhotoContributionDialog: ({ onOpenChange, onPhotosPosted, onUnauthorized }: any) => (
    <>
      <button onClick={() => onPhotosPosted([1, 2])}>stub-posted</button>
      <button onClick={() => onOpenChange(false)}>stub-close</button>
      <button onClick={() => onUnauthorized({ hasPosted: true })}>stub-unauthorized-posted</button>
      <button onClick={() => onUnauthorized({ hasPosted: false })}>stub-unauthorized</button>
    </>
  ),
}))

vi.mock('./utils/photoPostingApi', () => ({ fetchPhotoStatuses: vi.fn() }))

/** 審査の状態を確かめる間隔（Spec#162 3.7） */
const CHECK_INTERVAL_MS = 2000

/** act() で包むと、偽のタイマーのもとで act の後始末が終わらず止まってしまうため、包まない */
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

/** ログインした状態で投稿画面を開く */
async function openPostingScreen() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>
  )
  // スプラッシュ画面を抜ける（Spec#156: ピン待ち上限まで進めて確実に解除する）
  act(() => {
    vi.advanceTimersByTime(INITIAL_SPOTS_SPLASH_TIMEOUT_MS)
  })
  click(/投稿/i)
  await screen.findByRole('button', { name: 'stub-posted' })
  mockRefreshSpots.mockClear()
}

describe('App - Spec#162: 投稿画面からの知らせ', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    global.fetch = vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve([]) } as Response)
    ) as unknown as typeof fetch
    vi.mocked(localStorage.getItem).mockImplementation((key: string) => {
      if (key === 'auth_token') return 'fake-token'
      if (key === 'auth_user') {
        return JSON.stringify({ userId: 1, email: 'test@example.com', username: 'testuser', role: 'user' })
      }
      return null
    })
    vi.mocked(sessionStorage.getItem).mockReturnValue(null)
    vi.mocked(fetchPhotoStatuses).mockResolvedValue(
      [1, 2].map((photoId) => ({ photoId, moderationStatus: MODERATION_STATUS_PUBLISHED }))
    )
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('投稿できた写真の審査を確かめ、公開されたらお知らせを出して地図を更新する', async () => {
    await openPostingScreen()
    click('stub-posted')
    expect(mockRefreshSpots).not.toHaveBeenCalled()

    await advance(CHECK_INTERVAL_MS)
    expect(fetchPhotoStatuses).toHaveBeenCalledWith([1, 2])
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2枚が公開されました', expect.anything()))
    expect(mockRefreshSpots).toHaveBeenCalledTimes(1)
    expect(mockRefreshSpots).toHaveBeenCalledWith({ bypassCache: true })
  })

  it('投稿画面を閉じたら、地図を1回だけ更新する', async () => {
    await openPostingScreen()
    click('stub-close')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'stub-close' })).not.toBeInTheDocument())
    expect(mockRefreshSpots).toHaveBeenCalledTimes(1)
    expect(mockRefreshSpots).toHaveBeenCalledWith({ bypassCache: true })
  })

  it.each([
    ['投稿できた写真があれば、地図を更新する', 'stub-unauthorized-posted', 1],
    ['投稿できた写真がなければ、地図は更新しない', 'stub-unauthorized', 0],
  ])('ログインが切れたら、投稿画面を閉じてログイン画面を出す。%s', async (_label, trigger, refreshCount) => {
    await openPostingScreen()
    click(trigger)
    expect(await screen.findByText('ログインが必要です')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: trigger })).not.toBeInTheDocument()
    expect(localStorage.removeItem).toHaveBeenCalledWith('auth_token')
    expect(mockRefreshSpots).toHaveBeenCalledTimes(refreshCount)
  })

  it('ログインが切れたら、途中だった審査の確認もやめる', async () => {
    await openPostingScreen()
    click('stub-posted')
    click('stub-unauthorized-posted')
    await advance(CHECK_INTERVAL_MS * 3)
    expect(fetchPhotoStatuses).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
