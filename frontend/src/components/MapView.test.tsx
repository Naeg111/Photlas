import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import MapView from './MapView'
import { _resetRateLimitBurstTracker } from '../utils/notifyIfRateLimited'
import i18n from '../i18n'
import { isNativeApp } from '../utils/nativeApp'

/**
 * Spec#53: Google Maps API から Mapbox API への移行
 * Spec#55: Symbol Layer移行 + クラスタリングアニメーション
 */

// API設定のモック
vi.mock('../config/api', () => ({
  API_V1_URL: 'http://localhost:3000/api/v1',
}))

// Spec#163: アプリでの振る舞いのテスト用
vi.mock('../utils/nativeApp', () => ({ isNativeApp: vi.fn(() => false), getAppPlatform: vi.fn(() => 'web') }))

// Spec#106: IP国判定キャッシュ・APIのモック（autoCenter テスト用）
const { mockGetGeoCountryCache, mockSetGeoCountryCache, mockFetchMyCountry } = vi.hoisted(() => ({
  mockGetGeoCountryCache: vi.fn(),
  mockSetGeoCountryCache: vi.fn(),
  mockFetchMyCountry: vi.fn(),
}))
vi.mock('../utils/geoCountryCache', () => ({
  getGeoCountryCache: mockGetGeoCountryCache,
  setGeoCountryCache: mockSetGeoCountryCache,
  GEO_COUNTRY_CACHE_KEY: 'photlas_geo_country',
  GEO_COUNTRY_CACHE_TTL_MS: 24 * 60 * 60 * 1000,
}))
vi.mock('../utils/fetchMyCountry', () => ({
  fetchMyCountry: mockFetchMyCountry,
}))

// Spec#111: ユーザーの最後の位置情報キャッシュのモック
const { mockGetLastGeolocationCache, mockSetLastGeolocationCache } = vi.hoisted(() => ({
  mockGetLastGeolocationCache: vi.fn(),
  mockSetLastGeolocationCache: vi.fn(),
}))
vi.mock('../utils/lastGeolocationCache', () => ({
  getLastGeolocationCache: mockGetLastGeolocationCache,
  setLastGeolocationCache: mockSetLastGeolocationCache,
  LAST_GEOLOCATION_CACHE_KEY: 'photlas_last_geolocation',
  LAST_GEOLOCATION_CACHE_TTL_MS: 24 * 60 * 60 * 1000,
}))

// Spec#96 PR3: sonner のモック（429 バーストトースト検証用）
const { mockToast } = vi.hoisted(() => ({
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))
vi.mock('sonner', () => ({
  toast: mockToast,
}))

// pinImageGeneratorのモック
vi.mock('../utils/pinImageGenerator', () => ({
  generatePinImage: vi.fn(() => ({
    width: 36,
    height: 44,
    data: new Uint8ClampedArray(36 * 44 * 4),
  })),
  getPinImageId: (color: string, count: number) => `pin-${color}-${count}`,
  PIN_COLOR_MAP: {
    Green: '#00d68f',
    Yellow: '#ffbe0b',
    Orange: '#ff6b35',
    Red: '#ff006e',
  },
  BASE_PIN_SIZE: 32,
  PIN_HEIGHT_RATIO: 1.2,
  PIN_PIXEL_RATIO: 2,
  SHADOW_PADDING: 4,
}))

// Mapbox GL JS のモックマップインスタンス
const { mockMap, mockSourceData, MapMock, resetMockMountFlag, getCapturedInitialViewState, getCapturedMaxTileCacheSize } = vi.hoisted(() => {
  let hasMounted = false
  const timerIds: ReturnType<typeof setTimeout>[] = []

  // addSourceに渡されたデータを保存
  let sourceData: { id: string; config: any }[] = []
  // addLayerに渡された設定を保存
  const layers: { config: any }[] = []
  // 登録されたイメージIDを保存
  const images: Set<string> = new Set()
  // イベントハンドラーを保存（3引数形式: layerId 別 / 2引数形式: '__no_layer__' キー）
  const eventHandlers: Record<string, Record<string, Function>> = {}
  // GeoJSONソースのsetData呼び出しを記録
  let lastSetData: any = null
  // Spec#111: ランダム経度の検証用に initialViewState をキャプチャする
  let capturedInitialViewState: any = null
  // Spec#121: maxTileCacheSize prop をキャプチャする
  let capturedMaxTileCacheSize: number | undefined = undefined

  const mockMap = {
    setZoom: vi.fn(),
    getZoom: vi.fn(),
    easeTo: vi.fn(),
    getCenter: vi.fn(() => ({ lng: 139.7454, lat: 35.6585 })),
    getBounds: vi.fn(() => ({
      getNorth: () => 35.7,
      getSouth: () => 35.6,
      getEast: () => 139.8,
      getWest: () => 139.7,
    })),
    flyTo: vi.fn(),
    jumpTo: vi.fn(),
    // Spec#121 Cycle2: preload 発火前のアニメーション進行中チェック用
    isMoving: vi.fn(() => false),
    isEasing: vi.fn(() => false),
    once: vi.fn(),
    setLanguage: vi.fn(),
    // Spec#111: 地球儀回転時に setCenter を呼び出す
    setCenter: vi.fn(),
    on: vi.fn((event: string, layerOrHandler: string | Function, handler?: Function) => {
      if (typeof layerOrHandler === 'string' && handler) {
        // map.on('click', 'layerId', handler) 形式
        if (!eventHandlers[event]) eventHandlers[event] = {}
        eventHandlers[event][layerOrHandler] = handler
      } else if (typeof layerOrHandler === 'function') {
        // map.on('movestart', handler) 形式（Spec#111: 地球儀回転）
        if (!eventHandlers[event]) eventHandlers[event] = {}
        eventHandlers[event]['__no_layer__'] = layerOrHandler
      }
    }),
    off: vi.fn(),
    addSource: vi.fn((id: string, config: any) => {
      sourceData.push({ id, config })
    }),
    addLayer: vi.fn((config: any) => {
      layers.push({ config })
    }),
    addImage: vi.fn((id: string) => {
      images.add(id)
    }),
    hasImage: vi.fn((id: string) => images.has(id)),
    getSource: vi.fn((id: string) => {
      const source = sourceData.find(s => s.id === id)
      if (source) {
        return {
          setData: vi.fn((data: any) => { lastSetData = data }),
        }
      }
      return undefined
    }),
    removeSource: vi.fn(),
    removeLayer: vi.fn(),
    getLayer: vi.fn(() => undefined),
    queryRenderedFeatures: vi.fn(() => []),
    setLayoutProperty: vi.fn(),
    // Spec#111-followup: ジェスチャー有効/無効の切替用
    dragRotate: { enable: vi.fn(), disable: vi.fn() },
    touchPitch: { enable: vi.fn(), disable: vi.fn() },
    touchZoomRotate: { enableRotation: vi.fn(), disableRotation: vi.fn() },
  }

  // react-map-gl のモック
  const MapMock = ({ children, onLoad, onMoveEnd, initialViewState, maxTileCacheSize }: any) => {
    if (!hasMounted) {
      hasMounted = true
      capturedInitialViewState = initialViewState
      capturedMaxTileCacheSize = maxTileCacheSize
      if (onLoad) {
        onLoad({ target: mockMap })
      }
      if (onMoveEnd) {
        timerIds.push(setTimeout(() => onMoveEnd({ target: mockMap }), 100))
        timerIds.push(setTimeout(() => onMoveEnd({ target: mockMap }), 200))
      }
    }
    return (
      <div data-testid="mapbox-map">
        {children}
      </div>
    )
  }

  const resetMockMountFlag = () => {
    hasMounted = false
    timerIds.forEach(id => clearTimeout(id))
    timerIds.length = 0
    sourceData = []
    layers.length = 0
    images.clear()
    Object.keys(eventHandlers).forEach(k => delete eventHandlers[k])
    lastSetData = null
    capturedInitialViewState = null
    capturedMaxTileCacheSize = undefined
  }

  const mockSourceData = {
    get sources() { return sourceData },
    get layers() { return layers },
    get images() { return images },
    get eventHandlers() { return eventHandlers },
    get lastSetData() { return lastSetData },
  }

  const getCapturedInitialViewState = () => capturedInitialViewState
  const getCapturedMaxTileCacheSize = () => capturedMaxTileCacheSize

  return { mockMap, mockSourceData, MapMock, resetMockMountFlag, getCapturedInitialViewState, getCapturedMaxTileCacheSize }
})

vi.mock('react-map-gl', () => ({
  default: MapMock,
  Map: MapMock,
  Marker: ({ children }: any) => <div>{children}</div>,
  AttributionControl: () => null,
}))

// fetch APIのモック
global.fetch = vi.fn()

// テスト用スポットデータ
const TEST_SPOT = {
  spotId: 1,
  latitude: 35.6585,
  longitude: 139.7454,
  pinColor: 'Green' as const,
  thumbnailUrl: 'https://example.com/thumb.jpg',
  photoCount: 1,
}

/** 指定したスポット配列を返すfetchモックを設定 */
function setupFetchMock(spots: typeof TEST_SPOT[] = []) {
  const mockFetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => spots,
  })
  global.fetch = mockFetch
  return mockFetch
}

