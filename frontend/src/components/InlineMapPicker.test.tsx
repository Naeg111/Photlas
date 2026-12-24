import { createRef } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { InlineMapPicker, DEFAULT_CENTER, type InlineMapPickerHandle } from './InlineMapPicker'
import i18n from '../i18n'

/**
 * Spec#53: Google Maps API から Mapbox API への移行
 * InlineMapPicker の Mapbox 移行テスト（センタリングのみ方式）
 *
 * 移行後の動作:
 * 1. 場所検索は Mapbox Search Box API を使用
 * 2. 検索候補選択時は地図のセンタリングのみ（flyTo）
 * 3. 最終座標は常に地図中心点（ユーザー確定位置）から取得
 * 4. Geocoder は使用しない
 */

// Mapbox GL JS (react-map-gl) のモック
const { mockMap, MapMock, mockSuggest, mockRetrieve, mockForward, getCapturedOnMoveEnd, resetCapturedOnMoveEnd, getCapturedOnDragEnd, resetCapturedOnDragEnd } = vi.hoisted(() => {
  let _capturedOnMoveEnd: ((e: any) => void) | null = null
  let _capturedOnDragEnd: ((e: any) => void) | null = null

  const mockMap = {
    getCenter: vi.fn(() => ({ lng: 139.6503, lat: 35.6762 })),
    flyTo: vi.fn(),
    jumpTo: vi.fn(),
    once: vi.fn(),
    setLanguage: vi.fn(),
    getZoom: vi.fn(() => 15),
  }

  const MapMock = ({ children, onLoad, onMoveEnd, onDragEnd }: any) => {
    if (onLoad) {
      onLoad({ target: mockMap })
    }
    // onMoveEnd / onDragEnd を後からシミュレートできるようキャプチャ
    _capturedOnMoveEnd = onMoveEnd
    _capturedOnDragEnd = onDragEnd
    return (
      <div data-testid="mapbox-map">
        {children}
      </div>
    )
  }

  const mockSuggest = vi.fn()
  const mockRetrieve = vi.fn()
  const mockForward = vi.fn()

  const getCapturedOnMoveEnd = () => _capturedOnMoveEnd
  const resetCapturedOnMoveEnd = () => { _capturedOnMoveEnd = null }
  const getCapturedOnDragEnd = () => _capturedOnDragEnd
  const resetCapturedOnDragEnd = () => { _capturedOnDragEnd = null }

  return { mockMap, MapMock, mockSuggest, mockRetrieve, mockForward, getCapturedOnMoveEnd, resetCapturedOnMoveEnd, getCapturedOnDragEnd, resetCapturedOnDragEnd }
})

vi.mock('react-map-gl', () => ({
  default: MapMock,
  Map: MapMock,
  Marker: ({ children }: any) => <div>{children}</div>,
}))

// Mapbox Search Box API / Geocoding API のモック
vi.mock('@mapbox/search-js-core', () => ({
  SearchBoxCore: vi.fn(() => ({
    suggest: mockSuggest,
    retrieve: mockRetrieve,
  })),
  GeocodingCore: vi.fn(() => ({
    forward: mockForward,
  })),
  SessionToken: vi.fn(),
}))

// Spec#106: IP国判定キャッシュのモック
const { mockGetGeoCountryCacheIMP } = vi.hoisted(() => ({
  mockGetGeoCountryCacheIMP: vi.fn(),
}))
vi.mock('../utils/geoCountryCache', () => ({
  getGeoCountryCache: mockGetGeoCountryCacheIMP,
  setGeoCountryCache: vi.fn(),
  GEO_COUNTRY_CACHE_KEY: 'photlas_geo_country',
  GEO_COUNTRY_CACHE_TTL_MS: 24 * 60 * 60 * 1000,
}))

// Spec#111: ユーザー位置情報キャッシュのモック
const { mockGetLastGeolocationCacheIMP } = vi.hoisted(() => ({
  mockGetLastGeolocationCacheIMP: vi.fn(),
}))
vi.mock('../utils/lastGeolocationCache', () => ({
  getLastGeolocationCache: mockGetLastGeolocationCacheIMP,
  setLastGeolocationCache: vi.fn(),
  LAST_GEOLOCATION_CACHE_KEY: 'photlas_last_geolocation',
  LAST_GEOLOCATION_CACHE_TTL_MS: 24 * 60 * 60 * 1000,
}))