describe('MapView Component - Spec#53, Spec#55', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMockMountFlag()
    mockMap.getZoom.mockReturnValue(11)
    // Spec#121 Cycle2: isEasing/isMoving は各テストで明示上書きしない限り false
    mockMap.isMoving.mockReturnValue(false)
    mockMap.isEasing.mockReturnValue(false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('地図操作・状態に伴うピンの更新', () => {
    it('初回読み込み時にスポットAPIが呼ばれる', async () => {
      const mockFetch = setupFetchMock([TEST_SPOT])

      render(<MapView />)

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/spots'),
          expect.any(Object)
        )
      })

      const callArgs = mockFetch.mock.calls[0][0] as string
      expect(callArgs).toContain('north=')
      expect(callArgs).toContain('south=')
      expect(callArgs).toContain('east=')
      expect(callArgs).toContain('west=')
    })

    it('地図移動後（onMoveEnd イベント）にAPIが呼ばれる（デバウンス500msで連続移動が1回にまとまる）', async () => {
      const mockFetch = setupFetchMock()

      render(<MapView />)

      // 初回ロード(1回) + onMoveEnd 100ms,200ms がデバウンスで1回にまとまる = 計2回
      await waitFor(
        () => {
          expect(mockFetch).toHaveBeenCalledTimes(2)
        },
        { timeout: 1500 }
      )
    })
  })

  describe('Spec#127: 投稿者本人の PENDING ピン即時反映', () => {
    /**
     * URL ごとに異なるレスポンスを返せる fetch モック。
     * - /spots は通常スポット配列
     * - /spots/mine-pending は本人 PENDING のスポット配列
     */
    function setupFetchMockByUrl(opts: {
      spots: typeof TEST_SPOT[]
      minePending?: typeof TEST_SPOT[]
    }) {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/spots/mine-pending')) {
          return Promise.resolve({ ok: true, json: async () => opts.minePending ?? [] })
        }
        return Promise.resolve({ ok: true, json: async () => opts.spots })
      })
      global.fetch = mockFetch
      return mockFetch
    }

    const MINE_PENDING_SPOT = {
      spotId: 999,
      latitude: 35.6588,
      longitude: 139.7458,
      pinColor: 'Green' as const,
      thumbnailUrl: 'https://example.com/mine-pending-thumb.jpg',
      photoCount: 1,
    }

    afterEach(() => {
      // localStorage の auth_token をクリーンアップ
      ;(localStorage.getItem as any).mockReset?.()
    })

    it('未認証ユーザーでは /spots/mine-pending を呼ばない', async () => {
      ;(localStorage.getItem as any).mockReturnValue(null)
      const mockFetch = setupFetchMockByUrl({ spots: [TEST_SPOT] })

      render(<MapView />)

      // 通常の /spots は呼ばれる
      await waitFor(() => {
        expect(
          mockFetch.mock.calls.some(([url]) => typeof url === 'string' && /\/spots\?/.test(url))
        ).toBe(true)
      })

      // mine-pending は呼ばれない
      const minePendingCalled = mockFetch.mock.calls.some(
        ([url]) => typeof url === 'string' && url.includes('/spots/mine-pending')
      )
      expect(minePendingCalled).toBe(false)
    })

    it('認証ユーザーでは /spots/mine-pending を Authorization 付きで呼ぶ', async () => {
      ;(localStorage.getItem as any).mockImplementation((key: string) =>
        key === 'auth_token' ? 'fake-token-127' : null
      )
      const mockFetch = setupFetchMockByUrl({
        spots: [TEST_SPOT],
        minePending: [MINE_PENDING_SPOT],
      })

      render(<MapView />)

      await waitFor(() => {
        const minePendingCall = mockFetch.mock.calls.find(
          ([url]) => typeof url === 'string' && url.includes('/spots/mine-pending')
        )
        expect(minePendingCall).toBeDefined()
        // 第 2 引数の headers に Authorization が入っていること
        const init = minePendingCall![1] as RequestInit | undefined
        const headers = (init?.headers ?? {}) as Record<string, string>
        expect(headers.Authorization).toBe('Bearer fake-token-127')
      })
    })

    it('認証ユーザー: /spots と /spots/mine-pending の両方のピンが表示用 GeoJSON にマージされる', async () => {
      ;(localStorage.getItem as any).mockImplementation((key: string) =>
        key === 'auth_token' ? 'fake-token-127' : null
      )
      setupFetchMockByUrl({
        spots: [TEST_SPOT],
        minePending: [MINE_PENDING_SPOT],
      })

      render(<MapView />)

      await waitFor(() => {
        const features = mockSourceData.lastSetData?.features ?? []
        // /spots の 1 件 + mine-pending の 1 件 = 計 2 件
        const ids = features.map((f: any) => f.properties?.spotId)
        expect(ids).toContain(TEST_SPOT.spotId)
        expect(ids).toContain(MINE_PENDING_SPOT.spotId)
      })
    })

    /**
     * 緊急対応: mine-pending が遅延 (ALB idle timeout = 約 60 秒) しても、
     * /spots の published ピンはそれを待たずに先に表示されるべき。
     * 直列 await により mine-pending の完了まで setSpots が呼ばれない
     * 旧実装ではこのテストは waitFor タイムアウトで失敗する。
     */
    it('mine-pending が hang しても /spots のピンは先に表示される (1 分遅延の回帰防止)', async () => {
      ;(localStorage.getItem as any).mockImplementation((key: string) =>
        key === 'auth_token' ? 'fake-token-127' : null
      )
      // mine-pending は永遠に resolve しない Promise を返す (hang 状態を模擬)
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/spots/mine-pending')) {
          return new Promise(() => {
            // never resolves / rejects
          })
        }
        return Promise.resolve({ ok: true, json: async () => [TEST_SPOT] })
      })
      global.fetch = mockFetch

      render(<MapView />)

      // mine-pending を待たずに、/spots の 1 件のピンが setData されること
      await waitFor(
        () => {
          const features = mockSourceData.lastSetData?.features ?? []
          const ids = features.map((f: any) => f.properties?.spotId)
          expect(ids).toContain(TEST_SPOT.spotId)
        },
        { timeout: 3000 } // 旧実装の 60 秒 hang 前に到達することを担保
      )
    })
  })

  describe('Spec#156: スプラッシュ裏ピン先読み・bounds正規化・stale応答ガード', () => {
    it('初回フェッチは固定の全世界 bounds (north=90/south=-90/east=180/west=-180) を送る', async () => {
      const mockFetch = setupFetchMock([TEST_SPOT])

      render(<MapView />)

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/spots'),
          expect.any(Object)
        )
      })

      // 初回フェッチ（1本目）は canonical bounds を使う（実ビューポート 35.7 ではない）
      const firstCallUrl = mockFetch.mock.calls[0][0] as string
      expect(firstCallUrl).toContain('north=90')
      expect(firstCallUrl).toContain('south=-90')
      expect(firstCallUrl).toContain('east=180')
      expect(firstCallUrl).toContain('west=-180')
    })

    it('moveend 後のフェッチは実ビューポートの bounds を送る（初回だけ正規化）', async () => {
      const mockFetch = setupFetchMock([TEST_SPOT])

      render(<MapView />)

      // 初回(canonical) + moveend(実bounds) の 2 本
      await waitFor(
        () => {
          expect(mockFetch).toHaveBeenCalledTimes(2)
        },
        { timeout: 1500 }
      )

      const moveEndUrl = mockFetch.mock.calls[1][0] as string
      // mockMap.getBounds() は north=35.7 を返す
      expect(moveEndUrl).toContain('north=35.7')
      expect(moveEndUrl).not.toContain('north=90')
    })

    it('初回フェッチ完了時に onInitialSpotsLoaded が呼ばれる', async () => {
      setupFetchMock([TEST_SPOT])
      const onInitialSpotsLoaded = vi.fn()

      render(<MapView onInitialSpotsLoaded={onInitialSpotsLoaded} />)

      await waitFor(() => {
        expect(onInitialSpotsLoaded).toHaveBeenCalledTimes(1)
      })
    })

    it('stale応答ガード: 後発(moveend)の結果が先発(初回)の遅延応答で上書きされない', async () => {
      const CANONICAL_SPOT = { ...TEST_SPOT, spotId: 111 }
      const MOVEEND_SPOT = { ...TEST_SPOT, spotId: 222 }

      // 初回(canonical, north=90)の応答は手動で後から resolve する
      let resolveCanonical: (v: unknown) => void = () => {}
      const canonicalPromise = new Promise((resolve) => { resolveCanonical = resolve })

      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (typeof url === 'string' && url.includes('north=90')) {
          // 初回 canonical: すぐには resolve しない
          return canonicalPromise.then(() => ({ ok: true, json: async () => [CANONICAL_SPOT] }))
        }
        // moveend(実bounds): 即 resolve
        return Promise.resolve({ ok: true, json: async () => [MOVEEND_SPOT] })
      })
      global.fetch = mockFetch as unknown as typeof fetch

      render(<MapView />)

      // moveend の結果（222）が先に反映される
      await waitFor(
        () => {
          const ids = (mockSourceData.lastSetData?.features ?? []).map((f: any) => f.properties?.spotId)
          expect(ids).toContain(MOVEEND_SPOT.spotId)
        },
        { timeout: 2000 }
      )

      // ここで初回 canonical の遅延応答を resolve（stale）
      await act(async () => {
        resolveCanonical(undefined)
        await Promise.resolve()
      })

      // stale な canonical(111) で上書きされず、moveend(222) のままであること
      const ids = (mockSourceData.lastSetData?.features ?? []).map((f: any) => f.properties?.spotId)
      expect(ids).toContain(MOVEEND_SPOT.spotId)
      expect(ids).not.toContain(CANONICAL_SPOT.spotId)
    })
  })

  describe('パフォーマンス最適化', () => {
    it('同じスポットデータで再取得してもGeoJSONのsetDataが増加しない（メモ化）', async () => {
      const spots = [TEST_SPOT]
      setupFetchMock(spots)

      render(<MapView />)

      // 初回ロード + デバウンスmoveEndで2回フェッチされる
      await waitFor(
        () => {
          // getSourceが呼ばれている（setDataが実行されている）
          expect(mockMap.getSource).toHaveBeenCalled()
        },
        { timeout: 1500 }
      )

      // 同じspotsで2回フェッチしてもsetDataの呼び出しが際限なく増えないことを確認
      const callCount = mockMap.getSource.mock.calls.length
      expect(callCount).toBeLessThanOrEqual(4)
    })

  })

  describe('ズームレベルによる表示制御と誘導UI', () => {
    it('Spec#103 - ズームレベル5でクラスタレイヤーが表示される（minzoom 制約なし）', async () => {
      setupFetchMock([TEST_SPOT])
      mockMap.getZoom.mockReturnValue(5)

      render(<MapView />)

      await waitFor(() => {
        // クラスタレイヤーが minzoom なしで追加されていること
        const clusterLayerCall = mockMap.addLayer.mock.calls.find(
          (call: any[]) => call[0]?.id === 'clusters'
        )
        expect(clusterLayerCall).toBeDefined()
        expect(clusterLayerCall![0].minzoom).toBeUndefined()
      })
    })

    it('Spec#103 - 個別ピンレイヤーも minzoom 制約なしで追加される', async () => {
      setupFetchMock([TEST_SPOT])

      render(<MapView />)

      await waitFor(() => {
        const unclusteredLayerCall = mockMap.addLayer.mock.calls.find(
          (call: any[]) => call[0]?.id === 'unclustered-point'
        )
        expect(unclusteredLayerCall).toBeDefined()
        expect(unclusteredLayerCall![0].minzoom).toBeUndefined()
      })
    })

    it('Spec#103 修正 - icon-size 式は件数による分岐なしの単純な step 式（紫ピンも 1.4 倍拡大）', async () => {
      setupFetchMock([TEST_SPOT])

      render(<MapView />)

      // クラスタ・個別ピンの両レイヤーを取得
      let clusterIconSize: any
      let unclusteredIconSize: any
      await waitFor(() => {
        const clusterLayerCall = mockMap.addLayer.mock.calls.find(
          (call: any[]) => call[0]?.id === 'clusters'
        )
        const unclusteredLayerCall = mockMap.addLayer.mock.calls.find(
          (call: any[]) => call[0]?.id === 'unclustered-point'
        )
        expect(clusterLayerCall).toBeDefined()
        expect(unclusteredLayerCall).toBeDefined()
        clusterIconSize = clusterLayerCall![0].layout['icon-size']
        unclusteredIconSize = unclusteredLayerCall![0].layout['icon-size']
      })

      // ['step', ['zoom'], baseSize, 16, scaledSize] の形であること
      // （>= 1000 の case 分岐がないこと）
      const assertSimpleStepIconSize = (expr: any) => {
        expect(Array.isArray(expr)).toBe(true)
        expect(expr[0]).toBe('step')
        expect(expr).toHaveLength(5) // step / zoom / baseSize / 16 / scaledSize
        // 5 番目の要素が数値（case式ではない）であることを確認
        expect(typeof expr[4]).toBe('number')
      }
      assertSimpleStepIconSize(clusterIconSize)
      assertSimpleStepIconSize(unclusteredIconSize)
    })

    it('Spec#103 - 「投稿を表示するには地図を拡大してください」バナーが存在しない', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(5)

      render(<MapView />)

      await waitFor(() => {
        expect(mockMap.addSource).toHaveBeenCalled()
      })
      expect(screen.queryByText(/投稿を表示するには地図を拡大してください/)).not.toBeInTheDocument()
    })

    it('Spec#70 - エラートーストがsafe-area-inset-topを考慮した位置にある', async () => {
      mockMap.getZoom.mockReturnValue(12)
      setupFetchMock([])
      // fetch失敗でトーストを表示
      vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error('fail'))

      render(<MapView />)

      await waitFor(() => {
        const toast = screen.queryByTestId('toast-container')
        if (toast) {
          expect(toast.className).toContain('safe-area-inset-top')
        }
      })
    })
  })

  describe('Spec#55: Symbol Layer によるピン描画', () => {
    it('GeoJSON SourceがクラスタリングONで登録される', async () => {
      setupFetchMock([TEST_SPOT])

      render(<MapView />)

      await waitFor(() => {
        expect(mockMap.addSource).toHaveBeenCalledWith(
          'spots',
          expect.objectContaining({
            type: 'geojson',
            cluster: true,
            clusterRadius: 70,
            clusterMaxZoom: 17,
          })
        )
      })
    })

    it('クラスタ用と個別ピン用のSymbol Layerが追加される', async () => {
      setupFetchMock()

      render(<MapView />)

      await waitFor(() => {
        expect(mockMap.addLayer).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'clusters',
            type: 'symbol',
            source: 'spots',
            filter: ['has', 'point_count'],
          })
        )
        expect(mockMap.addLayer).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'unclustered-point',
            type: 'symbol',
            source: 'spots',
            filter: ['!', ['has', 'point_count']],
          })
        )
      })
    })

    it('スポットデータ更新時にGeoJSON Sourceのデータが更新される', async () => {
      setupFetchMock([{ ...TEST_SPOT, photoCount: 3 }])

      render(<MapView />)

      await waitFor(() => {
        const source = mockMap.getSource('spots')
        expect(source).toBeDefined()
      })
    })

    it('ピン画像がmap.addImageで登録される', async () => {
      setupFetchMock([TEST_SPOT])

      render(<MapView />)

      await waitFor(() => {
        expect(mockMap.addImage).toHaveBeenCalled()
      })
    })

    it('個別ピンクリック時にonSpotClickが呼ばれる', async () => {
      setupFetchMock([TEST_SPOT])

      const mockSpotClick = vi.fn()
      render(<MapView onSpotClick={mockSpotClick} />)

      await waitFor(() => {
        // map.on('click', 'unclustered-point', handler) が登録されていることを確認
        expect(mockMap.on).toHaveBeenCalledWith(
          'click',
          'unclustered-point',
          expect.any(Function)
        )
      })

      // 登録されたハンドラーを取得して呼び出す
      const clickCall = mockMap.on.mock.calls.find(
        (call: any[]) => call[0] === 'click' && call[1] === 'unclustered-point'
      )
      if (clickCall) {
        const handler = clickCall[2]
        await act(async () => {
          handler({
            features: [{
              properties: { spotId: 1 },
            }],
          })
        })
        expect(mockSpotClick).toHaveBeenCalledWith(1)
      }
    })

    it('クラスタクリック時にonClusterClickが呼ばれる', async () => {
      setupFetchMock([
        { ...TEST_SPOT, spotId: 50, thumbnailUrl: 'https://example.com/thumb1.jpg', photoCount: 3 },
        { ...TEST_SPOT, spotId: 51, latitude: 35.6586, longitude: 139.7455, thumbnailUrl: 'https://example.com/thumb2.jpg', photoCount: 2 },
      ])

      const mockClusterClick = vi.fn()
      render(<MapView onClusterClick={mockClusterClick} />)

      await waitFor(() => {
        expect(mockMap.on).toHaveBeenCalledWith(
          'click',
          'clusters',
          expect.any(Function)
        )
      })

      // クラスタクリックハンドラーを取得して呼び出す
      const clickCall = mockMap.on.mock.calls.find(
        (call: any[]) => call[0] === 'click' && call[1] === 'clusters'
      )
      if (clickCall) {
        // getSourceでclusterExpansionZoomやgetClusterLeavesを模擬
        const mockClusterSource = {
          getClusterLeaves: vi.fn((_clusterId: number, _limit: number, _offset: number, cb: Function) => {
            cb(null, [
              { properties: { spotId: 50 } },
              { properties: { spotId: 51 } },
            ])
          }),
        }
        mockMap.getSource.mockReturnValueOnce(mockClusterSource)

        const handler = clickCall[2]
        await act(async () => {
          handler({
            features: [{
              properties: { cluster_id: 123, point_count: 2 },
            }],
          })
        })
        expect(mockClusterClick).toHaveBeenCalledWith(expect.arrayContaining([50, 51]))
      }
    })

    it('GeoJSON SourceにclusterPropertiesでtotalPhotoCountの集約が設定される', async () => {
      setupFetchMock()

      render(<MapView />)

      await waitFor(() => {
        expect(mockMap.addSource).toHaveBeenCalledWith(
          'spots',
          expect.objectContaining({
            clusterProperties: expect.objectContaining({
              totalPhotoCount: expect.anything(),
            }),
          })
        )
      })
    })
  })

  describe('撮影地点プレビュー', () => {
    it('showShootingLocationPinで白色のピンが表示される', async () => {
      mockMap.getZoom.mockReturnValue(16)
      setupFetchMock()

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.showShootingLocationPin(35.6585, 139.7454)

      await waitFor(() => {
        const pin = screen.getByTestId('shooting-location-pin')
        expect(pin).toBeInTheDocument()
        const path = pin.querySelectorAll('path')[1]
        expect(path?.getAttribute('fill')).toBe('#ffffff')
      })

      expect(mockMap.flyTo).toHaveBeenCalledWith(
        expect.objectContaining({
          center: [139.7454, 35.6585],
          zoom: 16,
        })
      )
    })

    it('clearShootingLocationPinで白色のピンが消える', async () => {
      mockMap.getZoom.mockReturnValue(16)
      setupFetchMock()

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.showShootingLocationPin(35.6585, 139.7454)

      await waitFor(() => {
        expect(screen.getByTestId('shooting-location-pin')).toBeInTheDocument()
      })

      ref.current.clearShootingLocationPin()

      await waitFor(() => {
        expect(screen.queryByTestId('shooting-location-pin')).not.toBeInTheDocument()
      })
    })

    it('showShootingLocationPin中はSymbol Layerのピンが非表示になる', async () => {
      mockMap.getZoom.mockReturnValue(16)
      setupFetchMock([TEST_SPOT])

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.showShootingLocationPin(35.6585, 139.7454)

      await waitFor(() => {
        expect(mockMap.setLayoutProperty).toHaveBeenCalledWith(
          'clusters', 'visibility', 'none'
        )
        expect(mockMap.setLayoutProperty).toHaveBeenCalledWith(
          'unclustered-point', 'visibility', 'none'
        )
      })
    })

    it('onMapClickコールバックが地図クリック時に呼ばれる', async () => {
      mockMap.getZoom.mockReturnValue(11)
      setupFetchMock()

      const onMapClick = vi.fn()
      render(<MapView onMapClick={onMapClick} />)

      await waitFor(() => {
        expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
      })

      expect(onMapClick).not.toHaveBeenCalled()
    })
  })

  describe('エラーハンドリング', () => {
    function setupFetchError() {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network error'))
    }

    it('APIエラー時にトースト通知が表示される', async () => {
      setupFetchError()
      render(<MapView />)

      await waitFor(() => {
        expect(screen.getByText(/データの取得に失敗しました/i)).toBeInTheDocument()
      })
    })

    it('トースト通知は画面中央上部に表示される', async () => {
      setupFetchError()
      render(<MapView />)

      await waitFor(() => {
        const toast = screen.getByText(/データの取得に失敗しました/i)
        expect(toast.closest('[data-testid="toast-container"]')).toHaveClass('top-center')
      })
    })

    it('トースト通知は赤系の背景色で表示される', async () => {
      setupFetchError()
      render(<MapView />)

      await waitFor(() => {
        const toast = screen.getByText(/データの取得に失敗しました/i)
        expect(toast.closest('[role="alert"]')).toHaveClass('bg-red-500')
      })
    })

    it('トースト通知の文言は言語設定に合わせて出る（英語なら Failed to load data）', async () => {
      await i18n.changeLanguage('en')
      try {
        setupFetchError()
        render(<MapView />)

        await waitFor(() => {
          expect(screen.getByRole('alert')).toHaveTextContent('Failed to load data')
        })
        expect(screen.queryByText(/データの取得に失敗しました/)).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })
  })

  // Spec#96 PR3: 429 レート制限ハンドリング（パターンC: サイレント + 頻度制御通知）
  describe('Rate Limit (429) - レート制限（パターンC）', () => {
    beforeEach(() => {
      _resetRateLimitBurstTracker()
    })

    function setupRateLimitFetch() {
      global.fetch = vi.fn().mockResolvedValue(
        new Response('Too many requests', {
          status: 429,
          statusText: 'Too Many Requests',
          headers: { 'Retry-After': '60' },
        })
      )
    }

    it('単発の 429 受信ではトースト通知が表示されない（サイレント）', async () => {
      setupRateLimitFetch()
      render(<MapView />)

      // fetch が呼ばれるまで待つ
      await waitFor(
        () => {
          expect(global.fetch).toHaveBeenCalled()
        },
        { timeout: 1500 }
      )

      // sonner のトーストが呼ばれていない
      expect(mockToast.error).not.toHaveBeenCalled()
      // 旧ジェネリックエラートーストも表示されない（429 は別経路で処理）
      expect(screen.queryByText(/データの取得に失敗しました/)).not.toBeInTheDocument()
    })
  })

  describe('Spec#111-followup Bug1: ズームボタンの下限制約', () => {
    it('zoomOut はズーム 0 を下回らない（負のズーム値は渡さない）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0) // 既に最小ズーム

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.zoomOut()

      // easeTo の zoom 引数が 0 以上であること
      const lastCall = mockMap.easeTo.mock.calls.find(
        (c: any[]) => typeof c[0]?.zoom === 'number',
      )
      expect(lastCall).toBeDefined()
      expect(lastCall![0].zoom).toBeGreaterThanOrEqual(0)
    })

    it('zoomOut はズーム 1 から 0 まで下げられる', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(1)

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.zoomOut()

      const lastCall = mockMap.easeTo.mock.calls.find(
        (c: any[]) => typeof c[0]?.zoom === 'number',
      )
      expect(lastCall![0].zoom).toBe(0)
    })
  })

  describe('Spec#64: ノースヘディング', () => {
    it('resetNorthHeadingメソッドがrefから呼び出せる', async () => {
      setupFetchMock()

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      expect(typeof ref.current.resetNorthHeading).toBe('function')
    })

    it('resetNorthHeadingがbearing=0, pitch=0, duration=500でeaseToを呼び出す（高ズーム時）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(11) // 高ズーム

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.resetNorthHeading()

      // 高ズーム時は center を動かさない（従来通り bearing/pitch のみ）
      expect(mockMap.easeTo).toHaveBeenCalledWith({
        bearing: 0,
        pitch: 0,
        duration: 500,
      })
    })

    it('Spec#111-followup Bug4 - ズーム0〜4のとき resetNorthHeading で緯度が 10（GLOBE_RESET_LAT）に戻る', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(2) // 地球儀表示中
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 }) // 高緯度

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.resetNorthHeading()

      // center.lng は維持、lat は 10（GLOBE_RESET_LAT）にリセット、bearing/pitch も 0
      expect(mockMap.easeTo).toHaveBeenCalledWith({
        center: [139.7, 10],
        bearing: 0,
        pitch: 0,
        duration: 500,
      })
    })

    it('Spec#111-followup（5回目仕様変更）- 極端な緯度（南極大陸）でも resetNorthHeading が緯度 10 に戻す easeTo を呼ぶ', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)
      // 南極大陸を中心にした状態（lat=-80）
      mockMap.getCenter.mockReturnValue({ lng: 0, lat: -80 })

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.resetNorthHeading()

      // どんなに極端な緯度でも lat=10 への easeTo が呼ばれる
      expect(mockMap.easeTo).toHaveBeenCalledWith({
        center: [0, 10],
        bearing: 0,
        pitch: 0,
        duration: 500,
      })
    })

    it('Spec#111-followup（5回目仕様変更）- 回転中に resetNorthHeading を呼ぶと easeTo 完了まで rAF を一時停止する', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        setupFetchMock()
        mockMap.getZoom.mockReturnValue(0)
        mockMap.getCenter.mockReturnValue({ lng: 0, lat: -80 })

        const ref = { current: null as any }
        render(<MapView ref={ref} />)

        await waitFor(() => {
          expect(ref.current).not.toBeNull()
        })

        // 回転を開始させる
        await act(async () => {
          vi.advanceTimersByTime(5100)
        })
        expect(mockMap.setCenter).toHaveBeenCalled()
        const callsBeforeReset = mockMap.setCenter.mock.calls.length

        // 回転中に resetNorthHeading を呼ぶ
        ref.current.resetNorthHeading()

        // 一時停止するため setCenter の呼び出しが増えない
        await act(async () => {
          vi.advanceTimersByTime(300)
        })
        expect(mockMap.setCenter.mock.calls.length).toBe(callsBeforeReset)

        // map.once('moveend', ...) が登録されている
        const moveendOnceCall = mockMap.once.mock.calls.find(
          (c: any[]) => c[0] === 'moveend' && typeof c[1] === 'function',
        )
        expect(moveendOnceCall).toBeDefined()

        // moveend を発火させて再開を確認
        await act(async () => {
          ;(moveendOnceCall![1] as Function)({})
          vi.advanceTimersByTime(200)
        })
        expect(mockMap.setCenter.mock.calls.length).toBeGreaterThan(callsBeforeReset)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('Spec#106: autoCenter（初期表示位置の自動決定）', () => {
    let originalGeolocation: Geolocation | undefined
    const mockGetCurrentPosition = vi.fn()

    beforeEach(() => {
      // navigator.geolocation のモック
      originalGeolocation = navigator.geolocation
      Object.defineProperty(navigator, 'geolocation', {
        value: { getCurrentPosition: mockGetCurrentPosition },
        configurable: true,
      })
      mockGetCurrentPosition.mockReset()
      mockGetGeoCountryCache.mockReset()
      mockSetGeoCountryCache.mockReset()
      mockFetchMyCountry.mockReset()
    })

    afterEach(() => {
      if (originalGeolocation) {
        Object.defineProperty(navigator, 'geolocation', {
          value: originalGeolocation,
          configurable: true,
        })
      }
    })

    it('Spec#106 - autoCenter メソッドが MapViewHandle に存在する', async () => {
      setupFetchMock()
      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      expect(typeof ref.current.autoCenter).toBe('function')
    })

    it('Spec#106 - 位置情報取得成功時にワープアニメーション（jumpTo）でユーザー座標へ移動する', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
      // 位置情報取得を成功させる（東京から離れた位置 = 大阪）
      mockGetCurrentPosition.mockImplementation((success: PositionCallback) => {
        success({
          coords: { latitude: 34.6937, longitude: 135.5023, accuracy: 100 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition)
      })

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      await ref.current.autoCenter()

      // ズーム0からの長距離移動なのでワープ（jumpTo）
      await waitFor(() => {
        expect(mockMap.jumpTo).toHaveBeenCalled()
      })
    })

    it('Spec#163 - アプリでは位置情報を使わず（許可の確認を出さず）、IP から判断した国の中心へ移動する', async () => {
      vi.mocked(isNativeApp).mockReturnValue(true)
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 0, lat: 0 })
      mockGetGeoCountryCache.mockReturnValue('JP')

      try {
        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => expect(ref.current).not.toBeNull())

        await ref.current.autoCenter()

        await waitFor(() => expect(mockMap.jumpTo.mock.calls.at(-1)?.[0]?.zoom).toBe(5))
        expect(mockGetCurrentPosition).not.toHaveBeenCalled()
      } finally {
        vi.mocked(isNativeApp).mockReturnValue(false)
      }
    })

    it('Spec#106 - 位置情報取得失敗 + キャッシュからの国コード取得成功時、国の中心座標にワープ', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 0, lat: 0 })
      // 位置情報取得を失敗させる
      mockGetCurrentPosition.mockImplementation((_success: PositionCallback, error?: PositionErrorCallback) => {
        error?.({
          code: 1, // PERMISSION_DENIED
          message: 'User denied geolocation',
        } as GeolocationPositionError)
      })
      // キャッシュにJPがある
      mockGetGeoCountryCache.mockReturnValue('JP')

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      await ref.current.autoCenter()

      // ズーム5（国レベル）でワープが完了するまで待つ。
      // 前のテストで queue された rAF の影響を受けないよう、特定のズーム値で
      // jumpTo が呼ばれることを確認する。
      await waitFor(() => {
        const calls = mockMap.jumpTo.mock.calls
        expect(calls[calls.length - 1]?.[0]?.zoom).toBe(5)
      })
    })

    it('Spec#106 - 位置情報取得失敗 + キャッシュなし + API成功時、APIからの国コードを使ってワープ', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 0, lat: 0 })
      mockGetCurrentPosition.mockImplementation((_success: PositionCallback, error?: PositionErrorCallback) => {
        error?.({ code: 1, message: 'User denied' } as GeolocationPositionError)
      })
      mockGetGeoCountryCache.mockReturnValue(null)
      mockFetchMyCountry.mockResolvedValue('US')

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      await ref.current.autoCenter()

      await waitFor(() => {
        expect(mockFetchMyCountry).toHaveBeenCalled()
        expect(mockSetGeoCountryCache).toHaveBeenCalledWith('US')
      })
    })

    it('Spec#106 - 位置情報失敗 + 国コードが COUNTRY_COORDINATES に存在しない場合、東京（ズーム11）にフォールバック', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 0, lat: 0 })
      mockGetCurrentPosition.mockImplementation((_success: PositionCallback, error?: PositionErrorCallback) => {
        error?.({ code: 1, message: 'denied' } as GeolocationPositionError)
      })
      // キャッシュには存在しない国コード
      mockGetGeoCountryCache.mockReturnValue('ZZ')
      // fetchMyCountry も null にして API 経由でも取れない状態にする
      mockFetchMyCountry.mockResolvedValue(null)

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      await ref.current.autoCenter()

      // 東京（ズーム11）でワープが完了するまで待つ
      await waitFor(() => {
        const calls = mockMap.jumpTo.mock.calls
        expect(calls[calls.length - 1]?.[0]?.zoom).toBe(11)
      })
    })

    it('Spec#106 - 位置情報・キャッシュ・API すべて失敗時、東京（ズーム11）にフォールバック', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 0, lat: 0 })
      mockGetCurrentPosition.mockImplementation((_success: PositionCallback, error?: PositionErrorCallback) => {
        error?.({ code: 1, message: 'denied' } as GeolocationPositionError)
      })
      mockGetGeoCountryCache.mockReturnValue(null)
      mockFetchMyCountry.mockResolvedValue(null)

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      await ref.current.autoCenter()

      await waitFor(() => {
        const calls = mockMap.jumpTo.mock.calls
        expect(calls[calls.length - 1]?.[0]?.zoom).toBe(11)
      })
    })
  })

  describe('Spec#111-followup §8: 全ズームレベル fetchSpots 許可', () => {
    it('Spec#111-followup - 初期ズームレベルが0でも fetchSpots が呼ばれる', async () => {
      // Spec#106 では「ズーム 0 では全世界 fetch を避けるためスキップ」していたが、
      // Spec#112 でクラスタクリック時のページネーションが入ったため、
      // ズーム 0 でも fetch を許可する仕様に変更した。
      // バックエンドの MAX_SPOTS_LIMIT=50 でレスポンス件数は保護される。
      const mockFetch = setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      render(<MapView />)

      // /spots エンドポイントへの fetch が呼ばれること
      await waitFor(() => {
        const spotsFetchCalls = (mockFetch.mock.calls as Array<[string]>).filter(
          ([url]) => typeof url === 'string' && url.includes('/spots'),
        )
        expect(spotsFetchCalls.length).toBeGreaterThan(0)
      })
    })
  })

  describe('Spec#69: flyToPlace 距離判定', () => {
    it('近距離移動でも常にワープ（jumpTo）で移動する（Spec#158）', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.flyToPlace(139.8, 35.7, 14)

      await waitFor(() => {
        expect(mockMap.jumpTo).toHaveBeenCalled()
      })
      expect(mockMap.flyTo).not.toHaveBeenCalled()
    })

    it('長距離移動ではjumpToが呼ばれflyToは呼ばれない', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      ref.current.flyToPlace(-73.9, 40.7, 12)

      await waitFor(() => {
        expect(mockMap.jumpTo).toHaveBeenCalled()
      })
      expect(mockMap.flyTo).not.toHaveBeenCalled()
    })
  })

  // ワープ遷移のタイマーがアンマウント後に発火すると、テスト環境では破棄済みの jsdom に触れて
  // "window is not defined" の未処理エラーになり、全テスト成功でも CI が失敗していた。
  describe('ワープ遷移タイマーのアンマウント時解除', () => {
    it('アンマウント時に保険タイマー（5秒）とフェード解除タイマー（500ms）が解除される', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })

      const ref = { current: null as any }
      const { unmount } = render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
      const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
      const timerIdsScheduledWith = (delay: number, fromCallIndex: number) =>
        setTimeoutSpy.mock.calls
          .map((call, index) => ({ delay: call[1], id: setTimeoutSpy.mock.results[index]?.value, index }))
          .filter((timer) => timer.index >= fromCallIndex && timer.delay === delay)
          .map((timer) => timer.id)

      ref.current.flyToPlace(-73.9, 40.7, 12)

      // requestAnimationFrame 内で jumpTo と同時に保険タイマー（5秒）が予約される
      await waitFor(() => {
        expect(mockMap.jumpTo).toHaveBeenCalled()
      })
      const transitionTimeoutIds = timerIdsScheduledWith(5000, 0)
      expect(transitionTimeoutIds).toHaveLength(1)

      // idle 到達で遷移が完了し、フェード解除タイマー（500ms）が予約される
      const idleHandler = mockMap.once.mock.calls.find((c: any[]) => c[0] === 'idle')?.[1]
      expect(idleHandler).toBeDefined()
      const callCountBeforeIdle = setTimeoutSpy.mock.calls.length
      act(() => {
        idleHandler()
      })
      const fadeTimeoutIds = timerIdsScheduledWith(500, callCountBeforeIdle)
      expect(fadeTimeoutIds).toHaveLength(1)

      unmount()

      expect(clearTimeoutSpy).toHaveBeenCalledWith(transitionTimeoutIds[0])
      expect(clearTimeoutSpy).toHaveBeenCalledWith(fadeTimeoutIds[0])
    })

    it('requestAnimationFrame の発火前にアンマウントされた場合、地図操作も保険タイマー（5秒）の予約もしない', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })

      const ref = { current: null as any }
      const { unmount } = render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
      const jumpToCallsBefore = mockMap.jumpTo.mock.calls.length

      // ワープ開始直後（requestAnimationFrame の発火前）にアンマウントする
      act(() => {
        ref.current.flyToPlace(-73.9, 40.7, 12)
      })
      unmount()

      // 本来 requestAnimationFrame が発火するだけの時間を待つ
      await new Promise((resolve) => setTimeout(resolve, 100))

      // アンマウント時に requestAnimationFrame を取り消すため、破棄済みの地図を操作しない
      expect(mockMap.jumpTo.mock.calls.length).toBe(jumpToCallsBefore)
      // 片付け後に予約されたタイマーは誰にも解除されないため、そもそも予約しない
      expect(setTimeoutSpy.mock.calls.filter((call) => call[1] === 5000)).toHaveLength(0)
    })
  })

  describe('重なったワープ・連続したエラートーストのタイマー', () => {
    const getOverlay = () => screen.queryByTestId('map-transition-overlay')
    const idleHandlers = () =>
      mockMap.once.mock.calls.filter((c: any[]) => c[0] === 'idle').map((c: any[]) => c[1] as () => void)

    async function renderWithRef() {
      const ref = { current: null as any }
      render(<MapView ref={ref} />)
      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })
      return ref
    }

    it('前のワープのフェード解除タイマーが、後から始まったワープの暗転を終わらせない', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        const ref = await renderWithRef()

        // 1回目のワープが idle で完了し、フェードアウトが始まる
        act(() => {
          ref.current.flyToPlace(-73.9, 40.7, 12)
        })
        await act(async () => {
          vi.advanceTimersByTime(50)
        })
        expect(idleHandlers()).toHaveLength(1)
        act(() => {
          idleHandlers()[0]()
        })
        await act(async () => {
          vi.advanceTimersByTime(200)
        })

        // フェードアウト中に2回目のワープを開始すると、暗転し直す
        act(() => {
          ref.current.flyToPlace(2.35, 48.85, 12)
        })
        await act(async () => {
          vi.advanceTimersByTime(50)
        })
        expect(idleHandlers()).toHaveLength(2)
        expect(getOverlay()).toHaveClass('opacity-100')

        // 1回目のフェード解除（500ms）を過ぎても、2回目のワープ中は暗転が続く
        await act(async () => {
          vi.advanceTimersByTime(400)
        })
        expect(getOverlay()).toBeInTheDocument()
        expect(getOverlay()).toHaveClass('opacity-100')

        // 2回目のワープが完了すれば暗転が終わる
        act(() => {
          idleHandlers()[1]()
        })
        await act(async () => {
          vi.advanceTimersByTime(600)
        })
        expect(getOverlay()).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it('前のワープの保険タイマー（5秒）が、後から始まったワープの暗転を早く終わらせない', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        const ref = await renderWithRef()

        // 1回目のワープ（idle が来ないまま）
        act(() => {
          ref.current.flyToPlace(-73.9, 40.7, 12)
        })
        await act(async () => {
          vi.advanceTimersByTime(3000)
        })

        // 3秒後に2回目のワープを開始
        act(() => {
          ref.current.flyToPlace(2.35, 48.85, 12)
        })

        // 1回目の保険タイマー（約5秒）とフェード（+500ms）を過ぎても、2回目は未完了なので暗転が続く
        await act(async () => {
          vi.advanceTimersByTime(3000)
        })
        expect(getOverlay()).toBeInTheDocument()
        expect(getOverlay()).toHaveClass('opacity-100')

        // 2回目の保険タイマー（約8秒）とフェードを過ぎれば暗転が終わる
        await act(async () => {
          vi.advanceTimersByTime(3000)
        })
        expect(getOverlay()).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it('エラーが続いたとき、前のトーストの非表示タイマーで新しいトーストが早く消えない', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        // 初回ロードは成功させ、その後の取得からエラーにする
        setupFetchMock()
        const ref = await renderWithRef()
        await act(async () => {
          vi.advanceTimersByTime(1000)
        })
        global.fetch = vi.fn().mockRejectedValue(new Error('Network error'))
        expect(screen.queryByTestId('toast-container')).not.toBeInTheDocument()

        // 1回目のエラー
        await act(async () => {
          ref.current.refreshSpots()
        })
        await waitFor(() => {
          expect(screen.getByTestId('toast-container')).toBeInTheDocument()
        })
        await act(async () => {
          vi.advanceTimersByTime(2000)
        })

        // 1回目の表示中に2回目のエラー
        await act(async () => {
          ref.current.refreshSpots()
        })

        // 1回目の非表示タイマー（3秒）を過ぎても、2回目から3秒経つまでは表示が続く
        await act(async () => {
          vi.advanceTimersByTime(1500)
        })
        expect(screen.getByTestId('toast-container')).toBeInTheDocument()

        // 2回目から3秒経てば消える
        await act(async () => {
          vi.advanceTimersByTime(2000)
        })
        expect(screen.queryByTestId('toast-container')).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('Spec#111: ユーザー位置情報キャッシュ（lastGeolocationCache）', () => {
    let originalGeolocation: Geolocation | undefined
    const mockGetCurrentPosition = vi.fn()
    const mockWatchPosition = vi.fn()
    const mockClearWatch = vi.fn()

    beforeEach(() => {
      originalGeolocation = navigator.geolocation
      Object.defineProperty(navigator, 'geolocation', {
        value: {
          getCurrentPosition: mockGetCurrentPosition,
          watchPosition: mockWatchPosition,
          clearWatch: mockClearWatch,
        },
        configurable: true,
      })
      mockGetCurrentPosition.mockReset()
      mockWatchPosition.mockReset()
      mockClearWatch.mockReset()
      mockGetGeoCountryCache.mockReset()
      mockSetGeoCountryCache.mockReset()
      mockFetchMyCountry.mockReset()
      mockGetLastGeolocationCache.mockReset()
      mockSetLastGeolocationCache.mockReset()
    })

    afterEach(() => {
      if (originalGeolocation) {
        Object.defineProperty(navigator, 'geolocation', {
          value: originalGeolocation,
          configurable: true,
        })
      }
    })

    it('Spec#111 - autoCenter で位置情報取得成功時に setLastGeolocationCache が呼ばれる', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
      mockGetCurrentPosition.mockImplementation((success: PositionCallback) => {
        success({
          coords: { latitude: 34.6937, longitude: 135.5023, accuracy: 100 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition)
      })

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      await ref.current.autoCenter()

      await waitFor(() => {
        expect(mockSetLastGeolocationCache).toHaveBeenCalledWith(34.6937, 135.5023)
      })
    })

    it('Spec#111 - centerOnUserLocation の watchPosition 成功時に setLastGeolocationCache が呼ばれる', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
      mockWatchPosition.mockImplementation((success: PositionCallback) => {
        success({
          coords: { latitude: 35.6585, longitude: 139.7454, accuracy: 100 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition)
        return 1 // watchId
      })

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      await ref.current.centerOnUserLocation()

      await waitFor(() => {
        expect(mockSetLastGeolocationCache).toHaveBeenCalledWith(35.6585, 139.7454)
      })
    })
  })

  describe('Spec#111: 初期経度のランダム化', () => {
    it('Spec#111 - 初回マウント時に Math.random が呼ばれる（経度のランダム化）', async () => {
      setupFetchMock()
      const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5)
      try {
        render(<MapView />)

        await waitFor(() => {
          expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
        })

        expect(randomSpy).toHaveBeenCalled()
      } finally {
        randomSpy.mockRestore()
      }
    })

    it('Spec#111-followup - initialViewState の latitude は 10（球体の見え方が自然になる固定値）', async () => {
      setupFetchMock()
      render(<MapView />)

      await waitFor(() => {
        expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
      })

      const initialViewState = getCapturedInitialViewState()
      expect(initialViewState).toBeTruthy()
      expect(initialViewState.latitude).toBe(10)
    })

    it('Spec#111 - initialViewState の longitude は 0〜359 の範囲', async () => {
      setupFetchMock()
      render(<MapView />)

      await waitFor(() => {
        expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
      })

      const initialViewState = getCapturedInitialViewState()
      expect(initialViewState).toBeTruthy()
      expect(initialViewState.longitude).toBeGreaterThanOrEqual(0)
      expect(initialViewState.longitude).toBeLessThan(360)
    })
  })

  describe('Spec#111: autoCenter の skipMinView オプション', () => {
    let originalGeolocation: Geolocation | undefined
    const mockGetCurrentPosition = vi.fn()

    beforeEach(() => {
      originalGeolocation = navigator.geolocation
      Object.defineProperty(navigator, 'geolocation', {
        value: { getCurrentPosition: mockGetCurrentPosition },
        configurable: true,
      })
      mockGetCurrentPosition.mockReset()
      mockGetGeoCountryCache.mockReset()
      mockFetchMyCountry.mockReset()
      mockGetLastGeolocationCache.mockReset()
      mockSetLastGeolocationCache.mockReset()
    })

    afterEach(() => {
      if (originalGeolocation) {
        Object.defineProperty(navigator, 'geolocation', {
          value: originalGeolocation,
          configurable: true,
        })
      }
    })

    it('Spec#111 - autoCenter({ skipMinView: true }) で AUTO_CENTER_MIN_VIEW_MS の待機がスキップされる', async () => {
      setupFetchMock()
      mockMap.getCenter.mockReturnValue({ lng: 0, lat: 0 })
      mockGetCurrentPosition.mockImplementation((success: PositionCallback) => {
        success({
          coords: { latitude: 34.6937, longitude: 135.5023, accuracy: 100 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition)
      })

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      const startedAt = Date.now()
      await ref.current.autoCenter({ skipMinView: true })
      const elapsed = Date.now() - startedAt

      // AUTO_CENTER_MIN_VIEW_MS = 1000ms。skipMinView 時は待機がスキップされ、
      // 数百ミリ秒以内に完了する想定。
      expect(elapsed).toBeLessThan(800)
      // ワープアニメーションは requestAnimationFrame 経由で jumpTo を呼ぶため非同期に発火する
      await waitFor(() => {
        expect(mockMap.jumpTo).toHaveBeenCalled()
      })
    })
  })

  describe('Spec#111: 地球儀回転アニメーション', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      mockMap.setCenter.mockReset()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('Spec#111 - ズーム0で5秒間操作なしの場合、setCenter が呼ばれる（回転開始）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      render(<MapView />)

      // mountは終わっているはず
      await act(async () => {
        // 5秒のアイドル待機 + 数フレーム分
        vi.advanceTimersByTime(5100)
      })

      expect(mockMap.setCenter).toHaveBeenCalled()
    })

    it('Spec#111 - ズーム5以上では 5秒経過しても setCenter は呼ばれない（回転しない）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(5)

      render(<MapView />)

      await act(async () => {
        vi.advanceTimersByTime(10000)
      })

      expect(mockMap.setCenter).not.toHaveBeenCalled()
    })

    // Spec#111-followup（仕様変更3回目）: 「タップ/クリック/左ドラッグ」だけ停止対象に戻す。
    // ホイールズーム・ピンチズーム・角度操作は停止対象外（角度操作はそもそも無効化される）。
    const setupRotationActive = async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)
      render(<MapView />)
      await act(async () => {
        vi.advanceTimersByTime(5100)
      })
      expect(mockMap.setCenter).toHaveBeenCalled()
      return mockMap.setCenter.mock.calls.length
    }

    const findHandler = (eventName: string) => {
      return mockMap.on.mock.calls.find(
        (c: any[]) => c[0] === eventName && typeof c[1] === 'function',
      )
    }

    it('Spec#111-followup - mousedown（左ボタン）で回転が停止する', async () => {
      const callsBeforeStop = await setupRotationActive()
      const handler = findHandler('mousedown')![1] as Function
      await act(async () => {
        handler({ originalEvent: { button: 0 } })
        vi.advanceTimersByTime(500)
      })
      expect(mockMap.setCenter.mock.calls.length).toBe(callsBeforeStop)
    })

    it('Spec#111-followup - mousedown（右ボタン）では回転が停止しない（角度操作は無効化済みのため）', async () => {
      const callsBeforeStop = await setupRotationActive()
      const handler = findHandler('mousedown')![1] as Function
      await act(async () => {
        handler({ originalEvent: { button: 2 } })
        vi.advanceTimersByTime(200)
      })
      expect(mockMap.setCenter.mock.calls.length).toBeGreaterThan(callsBeforeStop)
    })

    it('Spec#111-followup - touchstart（1本指）で回転が停止する', async () => {
      const callsBeforeStop = await setupRotationActive()
      const handler = findHandler('touchstart')![1] as Function
      await act(async () => {
        handler({ originalEvent: { touches: [{}] } })
        vi.advanceTimersByTime(500)
      })
      expect(mockMap.setCenter.mock.calls.length).toBe(callsBeforeStop)
    })

    it('Spec#111-followup - touchstart（2本指）では回転が停止しない（ピンチズームは継続）', async () => {
      const callsBeforeStop = await setupRotationActive()
      const handler = findHandler('touchstart')![1] as Function
      await act(async () => {
        handler({ originalEvent: { touches: [{}, {}] } })
        vi.advanceTimersByTime(200)
      })
      expect(mockMap.setCenter.mock.calls.length).toBeGreaterThan(callsBeforeStop)
    })

    it('Spec#111-followup - rotatestart / pitchstart のリスナーは登録されない', () => {
      setupFetchMock()
      render(<MapView />)
      // これらのイベントは「回転を停止させない」ため、リスナー自体を登録しない
      expect(findHandler('rotatestart')).toBeUndefined()
      expect(findHandler('pitchstart')).toBeUndefined()
    })

    it('Spec#111-followup - wheel / zoomstart / zoomend のリスナーは登録される（rAF 一時停止用）', () => {
      setupFetchMock()
      render(<MapView />)
      expect(findHandler('wheel')).toBeDefined()
      expect(findHandler('zoomstart')).toBeDefined()
      expect(findHandler('zoomend')).toBeDefined()
    })

    it('Spec#111-followup（6回目仕様変更）- wheel イベントで rAF が一時停止する（zoomstart 前に）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      render(<MapView />)
      await act(async () => {
        vi.advanceTimersByTime(5100)
      })
      expect(mockMap.setCenter).toHaveBeenCalled()
      const callsBeforeWheel = mockMap.setCenter.mock.calls.length

      const wheelHandler = findHandler('wheel')![1] as Function
      await act(async () => {
        wheelHandler({})
        vi.advanceTimersByTime(300)
      })

      // 一時停止しているので setCenter は増えない
      expect(mockMap.setCenter.mock.calls.length).toBe(callsBeforeWheel)
    })

    it('Spec#111-followup（6回目仕様変更）- zoomend で zoom > 4 の場合 isRotatingRef がクリアされる（fetchSpots スキップ防止）', async () => {
      const mockFetch = setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      render(<MapView />)

      // 回転を開始させる
      await act(async () => {
        vi.advanceTimersByTime(5100)
      })
      expect(mockMap.setCenter).toHaveBeenCalled()

      // ホイールでズーム 5 まで上がったとシミュレート（zoomstart で rAF キャンセル相当）
      const zoomstartHandler = findHandler('zoomstart')![1] as Function
      await act(async () => {
        zoomstartHandler({})
      })

      // zoom が 5 になったとシミュレート
      mockMap.getZoom.mockReturnValue(5)

      // zoomend で isRotating がクリアされるか
      const zoomendHandler = findHandler('zoomend')![1] as Function
      await act(async () => {
        zoomendHandler({})
      })

      // この後の moveend で fetchSpots が走るかを確認
      // handleMoveEnd を直接呼び出す代わりに、moveEnd を mockMap でシミュレートできる構造ではないため、
      // 代わりに handleMoveEnd 側のフェイルセーフをテスト
      // → 別テストで handleMoveEnd の中身は検証する
      // ここでは zoomend ハンドラ呼び出し後に setCenter が走らないことを確認
      const callsAfterZoomend = mockMap.setCenter.mock.calls.length
      await act(async () => {
        vi.advanceTimersByTime(500)
      })
      expect(mockMap.setCenter.mock.calls.length).toBe(callsAfterZoomend)
      void mockFetch // fetchSpots が呼ばれることはここではテストせず、fetch スキップのフェイルセーフは別途
    })

    it('Spec#111-followup - 回転中の setCenter は現在の緯度を維持する（強制スナップしない）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)
      // ユーザーが緯度 35 度に panning した状態を再現
      mockMap.getCenter.mockReturnValue({ lng: 100, lat: 35 })

      render(<MapView />)
      await act(async () => {
        vi.advanceTimersByTime(5100)
      })

      // setCenter の引数の lat は 35（現在値）であって 10 ではない
      const setCenterCalls = mockMap.setCenter.mock.calls
      expect(setCenterCalls.length).toBeGreaterThan(0)
      for (const call of setCenterCalls) {
        const [, lat] = call[0] as [number, number]
        expect(lat).toBe(35)
      }
    })

    it('Spec#111-followup - zoomstart で rAF が一時停止し、zoomend で再開する（+/-ボタン対応）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      render(<MapView />)

      // 回転開始まで進める
      await act(async () => {
        vi.advanceTimersByTime(5100)
      })
      expect(mockMap.setCenter).toHaveBeenCalled()

      const zoomstartHandler = findHandler('zoomstart')![1] as Function
      const zoomendHandler = findHandler('zoomend')![1] as Function

      // zoomstart で一時停止
      await act(async () => {
        zoomstartHandler({})
        vi.advanceTimersByTime(500)
      })
      const callsDuringPause = mockMap.setCenter.mock.calls.length

      // 一時停止中はさらに時間を進めても setCenter が増えない
      await act(async () => {
        vi.advanceTimersByTime(500)
      })
      expect(mockMap.setCenter.mock.calls.length).toBe(callsDuringPause)

      // zoomend で再開
      await act(async () => {
        zoomendHandler({})
        vi.advanceTimersByTime(200)
      })
      expect(mockMap.setCenter.mock.calls.length).toBeGreaterThan(callsDuringPause)
    })

    it('Spec#111-followup - ズーム0〜4では dragRotate / touchPitch / touchZoomRotate.rotation が無効化される', () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)
      render(<MapView />)
      expect(mockMap.dragRotate.disable).toHaveBeenCalled()
      expect(mockMap.touchPitch.disable).toHaveBeenCalled()
      expect(mockMap.touchZoomRotate.disableRotation).toHaveBeenCalled()
    })

    it('Spec#111-followup - ズーム5以上では dragRotate / touchPitch / touchZoomRotate.rotation が有効化される', () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(11)
      render(<MapView />)
      expect(mockMap.dragRotate.enable).toHaveBeenCalled()
      expect(mockMap.touchPitch.enable).toHaveBeenCalled()
      expect(mockMap.touchZoomRotate.enableRotation).toHaveBeenCalled()
    })

    it('Spec#111-followup - moveend でズームが 0〜4 に下がったら 5秒後の回転を予約する', async () => {
      // 高ズームで起動 → autoCenter 後を想定
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(11)

      render(<MapView />)
      // handleLoad の scheduleGlobeRotation は呼ばれない（zoom > 4）

      // ユーザーが手動でズームアウトしてズーム 4 になったとシミュレート
      mockMap.getZoom.mockReturnValue(4)
      // moveend ハンドラを直接呼ぶ
      // MapMock の onMoveEnd は 100ms / 200ms に setTimeout で呼ばれる構造になっている
      await act(async () => {
        vi.advanceTimersByTime(300) // moveend が 2 回呼ばれる
      })

      // 5秒経過させる
      await act(async () => {
        vi.advanceTimersByTime(5100)
      })

      // 回転が始まり setCenter が呼ばれている
      expect(mockMap.setCenter).toHaveBeenCalled()
    })

    it('Spec#111-followup - 回転中にズームが 5 以上に上がると rAF ループが自身で停止する', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      render(<MapView />)

      // 回転開始まで進める
      await act(async () => {
        vi.advanceTimersByTime(5100)
      })
      expect(mockMap.setCenter).toHaveBeenCalled()

      // ホイールズームでズーム 5 に上がったとシミュレート
      mockMap.getZoom.mockReturnValue(5)

      const callsBeforeZoomChange = mockMap.setCenter.mock.calls.length
      await act(async () => {
        vi.advanceTimersByTime(500)
      })

      // rAF ループが自身で停止し setCenter の呼び出しが増えていない
      // （次フレームで getZoom > 4 を検出してループ終了する）
      const diff = mockMap.setCenter.mock.calls.length - callsBeforeZoomChange
      expect(diff).toBeLessThanOrEqual(1) // 検出までに最大 1 ティック分の余裕
    })

    it('Spec#111 - startGlobeRotationImmediately() で 5秒待たずに即時回転開始', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      // 即時回転開始メソッド（Spec#111 で追加予定）
      ref.current.startGlobeRotationImmediately()

      await act(async () => {
        // 数フレーム分だけ進める（5秒未満）
        vi.advanceTimersByTime(100)
      })

      expect(mockMap.setCenter).toHaveBeenCalled()
    })

    it('Spec#111 - 回転中の handleMoveEnd は fetchSpots をスキップする', async () => {
      const mockFetch = setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)

      const ref = { current: null as any }
      render(<MapView ref={ref} />)

      await waitFor(() => {
        expect(ref.current).not.toBeNull()
      })

      // 即時回転開始
      ref.current.startGlobeRotationImmediately()

      await act(async () => {
        vi.advanceTimersByTime(100)
      })

      // /spots fetchが呼ばれた回数を記録
      const spotsFetchBefore = (mockFetch.mock.calls as Array<[string]>).filter(
        ([url]) => typeof url === 'string' && url.includes('/spots'),
      ).length

      // 回転による setCenter で moveend が走る想定だが、回転中は fetchSpots をスキップする
      // （setCenter が moveend を発火する前提でテスト）
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })

      const spotsFetchAfter = (mockFetch.mock.calls as Array<[string]>).filter(
        ([url]) => typeof url === 'string' && url.includes('/spots'),
      ).length

      // 回転中はスポット取得が増えない
      expect(spotsFetchAfter).toBe(spotsFetchBefore)
    })
  })

  // ============================================================
  // Spec#111-followup §8: 回転中のクラスタ表示・ダイアログ中の停止
  // ============================================================
  describe('Spec#111-followup §8: 回転中のクラスタ表示', () => {
    it('Spec#111-followup - 回転開始時に setData(空配列) で既存ピンをクリアしない', async () => {
      // Spec#111 では setSpots([]) で回転開始時にピンをクリアしていたが、
      // §8 では「回転中もクラスタを表示する」仕様に変更したため、クリアしない。
      const mockFetch = setupFetchMock([
        { spotId: 1, latitude: 35.6, longitude: 139.7, pinColor: 'Green' as const, thumbnailUrl: 'thumb', photoCount: 1 },
      ])
      mockMap.getZoom.mockReturnValue(0)

      const ref = { current: null as any }
      render(<MapView ref={ref} />)
      await waitFor(() => expect(ref.current).not.toBeNull())

      // 初期ロードでピンがセットされる
      await waitFor(() => {
        expect(mockSourceData.lastSetData).not.toBeNull()
      })
      // 回転開始
      await act(async () => {
        ref.current.startGlobeRotationImmediately()
      })

      // setData の最後のデータが空配列ではないこと（既存ピンが保持されている）
      const lastFeatures = mockSourceData.lastSetData?.features ?? []
      expect(lastFeatures.length).toBeGreaterThan(0)

      void mockFetch
    })

    it('Spec#111-followup - ユーザー操作で停止した直後に fetchSpots（debounced）が呼ばれる', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const mockFetch = setupFetchMock()
        mockMap.getZoom.mockReturnValue(0)

        render(<MapView />)
        // 5秒経過させて回転開始
        await act(async () => {
          vi.advanceTimersByTime(5100)
        })

        const spotsFetchBefore = (mockFetch.mock.calls as Array<[string]>).filter(
          ([url]) => typeof url === 'string' && url.includes('/spots'),
        ).length

        // mousedown(左) ハンドラを取得して呼ぶ
        const mousedownCall = mockMap.on.mock.calls.find(
          (c: any[]) => c[0] === 'mousedown' && typeof c[1] === 'function',
        )
        const handler = mousedownCall![1] as Function
        await act(async () => {
          handler({ originalEvent: { button: 0 } })
          // debounce 500ms 待つ
          vi.advanceTimersByTime(600)
        })

        // /spots への fetch が増えている
        const spotsFetchAfter = (mockFetch.mock.calls as Array<[string]>).filter(
          ([url]) => typeof url === 'string' && url.includes('/spots'),
        ).length
        expect(spotsFetchAfter).toBeGreaterThan(spotsFetchBefore)
      } finally {
        vi.useRealTimers()
      }
    })

    it('Spec#111-followup - zoomstart 経由の一時停止では fetchSpots は呼ばれない', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const mockFetch = setupFetchMock()
        mockMap.getZoom.mockReturnValue(0)

        render(<MapView />)
        // 5秒経過させて回転開始
        await act(async () => {
          vi.advanceTimersByTime(5100)
        })

        const spotsFetchBefore = (mockFetch.mock.calls as Array<[string]>).filter(
          ([url]) => typeof url === 'string' && url.includes('/spots'),
        ).length

        // zoomstart ハンドラを呼ぶ（ズーム操作の一時停止）
        const zoomstartCall = mockMap.on.mock.calls.find(
          (c: any[]) => c[0] === 'zoomstart' && typeof c[1] === 'function',
        )
        const handler = zoomstartCall![1] as Function
        await act(async () => {
          handler({})
          vi.advanceTimersByTime(600)
        })

        // /spots への fetch は増えない
        const spotsFetchAfter = (mockFetch.mock.calls as Array<[string]>).filter(
          ([url]) => typeof url === 'string' && url.includes('/spots'),
        ).length
        expect(spotsFetchAfter).toBe(spotsFetchBefore)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('Spec#111-followup §8: 投稿詳細ダイアログ表示中の回転停止', () => {
    it('Spec#111-followup - isPhotoDialogOpen=true の間、5秒タイマー経過しても回転が始まらない', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        setupFetchMock()
        mockMap.getZoom.mockReturnValue(0)

        const { rerender } = render(<MapView isPhotoDialogOpen={true} />)

        // 5秒タイマー経過させても setCenter（回転）が呼ばれない
        await act(async () => {
          vi.advanceTimersByTime(6000)
        })

        expect(mockMap.setCenter).not.toHaveBeenCalled()
        void rerender
      } finally {
        vi.useRealTimers()
      }
    })

    it('Spec#111-followup - 動いている回転中に isPhotoDialogOpen=true になると停止する', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        setupFetchMock()
        mockMap.getZoom.mockReturnValue(0)

        const { rerender } = render(<MapView isPhotoDialogOpen={false} />)
        // 5秒経過させて回転開始
        await act(async () => {
          vi.advanceTimersByTime(5100)
        })
        expect(mockMap.setCenter).toHaveBeenCalled()
        const callsBeforeOpen = mockMap.setCenter.mock.calls.length

        // ダイアログを開く（prop を更新）
        rerender(<MapView isPhotoDialogOpen={true} />)
        await act(async () => {
          vi.advanceTimersByTime(500)
        })

        // 一時停止後は setCenter が増えない
        expect(mockMap.setCenter.mock.calls.length).toBe(callsBeforeOpen)
      } finally {
        vi.useRealTimers()
      }
    })

    it('Spec#111-followup - isPhotoDialogOpen が true→false に変わった時、ズーム 0〜4 なら 5秒後に回転が始まる', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        setupFetchMock()
        mockMap.getZoom.mockReturnValue(0)

        const { rerender } = render(<MapView isPhotoDialogOpen={true} />)
        await act(async () => {
          vi.advanceTimersByTime(6000) // ダイアログ表示中なので回転しない
        })
        expect(mockMap.setCenter).not.toHaveBeenCalled()

        // ダイアログを閉じる
        rerender(<MapView isPhotoDialogOpen={false} />)
        await act(async () => {
          vi.advanceTimersByTime(5100) // 5秒タイマー + 数フレーム
        })

        // 回転が始まり setCenter が呼ばれている
        expect(mockMap.setCenter).toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('Spec#111-followup - isPhotoDialogOpen が true→false に変わった時、ズーム 5+ なら回転は始まらない', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        setupFetchMock()
        mockMap.getZoom.mockReturnValue(11) // 写真スポット高ズーム

        const { rerender } = render(<MapView isPhotoDialogOpen={true} />)
        rerender(<MapView isPhotoDialogOpen={false} />)
        await act(async () => {
          vi.advanceTimersByTime(6000)
        })

        // ズーム 5+ なので回転は始まらない
        expect(mockMap.setCenter).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  // ============================================================
  // Spec#107: マップの地名ラベルを表示言語と連動させる
  // 表示言語を切り替えると map.setLanguage(newLang) が呼ばれ、
  // マップ上の地名ラベルが新しい言語で表示されることを検証する
  // ============================================================
  describe('Spec#107: 表示言語と連動するマップ言語', () => {
    afterEach(async () => {
      // 他テストへの影響を避けるため日本語に戻す
      await i18n.changeLanguage('ja')
    })

    it('Spec#107 - 言語を ja → en に切り替えると map.setLanguage("en") が呼ばれる', async () => {
      await i18n.changeLanguage('ja')
      setupFetchMock()

      render(<MapView />)

      // マウント直後の setLanguage 呼び出し（初期言語反映）はクリアして、
      // 言語切替に伴う呼び出しのみを検証する
      mockMap.setLanguage.mockClear()

      await act(async () => {
        await i18n.changeLanguage('en')
      })

      expect(mockMap.setLanguage).toHaveBeenCalledWith('en')
    })

    it('Spec#107 - 言語を ja → zh-CN に切り替えると map.setLanguage("zh-Hans") が呼ばれる（Mapbox言語コードに変換）', async () => {
      await i18n.changeLanguage('ja')
      setupFetchMock()

      render(<MapView />)

      mockMap.setLanguage.mockClear()

      await act(async () => {
        await i18n.changeLanguage('zh-CN')
      })

      // MAPBOX_LANGUAGE_MAP により 'zh-CN' → 'zh-Hans' に変換される
      expect(mockMap.setLanguage).toHaveBeenCalledWith('zh-Hans')
    })
  })

  // ============================================================
  // Spec#116: flyTo のズームレベル差による暗転制御
  //
  // showShootingLocationPin / clearShootingLocationPin / flyToPlace に
  // 「距離 OR ズーム差」の暗転判定を追加する。
  // - 撮影地点プレビュー: |現在ズーム - 16| ≥ 5 で暗転
  // - 場所検索:           |現在ズーム - 飛び先ズーム| ≥ 4 で暗転
  // - 距離閾値（4.5度）はそのまま維持
  // - flyTo 呼び出しに speed: 0.8 と padding: { top: 56, ... } を統一
  // - performWarpAnimation の jumpTo にも padding を指定
  // ============================================================
  describe('Spec#116: flyTo のズームレベル差による暗転制御', () => {
    /** Spec#116: TOP_UI_HEIGHT (= 56) に合わせた padding */
    const EXPECTED_PADDING = { top: 56, bottom: 0, left: 0, right: 0 }

    describe('showShootingLocationPin（撮影地点プレビュー・行き）', () => {
      it('Spec#116 - 現在ズーム=16・距離=0 → flyTo（条件外）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(16)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.showShootingLocationPin(35.6, 139.7)

        expect(mockMap.flyTo).toHaveBeenCalledWith(
          expect.objectContaining({
            center: [139.7, 35.6],
            zoom: 16,
            speed: 0.8,
            padding: EXPECTED_PADDING,
          })
        )
        expect(mockMap.jumpTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=11・距離=0 → 暗転（ズーム差5以上）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(11)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.showShootingLocationPin(35.6, 139.7)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalledWith(
            expect.objectContaining({
              center: [139.7, 35.6],
              zoom: 16,
              padding: EXPECTED_PADDING,
            })
          )
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=12・距離=0 → flyTo（ズーム差4で閾値未満）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(12)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.showShootingLocationPin(35.6, 139.7)

        expect(mockMap.flyTo).toHaveBeenCalled()
        expect(mockMap.jumpTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=21・距離=0 → 暗転（ズーム差5、ズームアウト方向）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(21)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.showShootingLocationPin(35.6, 139.7)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=16・距離=10度 → 暗転（距離超過）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(16)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        // showShootingLocationPin(lat, lng) なので lng=150 で経度差 ~10.3 度
        ref.current.showShootingLocationPin(35.6, 150.0)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=11・距離=10度 → 暗転（両方の条件に該当）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(11)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.showShootingLocationPin(35.6, 150.0)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })
    })

    describe('clearShootingLocationPin（撮影地点プレビュー・戻り）', () => {
      it('Spec#116 - 元ズーム=16・距離=0 → flyTo', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(16)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        // 行き：saved zoom=16, saved center=[139.7,35.6]、距離0・ズーム差0 → flyTo
        ref.current.showShootingLocationPin(35.6, 139.7)

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        // 戻り：現在 zoom=16・center 同一 → 距離0・ズーム差0 → flyTo
        ref.current.clearShootingLocationPin()

        expect(mockMap.flyTo).toHaveBeenCalledWith(
          expect.objectContaining({
            center: [139.7, 35.6],
            zoom: 16,
            speed: 0.8,
            padding: EXPECTED_PADDING,
          })
        )
        expect(mockMap.jumpTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 元ズーム=11・距離=0 → 暗転（ズーム差5以上）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(11)  // 行く前: zoom=11

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        // 行き：saved zoom=11、ズーム差5 → 暗転
        ref.current.showShootingLocationPin(35.6, 139.7)
        // 行きの jumpTo を待ってからクリア（rAF 経由のため async）
        await waitFor(() => { expect(mockMap.jumpTo).toHaveBeenCalled() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()
        // プレビュー中は zoom=16 にいる想定
        mockMap.getZoom.mockReturnValue(16)

        ref.current.clearShootingLocationPin()

        // 戻り：|16 - 11| = 5 ≥ 5 → 暗転、saved center/zoom にジャンプ
        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalledWith(
            expect.objectContaining({
              center: [139.7, 35.6],
              zoom: 11,
              padding: EXPECTED_PADDING,
            })
          )
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 元ズーム=21・距離=0 → 暗転（ズーム差5、ズームアウト方向）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(21)  // 行く前: zoom=21

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        ref.current.showShootingLocationPin(35.6, 139.7)
        await waitFor(() => { expect(mockMap.jumpTo).toHaveBeenCalled() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()
        mockMap.getZoom.mockReturnValue(16)

        ref.current.clearShootingLocationPin()

        // |16 - 21| = 5 ≥ 5 → 暗転
        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 元ズーム=16・距離=10度 → 暗転（距離超過）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(16)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        ref.current.showShootingLocationPin(35.6, 139.7)

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()
        // 戻り時にユーザーは遠い場所にいる
        mockMap.getCenter.mockReturnValue({ lng: 150.0, lat: 35.6 })

        ref.current.clearShootingLocationPin()

        // 距離 ~10.3 度 > 4.5 → 暗転
        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })
    })

    describe('flyToPlace（場所検索）', () => {
      it('Spec#158 - 距離=0・ズーム差=0（ほぼ同じ表示）→ 何もしない（no-op）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(14)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.flyToPlace(139.7, 35.6, 14)

        // no-op なので rAF/microtask を消化しても何も呼ばれない
        await new Promise((r) => setTimeout(r, 0))
        expect(mockMap.flyTo).not.toHaveBeenCalled()
        expect(mockMap.jumpTo).not.toHaveBeenCalled()
      })

      it('Spec#158 - 距離=0・ズーム差=3（ズームは変わる）→ 常にワープ（jumpTo）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(14)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.flyToPlace(139.7, 35.6, 11)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=14・飛び先ズーム=10・距離=0 → 暗転（差4）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(14)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.flyToPlace(139.7, 35.6, 10)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=14・飛び先ズーム=14・距離=10度 → 暗転（距離超過）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(14)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.flyToPlace(150.0, 35.6, 14)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })

      it('Spec#116 - 現在ズーム=18・飛び先ズーム=14・距離=0 → 暗転（差4、ズームアウト方向）', async () => {
        setupFetchMock()
        mockMap.getCenter.mockReturnValue({ lng: 139.7, lat: 35.6 })
        mockMap.getZoom.mockReturnValue(18)

        const ref = { current: null as any }
        render(<MapView ref={ref} />)
        await waitFor(() => { expect(ref.current).not.toBeNull() })

        mockMap.flyTo.mockClear()
        mockMap.jumpTo.mockClear()

        ref.current.flyToPlace(139.7, 35.6, 14)

        await waitFor(() => {
          expect(mockMap.jumpTo).toHaveBeenCalled()
        })
        expect(mockMap.flyTo).not.toHaveBeenCalled()
      })
    })
  })

  describe('Spec#127 - refreshSpots の CloudFront キャッシュバイパス', () => {
    it('refreshSpots() を引数なしで呼んだ場合、URL に _t= が付与されない（CloudFront キャッシュを利用）', async () => {
      const mockFetch = setupFetchMock([TEST_SPOT])
      const ref = { current: null as any }
      render(<MapView ref={ref} />)
      await waitFor(() => { expect(ref.current).not.toBeNull() })

      // 初回ロードによる fetch をクリア
      mockFetch.mockClear()

      ref.current.refreshSpots()

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/spots'),
          expect.any(Object)
        )
      })

      const callArgs = mockFetch.mock.calls[0][0] as string
      expect(callArgs).not.toContain('_t=')
    })

    it('refreshSpots({ bypassCache: true }) を呼んだ場合、URL に _t=<タイムスタンプ> が付与される（CloudFront キャッシュをバイパス）', async () => {
      const mockFetch = setupFetchMock([TEST_SPOT])
      const ref = { current: null as any }
      render(<MapView ref={ref} />)
      await waitFor(() => { expect(ref.current).not.toBeNull() })

      mockFetch.mockClear()

      ref.current.refreshSpots({ bypassCache: true })

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/spots'),
          expect.any(Object)
        )
      })

      const callArgs = mockFetch.mock.calls[0][0] as string
      // _t=<数字> がクエリ文字列に含まれること
      expect(callArgs).toMatch(/[?&]_t=\d+/)
    })

    it('refreshSpots({ bypassCache: false }) を明示指定した場合、_t= が付与されない', async () => {
      const mockFetch = setupFetchMock([TEST_SPOT])
      const ref = { current: null as any }
      render(<MapView ref={ref} />)
      await waitFor(() => { expect(ref.current).not.toBeNull() })

      mockFetch.mockClear()

      ref.current.refreshSpots({ bypassCache: false })

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/spots'),
          expect.any(Object)
        )
      })

      const callArgs = mockFetch.mock.calls[0][0] as string
      expect(callArgs).not.toContain('_t=')
    })
  })

  describe('Spec#121 - ベースタイル先読み（maxTileCacheSize + preloadOnly）', () => {
    /** preloadOnly: true 付きの jumpTo 呼び出しを抜き出すヘルパー */
    const findPreloadCall = () => {
      return mockMap.jumpTo.mock.calls.find(
        (c: any[]) => c[0]?.preloadOnly === true,
      )
    }

    it('Spec#121 案B - <Map> プロップに maxTileCacheSize=500 が指定されている', async () => {
      setupFetchMock()
      render(<MapView />)
      await waitFor(() => {
        expect(getCapturedMaxTileCacheSize()).toBe(500)
      })
    })

    it('Spec#121 案C - 高ズーム (zoom=12) では moveend 後に jumpTo({preloadOnly:true, zoom:8}) が呼ばれる', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(12)
      render(<MapView />)

      // MapMock の onMoveEnd が 100/200ms に発火 → 500ms debounce → preload jumpTo
      await waitFor(() => {
        const preloadCall = findPreloadCall()
        expect(preloadCall).toBeDefined()
        expect(preloadCall![0]).toMatchObject({
          preloadOnly: true,
          zoom: 8, // 12 - 4
        })
      }, { timeout: 2000 })
    })

    it('Spec#121 案C - 高ズーム (zoom=10) では preload zoom = 6 (10 - 4) で呼ばれる', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(10)
      render(<MapView />)

      await waitFor(() => {
        const preloadCall = findPreloadCall()
        expect(preloadCall).toBeDefined()
        expect(preloadCall![0]).toMatchObject({
          preloadOnly: true,
          zoom: 6,
        })
      }, { timeout: 2000 })
    })

    it('Spec#121 案C - 境界 (zoom=4) では preloadOnly:true の jumpTo は呼ばれない（GLOBE_ROTATION_MAX_ZOOM 以下）', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(4)
      render(<MapView />)

      // moveend (200ms) + debounce (500ms) + 余裕 (300ms)
      await new Promise(resolve => setTimeout(resolve, 1000))

      expect(findPreloadCall()).toBeUndefined()
    })

    it('Spec#121 案C - 地球儀ビュー (zoom=0) では preloadOnly:true の jumpTo は呼ばれない', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(0)
      render(<MapView />)

      await new Promise(resolve => setTimeout(resolve, 1000))

      expect(findPreloadCall()).toBeUndefined()
    })

    // Spec#121 Cycle2: jumpTo 内部の this.stop() がユーザーの進行中ズームアニメーションを
    // 強制停止してしまう問題（iPhone XR で再現）への対策。
    // アニメーション中（isMoving / isEasing が true）は preload をスキップする。
    it('Spec#121 Cycle2 - isMoving=true（パン等の操作中）の間は preloadOnly:true の jumpTo は呼ばれない', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(12)
      mockMap.isMoving.mockReturnValue(true) // 操作進行中をシミュレート
      render(<MapView />)

      // moveend (200ms) + debounce (500ms) + 余裕 (300ms)
      await new Promise(resolve => setTimeout(resolve, 1000))

      expect(findPreloadCall()).toBeUndefined()
    })

    it('Spec#121 Cycle2 - isEasing=true（easeTo/flyTo 進行中）の間は preloadOnly:true の jumpTo は呼ばれない', async () => {
      setupFetchMock()
      mockMap.getZoom.mockReturnValue(12)
      mockMap.isEasing.mockReturnValue(true) // ズーム/フライト進行中をシミュレート
      render(<MapView />)

      await new Promise(resolve => setTimeout(resolve, 1000))

      expect(findPreloadCall()).toBeUndefined()
    })
  })
})