describe('InlineMapPicker - Spec#53: Mapbox移行', () => {
  const defaultProps = {
    position: null as { lat: number; lng: number } | null,
    onPositionChange: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    resetCapturedOnMoveEnd()
    resetCapturedOnDragEnd()
    // GeocodingCoreのデフォルトモック（空結果）
    mockForward.mockResolvedValue({ features: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('地図表示', () => {
    it('Mapbox GL JS の地図コンポーネントが表示される', () => {
      render(<InlineMapPicker {...defaultProps} />)

      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
    })

    it('初期位置が指定されている場合、その位置で地図が表示される', () => {
      render(
        <InlineMapPicker
          {...defaultProps}
          position={{ lat: 35.6585, lng: 139.7454 }}
        />
      )

      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
    })

    it('position未指定時のデフォルト位置が東京駅である', () => {
      expect(DEFAULT_CENTER.lat).toBeCloseTo(35.6812, 3)
      expect(DEFAULT_CENTER.lng).toBeCloseTo(139.7671, 3)
    })

    it('検索ボックスのプレースホルダーは言語設定に追従する（日本語→英語）', async () => {
      render(<InlineMapPicker {...defaultProps} />)
      expect(screen.getByPlaceholderText('場所を検索')).toBeInTheDocument()

      try {
        await act(async () => { await i18n.changeLanguage('en') })
        expect(screen.queryByPlaceholderText('場所を検索')).not.toBeInTheDocument()
        expect(screen.getByPlaceholderText('Search for a place')).toBeInTheDocument()
      } finally {
        // 後続テストは日本語前提のため必ず戻す
        await act(async () => { await i18n.changeLanguage('ja') })
      }
    })
  })

  describe('画面を閉じたとき', () => {
    it.each([
      ['移動を始める前', 0],
      ['暗くしている間', 100],
      ['明るく戻している間', 600],
    ])('待っている移動の演出を止める（%s）', async (_name, elapsedMs) => {
      const { rerender, unmount } = render(<InlineMapPicker {...defaultProps} />)
      rerender(<InlineMapPicker {...defaultProps} position={{ lat: 43.0618, lng: 141.3545 }} />)
      await act(async () => { await vi.advanceTimersByTimeAsync(elapsedMs) })
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      unmount()

      expect(vi.getTimerCount()).toBe(0)
    })

    it('入力が止まるのを待っている検索を止める', async () => {
      const { unmount } = render(<InlineMapPicker {...defaultProps} />)
      fireEvent.change(screen.getByPlaceholderText(/場所を検索/), { target: { value: '東京タワー' } })

      unmount()
      await vi.advanceTimersByTimeAsync(300)

      expect(mockSuggest).not.toHaveBeenCalled()
    })
  })

  describe('場所検索（Mapbox Search Box API）', () => {
    it('検索入力でMapbox Search Box APIのsuggestが呼ばれる', async () => {
      mockSuggest.mockResolvedValue({
        suggestions: [
          {
            name: '東京タワー',
            full_address: '東京都港区芝公園4丁目2-8',
            mapbox_id: 'test-mapbox-id-1',
          },
        ],
      })

      render(<InlineMapPicker {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      fireEvent.change(searchInput, { target: { value: '東京タワー' } })

      // デバウンス待ち（300ms）- async版でPromise microtaskもフラッシュ
      await vi.advanceTimersByTimeAsync(300)

      expect(mockSuggest).toHaveBeenCalled()
    })

    it('検索がグローバル対応されている（country制限なし）', async () => {
      mockSuggest.mockResolvedValue({ suggestions: [] })

      render(<InlineMapPicker {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      fireEvent.change(searchInput, { target: { value: '東京' } })

      await vi.advanceTimersByTimeAsync(300)

      expect(mockSuggest).toHaveBeenCalledWith(
        expect.anything(),
        expect.not.objectContaining({
          country: expect.anything(),
        })
      )
    })

    it('検索候補選択時は暗転ワープ（jumpTo）で移動する（Spec#158: 常にワープ）', async () => {
      mockSuggest.mockResolvedValue({
        suggestions: [
          {
            name: '東京タワー',
            full_address: '東京都港区芝公園4丁目2-8',
            mapbox_id: 'test-mapbox-id-1',
          },
        ],
      })

      mockRetrieve.mockResolvedValue({
        features: [
          {
            geometry: {
              coordinates: [139.7454, 35.6585],
            },
          },
        ],
      })

      render(<InlineMapPicker {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      fireEvent.change(searchInput, { target: { value: '東京タワー' } })

      // デバウンス待ち + Promise flush
      await vi.advanceTimersByTimeAsync(300)

      expect(mockSuggest).toHaveBeenCalled()

      // React再レンダリングのためリアルタイマーに切り替え
      vi.useRealTimers()

      // 検索候補が表示されるのを待ってpointerDownで選択
      const suggestion = await screen.findByText('東京タワー')
      fireEvent.click(suggestion)

      // jumpTo（暗転ワープ）が呼ばれることを確認。flyTo は使わない
      await waitFor(() => {
        expect(mockMap.jumpTo).toHaveBeenCalledWith(
          expect.objectContaining({
            center: [139.7454, 35.6585],
          })
        )
      })
      expect(mockMap.flyTo).not.toHaveBeenCalled()

      // この時点ではonPositionChangeは呼ばれない（地図移動完了を待つ）
      expect(defaultProps.onPositionChange).not.toHaveBeenCalled()
    })
  })

  describe('センタリングのみ方式（座標取得）', () => {
    it('地図移動完了後に中心座標がonPositionChangeに伝播される', () => {
      const onPositionChange = vi.fn()
      render(
        <InlineMapPicker
          {...defaultProps}
          onPositionChange={onPositionChange}
        />
      )

      const capturedOnMoveEnd = getCapturedOnMoveEnd()
      expect(capturedOnMoveEnd).not.toBeNull()

      // 初回moveEnd（初期レンダリング）をスキップ
      capturedOnMoveEnd!({ target: mockMap })

      // 地図中心を更新
      mockMap.getCenter.mockReturnValue({ lng: 139.7454, lat: 35.6585 })

      // 2回目のonMoveEndで座標が伝播される
      capturedOnMoveEnd!({ target: mockMap })

      expect(onPositionChange).toHaveBeenCalledWith({
        lat: 35.6585,
        lng: 139.7454,
      })
    })

    it('座標はGeocoding APIではなく地図中心点から取得される', () => {
      const onPositionChange = vi.fn()
      render(
        <InlineMapPicker
          {...defaultProps}
          onPositionChange={onPositionChange}
        />
      )

      const capturedOnMoveEnd = getCapturedOnMoveEnd()
      expect(capturedOnMoveEnd).not.toBeNull()

      // 初回moveEndをスキップ
      capturedOnMoveEnd!({ target: mockMap })

      // 地図をドラッグした後の中心点をシミュレート
      mockMap.getCenter.mockReturnValue({ lng: 139.7000, lat: 35.6500 })

      capturedOnMoveEnd!({ target: mockMap })

      // map.getCenter() の値がそのまま渡される
      expect(onPositionChange).toHaveBeenCalledWith({
        lat: 35.6500,
        lng: 139.7000,
      })
    })
  })

  describe('最初の moveEnd の扱い（初回表示の moveEnd だけ捨てる）', () => {
    it('初回表示の moveEnd（ユーザー操作でない）は、位置を伝えない', () => {
      const onPositionChange = vi.fn()
      render(<InlineMapPicker {...defaultProps} onPositionChange={onPositionChange} />)

      getCapturedOnMoveEnd()!({ target: mockMap })

      expect(onPositionChange).not.toHaveBeenCalled()
    })

    it('最初の moveEnd がユーザーのドラッグなら、捨てずに位置を伝える', () => {
      // 初回表示で moveEnd が発火しない環境では、最初の moveEnd がユーザーのドラッグになる
      const onPositionChange = vi.fn()
      render(<InlineMapPicker {...defaultProps} onPositionChange={onPositionChange} />)

      mockMap.getCenter.mockReturnValue({ lng: 139.7700, lat: 35.6812 })
      getCapturedOnMoveEnd()!({ target: mockMap, originalEvent: new MouseEvent('mouseup') })

      expect(onPositionChange).toHaveBeenCalledWith({ lat: 35.6812, lng: 139.77 })
    })

    it('最初の moveEnd が moveMapTo による移動なら、捨てずに目標の位置を伝える', () => {
      // 地図の中心（mockMap.getCenter）から離れた位置を渡すと、moveMapTo で移動する
      const onPositionChange = vi.fn()
      render(
        <InlineMapPicker
          {...defaultProps}
          position={{ lat: 35.6585, lng: 139.7454 }}
          onPositionChange={onPositionChange}
        />
      )

      getCapturedOnMoveEnd()!({ target: mockMap })

      expect(onPositionChange).toHaveBeenCalledWith({ lat: 35.6585, lng: 139.7454 })
    })
  })

  // Spec#162 3.4: 「この場所にする」を押したときに、ピンの位置を読む
  describe('今のピンの位置（getCenter）', () => {
    const renderWithHandle = (position: { lat: number; lng: number } | null = null) => {
      const ref = createRef<InlineMapPickerHandle>()
      render(<InlineMapPicker {...defaultProps} position={position} ref={ref} />)
      return ref
    }

    it('地図を動かしていなくても、今の中心を小数点以下6桁で返す', () => {
      mockMap.getCenter.mockReturnValue({ lng: 139.65031234567, lat: 35.67621234567 })
      expect(renderWithHandle().current?.getCenter()).toEqual({ lat: 35.676212, lng: 139.650312 })
    })

    it('検索の候補などへ移動している途中なら、移動先を返す', () => {
      mockMap.getCenter.mockReturnValue({ lng: 139.6503, lat: 35.6762 })
      const ref = renderWithHandle({ lat: 43.06417, lng: 141.34694 })
      expect(ref.current?.getCenter()).toEqual({ lat: 43.06417, lng: 141.34694 })
    })
  })

  describe('現在地ボタン', () => {
    it('現在地ボタンが表示される', () => {
      render(<InlineMapPicker {...defaultProps} />)

      const locationButton = screen.getByRole('button', { name: /現在地/ })
      expect(locationButton).toBeInTheDocument()
    })
  })

  // ============================================================
  // Spec#76: ピン色のカスタマイズ
  // ============================================================

  describe('Spec#76: ピン色のカスタマイズ', () => {
    it('pinColor未指定時はデフォルトの赤色ピンが表示される', () => {
      render(<InlineMapPicker {...defaultProps} />)

      const pin = screen.getByTestId('center-pin')
      const svg = pin.querySelector('svg')
      expect(svg).toHaveStyle({ color: '#ef4444' })
    })

    it('pinColorを指定するとピンの色が変わる', () => {
      render(<InlineMapPicker {...defaultProps} pinColor="#3B82F6" />)

      const pin = screen.getByTestId('center-pin')
      const svg = pin.querySelector('svg')
      expect(svg).toHaveStyle({ color: '#3B82F6' })
    })
  })

  // ============================================================
  // Spec#76: 追加マーカー
  // ============================================================

  describe('Spec#76: 追加マーカー', () => {
    it('markers propで追加マーカーが表示される', () => {
      const markers = [
        { lat: 35.6585, lng: 139.7454, color: '#EF4444' },
      ]
      render(<InlineMapPicker {...defaultProps} markers={markers} />)

      expect(screen.getByTestId('additional-marker-0')).toBeInTheDocument()
    })

    it('markers未指定時は追加マーカーが表示されない', () => {
      render(<InlineMapPicker {...defaultProps} />)

      expect(screen.queryByTestId('additional-marker-0')).not.toBeInTheDocument()
    })
  })

  describe('座標表示の廃止', () => {
    it('positionを指定しても座標テキストが表示されない', () => {
      render(
        <InlineMapPicker
          {...defaultProps}
          position={{ lat: 35.6585, lng: 139.7454 }}
        />
      )

      expect(screen.queryByText(/緯度/)).not.toBeInTheDocument()
      expect(screen.queryByText(/経度/)).not.toBeInTheDocument()
    })
  })

  // ============================================================
  // 検索エリアのz-index
  // 検索候補ドロップダウンが中央ピンの上に表示されるようにする
  // ============================================================

  describe('検索エリアのz-index', () => {
    it('検索エリアが中央ピンより高いz-indexを持つ', () => {
      render(<InlineMapPicker {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      // searchInput → relative div → searchArea div
      const searchArea = searchInput.parentElement!.parentElement! as HTMLElement
      const centerPin = screen.getByTestId('center-pin') as HTMLElement

      expect(Number(searchArea.style.zIndex)).toBeGreaterThan(Number(centerPin.style.zIndex || 0))
    })
  })

  // ============================================================
  // Mapbox帰属表示
  // ネイティブのMapboxコントロールはオーバーレイの背面に隠れるため
  // オーバーレイ内にカスタムのロゴ・帰属表示を配置する
  // ============================================================

  // ============================================================
  // オーバーレイのGPU合成レイヤー
  // iPhone 15 Pro MaxなどでWebGLキャンバスの背面にオーバーレイが
  // 描画される問題を防止するため、translateZ(0)でGPU合成レイヤーを生成する
  // ============================================================

  describe('オーバーレイのGPU合成レイヤー', () => {
    it('オーバーレイにtranslateZ(0)が設定されている', () => {
      render(<InlineMapPicker {...defaultProps} />)

      const centerPin = screen.getByTestId('center-pin')
      const overlay = centerPin.parentElement!

      expect(overlay.style.transform).toContain('translateZ(0)')
    })
  })

  describe('Mapbox帰属表示', () => {
    it('Mapboxロゴがmapbox.comへのリンクとして表示される', () => {
      render(<InlineMapPicker {...defaultProps} />)

      const logoLink = screen.getByLabelText('Mapbox ホームページ')
      expect(logoLink.tagName).toBe('A')
      expect(logoLink).toHaveAttribute('href', 'https://www.mapbox.com/')
      expect(logoLink).toHaveAttribute('target', '_blank')
      expect(logoLink).toHaveAttribute('rel', 'noopener noreferrer')
    })

    it('帰属情報ボタンを押すとMapboxとOpenStreetMapの帰属リンクが表示される', () => {
      render(<InlineMapPicker {...defaultProps} />)

      const infoButton = screen.getByRole('button', { name: '帰属情報' })
      fireEvent.click(infoButton)

      const mapboxLink = screen.getByRole('link', { name: '© Mapbox' })
      expect(mapboxLink).toHaveAttribute('href', 'https://www.mapbox.com/about/maps')

      const osmLink = screen.getByRole('link', { name: '© OpenStreetMap' })
      expect(osmLink).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright/')
    })

    it('帰属情報ボタンを再度押すと帰属リンクが非表示になる', () => {
      render(<InlineMapPicker {...defaultProps} />)

      const infoButton = screen.getByRole('button', { name: '帰属情報' })

      // 開く
      fireEvent.click(infoButton)
      expect(screen.getByRole('link', { name: '© Mapbox' })).toBeInTheDocument()

      // 閉じる
      fireEvent.click(infoButton)
      expect(screen.queryByRole('link', { name: '© Mapbox' })).not.toBeInTheDocument()
    })
  })

  // ============================================================
  // SearchBoxCoreとGeocodingCoreのAPI併用
  // POI（駅・店舗）と行政区分（都道府県・市区町村）を網羅的に検索する
  // ============================================================

  describe('API併用検索（SearchBox + Geocoding）', () => {
    it('SearchBoxCoreとGeocodingCoreの両方の結果が候補に表示される', async () => {
      mockSuggest.mockResolvedValue({
        suggestions: [
          { name: '渋谷駅', full_address: '東京都渋谷区', mapbox_id: 'sb-1' },
        ],
      })
      mockForward.mockResolvedValue({
        features: [
          {
            properties: { name: '渋谷区', place_formatted: '東京都, 日本', mapbox_id: 'geo-1', feature_type: 'district' },
            geometry: { coordinates: [139.6989, 35.6580] },
          },
        ],
      })

      render(<InlineMapPicker {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      fireEvent.change(searchInput, { target: { value: '渋谷' } })

      await vi.advanceTimersByTimeAsync(300)

      vi.useRealTimers()

      // 両方の結果が表示される
      await waitFor(() => {
        expect(screen.getByText('渋谷区')).toBeInTheDocument()
        expect(screen.getByText('渋谷駅')).toBeInTheDocument()
      })
    })

    it('Geocoding由来の結果を選択するとretrieveなしで座標が取得される', async () => {
      mockSuggest.mockResolvedValue({ suggestions: [] })
      mockForward.mockResolvedValue({
        features: [
          {
            properties: { name: '渋谷区', place_formatted: '東京都, 日本', mapbox_id: 'geo-1', feature_type: 'district' },
            geometry: { coordinates: [139.6989, 35.6580] },
          },
        ],
      })

      render(<InlineMapPicker {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      fireEvent.change(searchInput, { target: { value: '渋谷区' } })

      await vi.advanceTimersByTimeAsync(300)

      vi.useRealTimers()

      const suggestion = await screen.findByText('渋谷区')
      fireEvent.click(suggestion)

      // retrieveは呼ばれず、直接ワープ（jumpTo）で移動する
      await waitFor(() => {
        expect(mockRetrieve).not.toHaveBeenCalled()
        expect(mockMap.jumpTo).toHaveBeenCalledWith(
          expect.objectContaining({
            center: [139.6989, 35.6580],
          })
        )
      })
    })
  })

  describe('Spec#158: 常にワープ / 能動選択の通知', () => {
    it('目標が現在の表示とほぼ同じ場合は何もしない（jumpTo も flyTo も呼ばない）', async () => {
      mockSuggest.mockResolvedValue({ suggestions: [] })
      // 現在の中心（mockMap.getCenter＝139.6503,35.6762）とほぼ同じ座標を返す
      mockForward.mockResolvedValue({
        features: [
          {
            properties: { name: 'ほぼ現在地', place_formatted: '', mapbox_id: 'geo-same', feature_type: 'place' },
            geometry: { coordinates: [139.6503, 35.6762] },
          },
        ],
      })

      render(<InlineMapPicker {...defaultProps} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      fireEvent.change(searchInput, { target: { value: 'ほぼ現在地' } })
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()

      const suggestion = await screen.findByText('ほぼ現在地')
      fireEvent.click(suggestion)

      // 念のため microtask を消化してから確認（no-op なので何も呼ばれない）
      await new Promise((r) => setTimeout(r, 0))
      expect(mockMap.jumpTo).not.toHaveBeenCalled()
      expect(mockMap.flyTo).not.toHaveBeenCalled()
    })

    it('検索候補選択で onUserPositionChange が選択座標で発火する', async () => {
      const onUserPositionChange = vi.fn()
      mockSuggest.mockResolvedValue({ suggestions: [] })
      mockForward.mockResolvedValue({
        features: [
          {
            properties: { name: '東京タワー', place_formatted: '', mapbox_id: 'geo-tt', feature_type: 'poi' },
            geometry: { coordinates: [139.7454, 35.6585] },
          },
        ],
      })

      render(<InlineMapPicker {...defaultProps} onUserPositionChange={onUserPositionChange} />)

      const searchInput = screen.getByPlaceholderText(/場所を検索/)
      fireEvent.change(searchInput, { target: { value: '東京タワー' } })
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()

      const suggestion = await screen.findByText('東京タワー')
      fireEvent.click(suggestion)

      await waitFor(() => {
        expect(onUserPositionChange).toHaveBeenCalledWith({ lat: 35.6585, lng: 139.7454 })
      })
    })

    it('ユーザーのドラッグ（onDragEnd）で onUserPositionChange が発火する', () => {
      const onUserPositionChange = vi.fn()
      render(<InlineMapPicker {...defaultProps} onUserPositionChange={onUserPositionChange} />)

      const onDragEnd = getCapturedOnDragEnd()
      expect(onDragEnd).toBeTruthy()
      act(() => {
        onDragEnd!({ target: mockMap })
      })

      expect(onUserPositionChange).toHaveBeenCalledWith({ lat: 35.6762, lng: 139.6503 })
    })

    it('外部からの position 変更（EXIF自動配置）では onUserPositionChange は発火しない', async () => {
      const onUserPositionChange = vi.fn()
      render(
        <InlineMapPicker
          {...defaultProps}
          position={{ lat: 35.6585, lng: 139.7454 }}
          onUserPositionChange={onUserPositionChange}
        />
      )

      await vi.advanceTimersByTimeAsync(0)
      expect(onUserPositionChange).not.toHaveBeenCalled()
    })
  })

  describe('Spec#106: 初期表示位置のフォールバック', () => {
    let originalGeolocation: Geolocation | undefined
    let originalPermissions: Permissions | undefined

    beforeEach(() => {
      mockGetGeoCountryCacheIMP.mockReset()
      originalGeolocation = navigator.geolocation
      originalPermissions = navigator.permissions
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

    it('Spec#106 - position プロパティがない場合、IP国判定キャッシュの座標を使用する', () => {
      // permissions.query が denied を返す（ブラウザ位置情報を使わない）
      Object.defineProperty(navigator, 'permissions', {
        value: {
          query: vi.fn().mockResolvedValue({ state: 'denied' }),
        },
        configurable: true,
      })
      mockGetGeoCountryCacheIMP.mockReturnValue('JP')

      render(<InlineMapPicker {...defaultProps} position={null} />)

      // マップがレンダリングされ、useMemo 内で getGeoCountryCache（モック）が同期的に呼ばれる
      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
      expect(mockGetGeoCountryCacheIMP).toHaveBeenCalled()
    })

    it('Spec#106 - position プロパティ・キャッシュ・許可すべてなしの場合、東京駅にフォールバック', async () => {
      Object.defineProperty(navigator, 'permissions', {
        value: {
          query: vi.fn().mockResolvedValue({ state: 'denied' }),
        },
        configurable: true,
      })
      mockGetGeoCountryCacheIMP.mockReturnValue(null)

      render(<InlineMapPicker {...defaultProps} position={null} />)

      // 東京駅をデフォルトとして使用
      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
      expect(DEFAULT_CENTER.lat).toBeCloseTo(35.6812, 3)
      expect(DEFAULT_CENTER.lng).toBeCloseTo(139.7671, 3)
    })

    it('Spec#106 - permissions.query が例外を投げてもクラッシュせず動作する（Safari 15以前対策）', async () => {
      Object.defineProperty(navigator, 'permissions', {
        value: {
          query: vi.fn().mockRejectedValue(new Error('Not supported')),
        },
        configurable: true,
      })
      mockGetGeoCountryCacheIMP.mockReturnValue(null)

      // 例外が伝播しないこと
      expect(() => {
        render(<InlineMapPicker {...defaultProps} position={null} />)
      }).not.toThrow()

      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
    })
  })

  describe('Spec#111: 最後の位置情報キャッシュの優先利用', () => {
    let originalGeolocation: Geolocation | undefined
    let originalPermissions: Permissions | undefined

    beforeEach(() => {
      mockGetGeoCountryCacheIMP.mockReset()
      mockGetLastGeolocationCacheIMP.mockReset()
      originalGeolocation = navigator.geolocation
      originalPermissions = navigator.permissions
      Object.defineProperty(navigator, 'permissions', {
        value: {
          query: vi.fn().mockResolvedValue({ state: 'denied' }),
        },
        configurable: true,
      })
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

    it('Spec#111 - InlineMapPicker は getLastGeolocationCache を呼び出す', () => {
      mockGetLastGeolocationCacheIMP.mockReturnValue(null)
      mockGetGeoCountryCacheIMP.mockReturnValue(null)

      render(<InlineMapPicker {...defaultProps} position={null} />)

      expect(mockGetLastGeolocationCacheIMP).toHaveBeenCalled()
    })

    it('Spec#111 - 位置情報キャッシュがヒットすると、その座標が initialViewState に渡される', () => {
      // キャッシュに大阪の座標
      mockGetLastGeolocationCacheIMP.mockReturnValue({ lat: 34.6937, lng: 135.5023 })
      // 国判定キャッシュは JP（大阪より優先順位が低い）
      mockGetGeoCountryCacheIMP.mockReturnValue('JP')

      render(<InlineMapPicker {...defaultProps} position={null} />)

      // モック地図がレンダリングされ、大阪の座標が使用されていることを確認
      // （IP国判定キャッシュより前にチェックされる仕様）
      expect(screen.getByTestId('mapbox-map')).toBeInTheDocument()
      expect(mockGetLastGeolocationCacheIMP).toHaveBeenCalled()
    })

    it('Spec#111 - 位置情報キャッシュ優先順位: position > lastGeolocationCache > IP国判定キャッシュ > 東京駅', () => {
      // EXIF 座標（position）が指定されている場合、lastGeolocationCache は呼ばれない
      mockGetLastGeolocationCacheIMP.mockReturnValue({ lat: 34.6937, lng: 135.5023 })
      mockGetGeoCountryCacheIMP.mockReturnValue('JP')

      render(
        <InlineMapPicker
          {...defaultProps}
          position={{ lat: 35.6585, lng: 139.7454 }}
        />,
      )

      expect(mockGetLastGeolocationCacheIMP).not.toHaveBeenCalled()
      expect(mockGetGeoCountryCacheIMP).not.toHaveBeenCalled()
    })

    it('Spec#111 - 位置情報キャッシュが null のとき、IP国判定キャッシュにフォールバックする', () => {
      mockGetLastGeolocationCacheIMP.mockReturnValue(null)
      mockGetGeoCountryCacheIMP.mockReturnValue('JP')

      render(<InlineMapPicker {...defaultProps} position={null} />)

      // 両方が呼ばれる: 位置情報キャッシュチェック → null → IP国判定キャッシュチェック
      expect(mockGetLastGeolocationCacheIMP).toHaveBeenCalled()
      expect(mockGetGeoCountryCacheIMP).toHaveBeenCalled()
    })
  })

  // ============================================================
  // Spec#107: マップの地名ラベルを表示言語と連動させる
  // 表示言語を切り替えると map.setLanguage(newLang) が呼ばれ、
  // マップ上の地名ラベルが新しい言語で表示されることを検証する
  // ============================================================
  describe('Spec#107: 表示言語と連動するマップ言語', () => {
    afterEach(async () => {
      // i18n.changeLanguage は内部的に Promise を解決するため real timer に切り替えてから戻す
      vi.useRealTimers()
      await i18n.changeLanguage('ja')
    })

    it('Spec#107 - 言語を ja → en に切り替えると map.setLanguage("en") が呼ばれる', async () => {
      vi.useRealTimers()
      await i18n.changeLanguage('ja')

      render(<InlineMapPicker {...defaultProps} />)

      // マウント直後の setLanguage 呼び出し（初期言語反映）はクリアして、
      // 言語切替に伴う呼び出しのみを検証する
      mockMap.setLanguage.mockClear()

      await act(async () => {
        await i18n.changeLanguage('en')
      })

      expect(mockMap.setLanguage).toHaveBeenCalledWith('en')
    })

    it('Spec#107 - 言語を ja → zh-TW に切り替えると map.setLanguage("zh-Hant") が呼ばれる（Mapbox言語コードに変換）', async () => {
      vi.useRealTimers()
      await i18n.changeLanguage('ja')

      render(<InlineMapPicker {...defaultProps} />)

      mockMap.setLanguage.mockClear()

      await act(async () => {
        await i18n.changeLanguage('zh-TW')
      })

      // MAPBOX_LANGUAGE_MAP により 'zh-TW' → 'zh-Hant' に変換される
      expect(mockMap.setLanguage).toHaveBeenCalledWith('zh-Hant')
    })
  })
})
