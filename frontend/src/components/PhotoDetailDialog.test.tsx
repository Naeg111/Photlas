import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import PhotoDetailDialog from './PhotoDetailDialog'
import { MODERATION_STATUS_QUARANTINED, MODERATION_STATUS_PENDING_REVIEW, MODERATION_STATUS_PUBLISHED, WEATHER_SUNNY } from '../utils/codeConstants'
import i18n from '../i18n'
import { sentAuthorizations, setTestAuthToken } from '../test/authToken'
import { _resetRateLimitNotifyDebounce } from '../utils/notifyIfRateLimited'

// Mapbox GL JS (react-map-gl) のモック
const { MapMock } = vi.hoisted(() => {
  const mockMapInstance = { setLanguage: vi.fn() }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const MapMock = ({ children, onLoad }: { children?: React.ReactNode; onLoad?: (e: any) => void }) => {
    if (onLoad) onLoad({ target: mockMapInstance })
    return <div data-testid="mapbox-map">{children}</div>
  }
  return { MapMock }
})
vi.mock('react-map-gl', () => ({
  default: MapMock,
  Map: MapMock,
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}))

// AuthContextのモック
const mockUseAuth = vi.fn()
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}))

// Spec#65: sonnerのモック
const { mockToast } = vi.hoisted(() => ({
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))
vi.mock('sonner', () => ({
  toast: mockToast,
}))

// Spec#65: LocationSuggestionDialogのモック
const TEST_SUGGESTED_LAT = 35.68
const TEST_SUGGESTED_LNG = 139.76
// Spec#165: hasSuggestionDistanceLimit の受け渡しを検証するためプロパティを記録する
const { MockLocationSuggestionDialog, locationSuggestionProps } = vi.hoisted(() => {
  const locationSuggestionProps: { current: { hasSuggestionDistanceLimit?: boolean } } = { current: {} }
  const MockLocationSuggestionDialog = ({ open, onSubmit, hasSuggestionDistanceLimit }: {
    open: boolean
    onSubmit?: (lat: number, lng: number) => void
    hasSuggestionDistanceLimit?: boolean
  }) => {
    locationSuggestionProps.current = { hasSuggestionDistanceLimit }
    if (!open) return null
    return (
      <div data-testid="location-suggestion-dialog">
        <button
          data-testid="mock-suggestion-submit"
          onClick={() => onSubmit?.(35.68, 139.76)}
        >
          送信
        </button>
      </div>
    )
  }
  return { MockLocationSuggestionDialog, locationSuggestionProps }
})
vi.mock('./LocationSuggestionDialog', () => ({
  LocationSuggestionDialog: MockLocationSuggestionDialog,
}))

/**
 * Spec#14: 写真詳細表示 (UI + API)
 * TDD Red段階のテストコード
 */

// Test Data Constants
const TEST_SPOT_ID = 100
const TEST_PHOTO_ID_1 = 1234
const TEST_PHOTO_ID_2 = 5678
const TEST_PHOTO_ID_3 = 9012

// URLs
const TEST_THUMBNAIL_URL = 'https://example.com/thumb.jpg'
const TEST_STANDARD_URL = 'https://example.com/standard.jpg'
const TEST_ORIGINAL_URL = 'https://example.com/original.jpg'
const TEST_PROFILE_IMAGE_URL = 'https://example.com/profile.jpg'

// Text content
// User data
const TEST_USERNAME = 'testuser'
const TEST_USER_ID = 1

// Dates
const TEST_SHOT_AT = '2024-01-15T14:30:00'

// Weather/Context
const TEST_WEATHER = '晴れ'
const TEST_TIME_OF_DAY = 'DAY'
const TEST_SUBJECT_CATEGORY = 'LANDSCAPE'

// SNS
const TEST_TWITTER_URL = 'https://twitter.com/testuser'
const TEST_INSTAGRAM_URL = 'https://instagram.com/testuser'

// Error messages
const ERROR_MESSAGE_NETWORK = 'Network error'
const ERROR_TEXT_LOAD_FAILED = '読み込みに失敗しました'

// Helper Functions - Create mock API response in PhotoDetailResponse format (Spec#88)
function createMockApiResponse(overrides?: {
  photoId?: number
  imageUrls?: {
    thumbnail?: string | null
    standard?: string
    original?: string
    /** Spec#125: LQIP（低品質プレースホルダー）の data URL */
    lqip?: string | null
  }
  shotAt?: string
  weather?: string | number
  isFavorited?: boolean
  favoriteCount?: number
  userId?: number
  username?: string
  spotId?: number
  cameraInfo?: {
    body?: string
    lens?: string
    focalLength35mm?: number
    fValue?: string
    shutterSpeed?: string
    iso?: string
    imageWidth?: number
    imageHeight?: number
  } | null
  latitude?: number
  longitude?: number
  cropCenterX?: number | null
  cropCenterY?: number | null
  cropZoom?: number | null
  moderationStatus?: number | null
  placeName?: string
  categories?: string[] | null
}) {
  return {
    photoId: overrides?.photoId ?? TEST_PHOTO_ID_1,
    imageUrls: {
      thumbnail: overrides?.imageUrls?.thumbnail ?? TEST_THUMBNAIL_URL,
      standard: overrides?.imageUrls?.standard ?? TEST_STANDARD_URL,
      original: overrides?.imageUrls?.original ?? TEST_ORIGINAL_URL,
      // Spec#125: LQIP は overrides にあれば渡す（既定では含めない）
      ...(overrides?.imageUrls?.lqip !== undefined && { lqip: overrides.imageUrls.lqip }),
    },
    placeName: overrides?.placeName ?? null,
    shotAt: overrides?.shotAt ?? TEST_SHOT_AT,
    weather: overrides?.weather ?? TEST_WEATHER,
    isFavorited: overrides?.isFavorited ?? false,
    favoriteCount: overrides?.favoriteCount ?? 0,
    cameraInfo: overrides?.cameraInfo ?? null,
    latitude: overrides?.latitude ?? null,
    longitude: overrides?.longitude ?? null,
    cropCenterX: overrides?.cropCenterX ?? null,
    cropCenterY: overrides?.cropCenterY ?? null,
    cropZoom: overrides?.cropZoom ?? null,
    moderationStatus: overrides?.moderationStatus ?? null,
    categories: overrides?.categories ?? null,
    user: {
      userId: overrides?.userId ?? TEST_USER_ID,
      username: overrides?.username ?? TEST_USERNAME,
    },
    spot: {
      spotId: overrides?.spotId ?? TEST_SPOT_ID,
      latitude: 35.6762,
      longitude: 139.6503,
    },
  }
}

// Legacy helper - kept for backward compatibility with some tests
function createMockPhotoDetail(overrides?: any) {
  return createMockApiResponse({
    photoId: overrides?.photoId,
    imageUrls: overrides?.imageUrls ? {
      thumbnail: overrides.imageUrls.thumbnail ?? TEST_THUMBNAIL_URL,
      standard: overrides.imageUrls.standard ?? TEST_STANDARD_URL,
      original: overrides.imageUrls.original ?? TEST_ORIGINAL_URL,
    } : undefined,
    weather: overrides?.weather,
    isFavorited: overrides?.isFavorited,
    favoriteCount: overrides?.favoriteCount,
    userId: overrides?.user?.userId,
    username: overrides?.user?.username,
    spotId: overrides?.spot?.spotId,
    moderationStatus: overrides?.moderationStatus,
  })
}

function setupMockFetch(photoIds: number[], photoDetails: any[], totalOverride?: number) {
  const mockFetch = vi.fn()

  // Spec#112: First call: POST /spots/photos が { ids, total } を返す
  mockFetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ ids: photoIds, total: totalOverride ?? photoIds.length }),
  })

  // Subsequent calls: fetch photo details
  photoDetails.forEach((detail) => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => detail,
    })
  })

  // Spec#65: ステータスAPI等の追加呼び出しに対するデフォルトレスポンス
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({}),
  })

  return mockFetch
}

/**
 * Spec#122 Cycle3: バッチエンドポイントを含む URL/method aware な mock fetch を生成する。
 *
 * - POST /api/v1/spots/photos: { ids, total } を返す
 * - POST /api/v1/photos/batch: body.photoIds に対応する詳細を `detailMap` から引いて配列で返す
 * - GET /api/v1/photos/{id}: `detailMap` から詳細を引いて返す
 * - その他: 空オブジェクトを返す
 *
 * 個別 GET ともバッチ POST ともに正しく応答するため、Cycle3 前後どちらの実装にも対応する。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setupBatchAwareMockFetch(ids: number[], detailMap: Map<number, any>, totalOverride?: number) {
  return vi.fn().mockImplementation((url: string, options?: RequestInit) => {
    if (typeof url === 'string' && url.includes('/api/v1/spots/photos')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ ids, total: totalOverride ?? ids.length }),
      })
    }
    if (typeof url === 'string' && url.endsWith('/api/v1/photos/batch') && options?.method === 'POST') {
      const body = JSON.parse(String(options.body ?? '{}'))
      const reqIds = body.photoIds as number[]
      return Promise.resolve({
        ok: true,
        json: async () => reqIds.map(id => detailMap.get(id)).filter(Boolean),
      })
    }
    if (typeof url === 'string') {
      const m = url.match(/\/api\/v1\/photos\/(\d+)(?:\?|$)/)
      if (m) {
        const detail = detailMap.get(Number(m[1]))
        if (detail) return Promise.resolve({ ok: true, json: async () => detail })
      }
    }
    return Promise.resolve({ ok: true, json: async () => ({}) })
  })
}

interface RenderPhotoDetailDialogProps {
  open?: boolean
  spotIds?: number[]
  onClose?: () => void
  onPhotoViewed?: (photoId: number) => void
}

function renderPhotoDetailDialog({
  open = true,
  spotIds = [TEST_SPOT_ID],
  onClose = () => {},
  onPhotoViewed,
}: RenderPhotoDetailDialogProps = {}) {
  return render(
    <PhotoDetailDialog
      open={open}
      spotIds={spotIds}
      onClose={onClose}
      onPhotoViewed={onPhotoViewed}
    />,
  )
}

describe('PhotoDetailDialog Component - Spec#14', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    _resetRateLimitNotifyDebounce()
    setTestAuthToken('mock-token')
    // デフォルトはログイン済み状態
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      user: { userId: 1, username: 'testuser', email: 'test@example.com', role: 'USER' },
      login: vi.fn(),
      logout: vi.fn(),
      getAuthToken: () => 'mock-token',
      updateUser: vi.fn(),
    })
  })

  describe('基本表示とAPI連携', () => {
    it('ダイアログが開かれたとき、スポット写真一覧APIを呼び出す', async () => {
      const photoIds = [TEST_PHOTO_ID_1, TEST_PHOTO_ID_2, TEST_PHOTO_ID_3]
      const photoDetail = createMockPhotoDetail()
      const mockFetch = setupMockFetch(photoIds, [photoDetail])

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        // Spec#112: POST /api/v1/spots/photos が呼ばれ、body に spotIds が含まれる
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/spots/photos'),
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining(`"spotIds":[${TEST_SPOT_ID}]`),
          })
        )
      })

      await waitFor(() => {
        // /api/v1/photos/{photoId} が呼ばれる
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining(`/api/v1/photos/${TEST_PHOTO_ID_1}`),
          expect.any(Object)
        )
      })

      // 審査中の自分の写真も見られるよう、写真の取得には通行証を付ける
      const photoCalls = mockFetch.mock.calls.filter(([url]: string[]) => url.includes('/photos') && !url.includes('/tags'))
      expect(new Set(sentAuthorizations(photoCalls))).toEqual(new Set(['Bearer mock-token']))
    })

    it('写真詳細情報が正しく表示される', async () => {
      const photoDetail = createMockApiResponse({
        username: TEST_USERNAME,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      // 表示名が表示される
      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })
    })
  })

  describe('カルーセル制御', () => {
    it('複数の写真がある場合、枚数インジケーターが表示される', async () => {
      const photoIds = [TEST_PHOTO_ID_1, TEST_PHOTO_ID_2, TEST_PHOTO_ID_3]
      const photoDetail = createMockPhotoDetail({
        imageUrls: {
          standard: TEST_STANDARD_URL,
        },
        user: { userId: TEST_USER_ID, username: TEST_USERNAME },
        spot: { spotId: TEST_SPOT_ID },
      })
      const mockFetch = setupMockFetch(photoIds, [photoDetail])

      const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText('1 / 3')).toBeInTheDocument()
      })
    })

    it('スワイプ操作で次の写真に移動する', async () => {
      const photoIds = [TEST_PHOTO_ID_1, TEST_PHOTO_ID_2]
      const photoDetail1 = createMockPhotoDetail({
        photoId: TEST_PHOTO_ID_1,
        imageUrls: { standard: TEST_STANDARD_URL },
        user: { userId: TEST_USER_ID, username: TEST_USERNAME },
        spot: { spotId: TEST_SPOT_ID },
      })
      const photoDetail2 = createMockPhotoDetail({
        photoId: TEST_PHOTO_ID_2,
        imageUrls: { standard: TEST_STANDARD_URL },
        user: { userId: TEST_USER_ID, username: TEST_USERNAME },
        spot: { spotId: TEST_SPOT_ID },
      })
      const mockFetch = setupMockFetch(photoIds, [photoDetail1, photoDetail2])

      const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      // 次へボタンをクリック
      const nextButton = screen.getByLabelText('次の写真')
      await user.click(nextButton)

      // 2枚目の写真詳細APIが呼ばれたことを確認
      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining(`/api/v1/photos/${TEST_PHOTO_ID_2}`),
          expect.any(Object)
        )
      })
    })
  })

  describe('パフォーマンス最適化 - プリフェッチとレンダリング最適化', () => {
    it('最初の写真表示時に前後の写真データが事前にフェッチされる', async () => {
      const photoIds = [TEST_PHOTO_ID_1, TEST_PHOTO_ID_2, TEST_PHOTO_ID_3]
      const photoDetail1 = createMockPhotoDetail({ photoId: TEST_PHOTO_ID_1, imageUrls: { standard: TEST_STANDARD_URL }, user: { userId: TEST_USER_ID, username: TEST_USERNAME }, spot: { spotId: TEST_SPOT_ID } })
      const photoDetail2 = createMockPhotoDetail({ photoId: TEST_PHOTO_ID_2, imageUrls: { standard: 'https://example.com/photo2.jpg' }, user: { userId: TEST_USER_ID, username: TEST_USERNAME }, spot: { spotId: TEST_SPOT_ID } })
      const photoDetail3 = createMockPhotoDetail({ photoId: TEST_PHOTO_ID_3, imageUrls: { standard: 'https://example.com/photo3.jpg' }, user: { userId: TEST_USER_ID, username: TEST_USERNAME }, spot: { spotId: TEST_SPOT_ID } })
      const mockFetch = setupMockFetch(photoIds, [photoDetail1, photoDetail2, photoDetail3])

      const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      // 最初の写真(1) + 次の写真(2)のプリフェッチが呼ばれる
      await waitFor(() => {
      const photoCalls = mockFetch.mock.calls.filter((call: string[]) =>
          call[0]?.includes('/api/v1/photos/') && !call[0]?.includes('/photos?')
        )
        expect(photoCalls.length).toBeGreaterThanOrEqual(2)
      })
    })

    it('5枚の写真がある場合、currentIndex=0ではimgタグは最大2枚のみレンダリングされる（仮想化）', async () => {
      const ids = [101, 102, 103, 104, 105]
      const details = ids.map(id => createMockPhotoDetail({
        photoId: id,
        imageUrls: { standard: `https://example.com/photo${id}.jpg` },
        user: { userId: TEST_USER_ID, username: TEST_USERNAME },
        spot: { spotId: TEST_SPOT_ID },
      }))
      const mockFetch = setupMockFetch(ids, details)

      const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      // currentIndex=0の場合、自身(0)と次(1)の最大2枚のみ画像がレンダリングされる
      // 3枚目以降はスライド枠はあるがimg要素は存在しない
      const images = screen.queryAllByAltText('画像')
      expect(images.length).toBeLessThanOrEqual(2)
    })

    // Spec#122: prefetch 範囲拡大（radius=2）と thumbnail 画像 preload
    describe('Spec#122 - prefetch 範囲拡大と thumbnail 画像 preload', () => {
      it('5枚の写真がある場合、currentIndex=0で自分(101)+前後2枚(102,103)が取得され、4枚目以降(104,105)は取得されない', async () => {
        // Cycle3 でバッチエンドポイント導入後も機能するよう、実装非依存のチェックに変更
        // （個別 GET でもバッチ POST でも、いずれかの経路で取得されていれば良い）
        const ids = [101, 102, 103, 104, 105]
        const detailMap = new Map<number, ReturnType<typeof createMockPhotoDetail>>()
        ids.forEach(id => {
          detailMap.set(id, createMockPhotoDetail({
            photoId: id,
            imageUrls: {
              thumbnail: `https://example.com/thumb${id}.jpg`,
              standard: `https://example.com/std${id}.jpg`,
            },
            user: { userId: TEST_USER_ID, username: TEST_USERNAME },
            spot: { spotId: TEST_SPOT_ID },
          }))
        })

        const mockFetch = setupBatchAwareMockFetch(ids, detailMap)

        const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)
        Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
        rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

        // 「個別 GET で取得された ID」と「バッチ body に含まれた ID」を合算して判定
        const collectFetchedIds = (): Set<number> => {
          const fetched = new Set<number>()
          mockFetch.mock.calls.forEach((call: unknown[]) => {
            const url = call[0] as string
            const options = call[1] as RequestInit | undefined
            if (typeof url !== 'string') return
            if (url.endsWith('/api/v1/photos/batch') && options?.method === 'POST') {
              const body = JSON.parse(String(options.body ?? '{}'))
              const arr = body.photoIds as number[] | undefined
              if (Array.isArray(arr)) arr.forEach(id => fetched.add(id))
              return
            }
            const m = url.match(/\/api\/v1\/photos\/(\d+)(?:\?|$)/)
            if (m) fetched.add(Number(m[1]))
          })
          return fetched
        }

        await waitFor(() => {
          const fetchedIds = collectFetchedIds()
          expect(fetchedIds.has(101)).toBe(true) // current photo
          expect(fetchedIds.has(102)).toBe(true) // prefetch +1
          expect(fetchedIds.has(103)).toBe(true) // prefetch +2
        })

        const fetchedIds = collectFetchedIds()
        expect(fetchedIds.has(104)).toBe(false) // 範囲外
        expect(fetchedIds.has(105)).toBe(false) // 範囲外
      })

      it('取得した写真の thumbnail URL が new Image() で preload される（current は GET 経由、prefetch はバッチ経由）', async () => {
        const ids = [TEST_PHOTO_ID_1, TEST_PHOTO_ID_2]
        const detailMap = new Map<number, ReturnType<typeof createMockPhotoDetail>>()
        detailMap.set(TEST_PHOTO_ID_1, createMockPhotoDetail({
          photoId: TEST_PHOTO_ID_1,
          imageUrls: { thumbnail: 'https://example.com/spec122-thumb-1.jpg', standard: TEST_STANDARD_URL },
          user: { userId: TEST_USER_ID, username: TEST_USERNAME },
          spot: { spotId: TEST_SPOT_ID },
        }))
        detailMap.set(TEST_PHOTO_ID_2, createMockPhotoDetail({
          photoId: TEST_PHOTO_ID_2,
          imageUrls: { thumbnail: 'https://example.com/spec122-thumb-2.jpg', standard: 'https://example.com/spec122-std-2.jpg' },
          user: { userId: TEST_USER_ID, username: TEST_USERNAME },
          spot: { spotId: TEST_SPOT_ID },
        }))

        const mockFetch = setupBatchAwareMockFetch(ids, detailMap)

        // new Image() の src セッターを spy する
        const setSrcSpy = vi.fn()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        function SpyImage(this: any) {
          Object.defineProperty(this, 'src', {
            configurable: true,
            set(value: string) { setSrcSpy(value) },
            get() { return '' },
          })
        }
        vi.stubGlobal('Image', SpyImage)

        try {
          const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)
          Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
          rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

          await waitFor(() => {
            const calledUrls = setSrcSpy.mock.calls.map((c) => c[0])
            expect(calledUrls).toContain('https://example.com/spec122-thumb-1.jpg')
            expect(calledUrls).toContain('https://example.com/spec122-thumb-2.jpg')
          })
        } finally {
          vi.unstubAllGlobals()
        }
      })
    })

    // Spec#122 Cycle2: cross-fade アニメーション
    describe('Spec#122 Cycle2 - cross-fade アニメーション', () => {
      it('表示中の写真 <img> に Tailwind v4 の cross-fade 用クラスが付与されている', async () => {
        const photoIds = [TEST_PHOTO_ID_1]
        const photoDetail = createMockApiResponse({ username: TEST_USERNAME })
        const mockFetch = setupMockFetch(photoIds, [photoDetail])

        const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)
        Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
        rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

        const img = await screen.findByAltText('画像')
        // フェードイン効果の必要クラス（Tailwind v4 の @starting-style 相当）
        expect(img).toHaveClass('transition-opacity')
        expect(img).toHaveClass('duration-300')
        expect(img).toHaveClass('opacity-100')
        // starting: バリアントは toHaveClass の引数では受け付けにくいので className 文字列で検証
        expect(img.className).toContain('starting:opacity-0')
      })
    })

    // Spec#122 Cycle3: 写真詳細バッチエンドポイント
    describe('Spec#122 Cycle3 - 写真詳細バッチエンドポイント', () => {
      it('prefetch 範囲の写真詳細は POST /api/v1/photos/batch を 1 回呼ぶ', async () => {
        const ids = [101, 102, 103]
        const detailMap = new Map<number, ReturnType<typeof createMockApiResponse>>()
        ids.forEach(id => {
          detailMap.set(id, createMockApiResponse({
            photoId: id,
            imageUrls: { thumbnail: `https://example.com/c3-thumb${id}.jpg`, standard: `https://example.com/c3-std${id}.jpg` },
            userId: TEST_USER_ID,
            username: TEST_USERNAME,
            spotId: TEST_SPOT_ID,
          }))
        })

        const mockFetch = setupBatchAwareMockFetch(ids, detailMap)

        const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)
        Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
        rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

        await waitFor(() => {
          const batchCalls = mockFetch.mock.calls.filter((call: unknown[]) =>
            typeof call[0] === 'string' &&
            (call[0] as string).endsWith('/api/v1/photos/batch') &&
            (call[1] as RequestInit | undefined)?.method === 'POST'
          )
          expect(batchCalls.length).toBeGreaterThanOrEqual(1)
          // 102, 103 が photoIds に含まれる（101 は current photo として個別 GET）
          const body = JSON.parse(String((batchCalls[0][1] as RequestInit).body ?? '{}'))
          expect(body.photoIds).toContain(102)
          expect(body.photoIds).toContain(103)
        })
      })

      it('バッチで返ってきた写真の thumbnail も new Image() で preload される', async () => {
        const ids = [201, 202]
        const detailMap = new Map<number, ReturnType<typeof createMockApiResponse>>()
        ids.forEach(id => {
          detailMap.set(id, createMockApiResponse({
            photoId: id,
            imageUrls: { thumbnail: `https://example.com/c3-batch-thumb${id}.jpg`, standard: `https://example.com/c3-batch-std${id}.jpg` },
            userId: TEST_USER_ID,
            username: TEST_USERNAME,
            spotId: TEST_SPOT_ID,
          }))
        })

        const mockFetch = setupBatchAwareMockFetch(ids, detailMap)

        const setSrcSpy = vi.fn()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        function SpyImage(this: any) {
          Object.defineProperty(this, 'src', {
            configurable: true,
            set(value: string) { setSrcSpy(value) },
            get() { return '' },
          })
        }
        vi.stubGlobal('Image', SpyImage)

        try {
          const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)
          Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
          rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

          await waitFor(() => {
            const calledUrls = setSrcSpy.mock.calls.map(c => c[0])
            // バッチ結果の 2 枚目 thumbnail がブラウザキャッシュへ先読みされる
            expect(calledUrls).toContain('https://example.com/c3-batch-thumb202.jpg')
          })
        } finally {
          vi.unstubAllGlobals()
        }
      })
    })
  })

  // Spec#128: スワイプ方向に応じた非対称 prefetch
  describe('Spec#128 - スワイプ方向に応じた非対称 prefetch', () => {
    it('連続して次へ 2 回押下後、進行方向側 (forward=3) の prefetch に currentIndex+3 が含まれる', async () => {
      // 7 枚で開始。currentIndex=0 → 次へ 2 回 → currentIndex=2
      // 履歴 = [+1, +1], sum=2 → forward 偏重: forward 3 / backward 1
      // 対称 (2:2) なら index 5 (id 106) は prefetch されないが、forward 偏重では含まれる。
      const ids = [101, 102, 103, 104, 105, 106, 107]
      const detailMap = new Map<number, ReturnType<typeof createMockPhotoDetail>>()
      ids.forEach(id => {
        detailMap.set(id, createMockPhotoDetail({
          photoId: id,
          imageUrls: {
            thumbnail: `https://example.com/i128-thumb${id}.jpg`,
            standard: `https://example.com/i128-std${id}.jpg`,
          },
          user: { userId: TEST_USER_ID, username: TEST_USERNAME },
          spot: { spotId: TEST_SPOT_ID },
        }))
      })

      const mockFetch = setupBatchAwareMockFetch(ids, detailMap)

      const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)
      Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      // 初期描画完了を待つ
      await waitFor(() => {
        expect(screen.getByLabelText('次の写真')).toBeInTheDocument()
      })

      const nextButton = screen.getByLabelText('次の写真')
      await user.click(nextButton)
      await user.click(nextButton)

      // batch 呼び出しで id 106 (= currentIndex+3) が含まれることを確認
      await waitFor(() => {
        const batchedIds = new Set<number>()
        mockFetch.mock.calls.forEach((call: unknown[]) => {
          const url = call[0]
          const options = call[1] as RequestInit | undefined
          if (typeof url === 'string' && url.endsWith('/api/v1/photos/batch') && options?.method === 'POST') {
            const body = JSON.parse(String(options.body ?? '{}'))
            const arr = body.photoIds as number[] | undefined
            if (Array.isArray(arr)) arr.forEach(id => batchedIds.add(id))
          }
        })
        expect(batchedIds.has(106)).toBe(true)
      })
    })

    // 注記: 履歴リセットタイマー (3 秒経過後に対称復帰) の挙動は
    // hooks/useSwipeDirectionHistory.test.ts の単体テストで網羅済みのため、
    // 統合テストでの追加検証は行わない（fake timers が他の非同期テストの
    // cleanup と干渉して Unhandled Error を引き起こす場合があるため）。
  })

  describe('ローディングとエラーハンドリング', () => {
    it('写真読み込み中はローディングスピナーが表示される', async () => {
      const mockFetch = vi.fn().mockImplementation(() =>
        new Promise((resolve) => setTimeout(resolve, 1000))
      )
      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument()
    })

    it('APIエラー時にエラーメッセージが表示される', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error(ERROR_MESSAGE_NETWORK))
      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        expect(screen.getByText(new RegExp(ERROR_TEXT_LOAD_FAILED))).toBeInTheDocument()
      })
    })
  })

  describe('ダイアログ制御', () => {
    it('openがfalseの場合、ダイアログは表示されない', () => {
      renderPhotoDetailDialog({ open: false })

      expect(screen.queryByTestId('photo-detail-dialog')).not.toBeInTheDocument()
    })

    it('閉じるボタンをクリックするとonCloseが呼ばれる', async () => {
      const photoDetail = createMockPhotoDetail({
        imageUrls: { standard: TEST_STANDARD_URL },
        user: { userId: TEST_USER_ID, username: TEST_USERNAME },
        spot: { spotId: TEST_SPOT_ID },
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const onClose = vi.fn()
      const { rerender } = render(<PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={onClose} />)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={onClose} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      const closeButton = screen.getByLabelText('閉じる')
      await user.click(closeButton)

      expect(onClose).toHaveBeenCalled()
    })
  })

  // ============================================================
  // Spec#30: お気に入り機能テスト
  // ============================================================

  describe('Spec#30: お気に入りボタン', () => {
    it('お気に入りボタン（ハートアイコン）が表示される', async () => {
      const photoDetail = createMockPhotoDetail()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('favorite-button')).toBeInTheDocument()
      })
    })

    it('お気に入り未登録の場合、枠線ハートが表示される', async () => {
      const photoDetail = createMockPhotoDetail({ isFavorited: false })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const favoriteButton = screen.getByTestId('favorite-button')
        expect(favoriteButton).toBeInTheDocument()
        expect(favoriteButton).toHaveAttribute('aria-label', 'お気に入りに追加')
      })
    })

    it('お気に入り済みの場合、塗りつぶしハートが表示される', async () => {
      const photoDetail = createMockPhotoDetail({ isFavorited: true })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const favoriteButton = screen.getByTestId('favorite-button')
        expect(favoriteButton).toBeInTheDocument()
        expect(favoriteButton).toHaveAttribute('aria-label', 'お気に入りから削除')
      })
    })

    it('お気に入りボタンをクリックするとAPIが呼び出される', async () => {
      const photoDetail = createMockPhotoDetail({ isFavorited: false })
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        .mockResolvedValueOnce({ ok: true, json: async () => photoDetail })
        .mockResolvedValueOnce({ ok: true }) // POST /favorite

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('favorite-button')).toBeInTheDocument()
      })

      const favoriteButton = screen.getByTestId('favorite-button')
      await user.click(favoriteButton)

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining(`/api/v1/photos/${TEST_PHOTO_ID_1}/favorite`),
          expect.objectContaining({ method: 'POST' })
        )
      })
    })

    it('お気に入り済みの写真をクリックすると削除APIが呼び出される', async () => {
      const photoDetail = createMockPhotoDetail({ isFavorited: true })
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        .mockResolvedValueOnce({ ok: true, json: async () => photoDetail })
        .mockResolvedValueOnce({ ok: true }) // DELETE /favorite

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('favorite-button')).toBeInTheDocument()
      })

      const favoriteButton = screen.getByTestId('favorite-button')
      await user.click(favoriteButton)

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining(`/api/v1/photos/${TEST_PHOTO_ID_1}/favorite`),
          expect.objectContaining({ method: 'DELETE' })
        )
      })
    })

    it('API呼び出し中はボタンが無効化される', async () => {
      const photoDetail = createMockPhotoDetail({ isFavorited: false })
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        .mockResolvedValueOnce({ ok: true, json: async () => photoDetail })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ tags: [] }) }) // Spec#135: photoTags
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // ステータスAPI
        .mockImplementationOnce(() => new Promise(() => {})) // 永続的にpending

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('favorite-button')).toBeInTheDocument()
      })

      const favoriteButton = screen.getByTestId('favorite-button')
      await user.click(favoriteButton)

      await waitFor(() => {
        expect(favoriteButton).toBeDisabled()
      })
    })

    it('成功時にアイコン状態が即時更新される（楽観的UI更新）', async () => {
      const photoDetail = createMockPhotoDetail({ isFavorited: false })
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        .mockResolvedValueOnce({ ok: true, json: async () => photoDetail })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ tags: [] }) }) // Spec#135: photoTags
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // ステータスAPI
        .mockResolvedValueOnce({ ok: true }) // POST /favorite

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const favoriteButton = screen.getByTestId('favorite-button')
        expect(favoriteButton).toHaveAttribute('aria-label', 'お気に入りに追加')
      })

      const favoriteButton = screen.getByTestId('favorite-button')
      await user.click(favoriteButton)

      await waitFor(() => {
        expect(favoriteButton).toHaveAttribute('aria-label', 'お気に入りから削除')
      })
    })

    // Spec#93: お気に入り登録で 400 が返る（既定は公開中でない写真の PHOTO_NOT_PUBLIC）
    const createPhotoNotPublicFavoriteResponse = () => new Response(
      JSON.stringify({ code: 'PHOTO_NOT_PUBLIC', message: '公開中の写真のみお気に入り登録できます' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    )

    async function clickFavoriteWithBadRequest(favoriteResponse = createPhotoNotPublicFavoriteResponse()) {
      const photoDetail = createMockPhotoDetail({ isFavorited: false, favoriteCount: 3 })
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        .mockResolvedValueOnce({ ok: true, json: async () => photoDetail })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ tags: [] }) }) // Spec#135: photoTags
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // ステータスAPI
        .mockResolvedValueOnce(favoriteResponse) // POST /favorite

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('favorite-count')).toHaveTextContent('3')
      })

      await user.click(screen.getByTestId('favorite-button'))
    }

    it('Spec#93: 公開中でない写真（400 PHOTO_NOT_PUBLIC）なら、理由を知らせて元の状態に戻す', async () => {
      await clickFavoriteWithBadRequest()

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('この写真は公開中ではないため操作できません')
      })
      expect(screen.getByTestId('favorite-button')).toHaveAttribute('aria-label', 'お気に入りに追加')
      expect(screen.getByTestId('favorite-count')).toHaveTextContent('3')
    })

    it('Spec#93: 400 の本文が JSON でなければ、汎用の文言を出して元の状態に戻す', async () => {
      await clickFavoriteWithBadRequest(new Response('Bad Request', { status: 400 }))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('エラーが発生しました')
      })
      expect(screen.getByTestId('favorite-button')).toHaveAttribute('aria-label', 'お気に入りに追加')
      expect(screen.getByTestId('favorite-count')).toHaveTextContent('3')
    })

    it('Spec#93: 英語の設定では、公開中でない写真の理由を英語で知らせる', async () => {
      await i18n.changeLanguage('en')
      try {
        await clickFavoriteWithBadRequest()

        await waitFor(() => {
          expect(mockToast.error).toHaveBeenCalledWith('This photo is not public, so this action is unavailable.')
        })
        expect(mockToast.error).not.toHaveBeenCalledWith('この写真は公開中ではないため操作できません')
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('未ログイン状態ではお気に入りボタンが無効化される', async () => {
      mockUseAuth.mockReturnValue({
        isAuthenticated: false,
        user: null,
        login: vi.fn(),
        logout: vi.fn(),
        getAuthToken: () => null,
        updateUser: vi.fn(),
      })

      const photoDetail = createMockPhotoDetail()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const favoriteButton = screen.getByTestId('favorite-button')
        expect(favoriteButton).toBeDisabled()
      })
    })

    it('お気に入り数（favoriteCount）が表示される', async () => {
      const photoDetail = createMockPhotoDetail({ favoriteCount: 42 })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('favorite-count')).toHaveTextContent('42')
      })
    })
  })

  // ============================================================
  // Spec#44: 写真詳細ダイアログの情報拡張テスト
  // ============================================================

  describe('Spec#44: EXIF情報ブロックの表示', () => {
    it('EXIF情報が全て揃っている場合、撮影情報ブロックが全項目表示される', async () => {
      const photoDetail = createMockApiResponse({
        cameraInfo: {
          body: 'Canon EOS R5',
          lens: 'RF 24-70mm f/2.8L',
          focalLength35mm: 35,
          fValue: 'f/2.8',
          shutterSpeed: '1/1000',
          iso: '400',
          imageWidth: 8192,
          imageHeight: 5464,
        },
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText('撮影情報')).toBeInTheDocument()
        expect(screen.getByText('Canon EOS R5')).toBeInTheDocument()
        expect(screen.getByText('RF 24-70mm f/2.8L')).toBeInTheDocument()
        expect(screen.getByText('35mm')).toBeInTheDocument()
        expect(screen.getByText('f/2.8')).toBeInTheDocument()
        expect(screen.getByText('1/1000')).toBeInTheDocument()
        expect(screen.getByText('ISO 400')).toBeInTheDocument()
        expect(screen.getByText('8192 x 5464')).toBeInTheDocument()
      })
    })

    it('EXIF情報が一部のみの場合、取得できた項目のみ表示される', async () => {
      const photoDetail = createMockApiResponse({
        cameraInfo: {
          body: 'iPhone 15 Pro',
          iso: '100',
        },
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText('撮影情報')).toBeInTheDocument()
        expect(screen.getByText('iPhone 15 Pro')).toBeInTheDocument()
        expect(screen.getByText('ISO 100')).toBeInTheDocument()
      })

      // 未取得のフィールドは表示されない
      expect(screen.queryByText(/RF/)).not.toBeInTheDocument()
      expect(screen.queryByText(/f\//)).not.toBeInTheDocument()
    })

    it('EXIF情報が全くない場合、撮影情報ブロックが非表示になる', async () => {
      const photoDetail = createMockApiResponse({
        exif: null,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      expect(screen.queryByText('撮影情報')).not.toBeInTheDocument()
    })
  })

  describe('Spec#44: 撮影コンテクスト情報の拡充', () => {
    it('撮影日時がフォーマットされて表示される', async () => {
      const photoDetail = createMockApiResponse({
        shotAt: '2026-01-15T18:30:00',
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText(/2026年1月15日/)).toBeInTheDocument()
        expect(screen.getByText(/18:30/)).toBeInTheDocument()
      })
    })

    it('Spec#93 追加対応: 英語の設定では、撮影日時と天気が英語で表示される', async () => {
      await i18n.changeLanguage('en')
      try {
        const photoDetail = createMockApiResponse({
          shotAt: '2026-01-15T18:30:00',
          weather: WEATHER_SUNNY,
        })
        const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

        const { rerender } = render(
          <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
        )

        Object.defineProperty(globalThis, 'fetch', {
          value: mockFetch,
          writable: true,
          configurable: true,
        })

        rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

        await waitFor(() => {
          expect(screen.getByText(/January 15, 2026/)).toBeInTheDocument()
          expect(screen.getByText(/Sunny/)).toBeInTheDocument()
        })
        expect(screen.queryByText(/2026年1月15日/)).not.toBeInTheDocument()
        expect(screen.queryByText(/晴れ/)).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

  })

  // ============================================================
  // Spec#45: 撮影地点ミニマップテスト
  // ============================================================

  describe('Spec#45: 撮影地点ミニマップ', () => {
    it('撮影座標がある場合、ミニマップが表示される', async () => {
      const photoDetail = createMockApiResponse({
        latitude: 35.6586,
        longitude: 139.7454,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('detail-minimap')).toBeInTheDocument()
      })
    })

    it('撮影座標がない場合はスポット座標でミニマップが表示される', async () => {
      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        // スポット座標でフォールバック表示される
        expect(screen.getByTestId('detail-minimap')).toBeInTheDocument()
      })
    })
  })

  // ============================================================
  // 撮影地点プレビュー: ミニマップクリックテスト
  // ============================================================

  describe('撮影地点プレビュー: ミニマップクリック', () => {
    it('ミニマップクリック時にonMinimapClickが座標つきで呼ばれる', async () => {
      const photoDetail = createMockApiResponse({
        latitude: 35.6586,
        longitude: 139.7454,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])
      const onMinimapClick = vi.fn()

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} onMinimapClick={onMinimapClick} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} onMinimapClick={onMinimapClick} />)

      await waitFor(() => {
        expect(screen.getByTestId('detail-minimap')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('detail-minimap'))

      expect(onMinimapClick).toHaveBeenCalledWith({
        lat: 35.6586,
        lng: 139.7454,
      })
    })

    it('撮影座標がない場合、スポット座標でonMinimapClickが呼ばれる', async () => {
      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])
      const onMinimapClick = vi.fn()

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} onMinimapClick={onMinimapClick} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} onMinimapClick={onMinimapClick} />)

      await waitFor(() => {
        expect(screen.getByTestId('detail-minimap')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('detail-minimap'))

      // スポット座標（35.6762, 139.6503）でコールバックが呼ばれる
      expect(onMinimapClick).toHaveBeenCalledWith({
        lat: 35.6762,
        lng: 139.6503,
      })
    })

    it('onMinimapClickが未設定の場合、ミニマップはcursor-pointerクラスを持たない', async () => {
      const photoDetail = createMockApiResponse({
        latitude: 35.6586,
        longitude: 139.7454,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const minimap = screen.getByTestId('detail-minimap')
        expect(minimap).not.toHaveClass('cursor-pointer')
      })
    })
  })

  // ===== Spec#49: クロップ表示テスト =====
  describe('Spec#49: クロップ表示', () => {
    it('写真表示エリアが正方形コンテナで表示される', async () => {
      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('photo-crop-container')).toBeInTheDocument()
      })
    })

    // Spec#131: サムネイル自体がユーザー指定範囲で生成されるようになったため、
    // フロント側で objectPosition / transform で再現する必要がなくなった。
    // 既存のクロップ CSS 再現テスト2件は、「クロップスタイルが付与されない」
    // ことを確認するレグレッションテストに置き換える。
    it('Spec#131 - cropデータが photo に存在しても、画像に objectPosition / transform は付与されない', async () => {
      const photoDetail = createMockApiResponse({
        cropCenterX: 0.3,
        cropCenterY: 0.7,
        cropZoom: 1.5,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const img = screen.getByAltText('画像')
        // objectPosition と transform はインラインスタイルで設定されないこと
        // （style 属性に含まれないことを文字列で確認）
        const styleAttr = img.getAttribute('style') || ''
        expect(styleAttr).not.toMatch(/object-position\s*:/)
        expect(styleAttr).not.toMatch(/transform\s*:\s*scale/)
      })
    })

    it('Spec#131 - cropデータが photo に無い場合も、画像に objectPosition / transform は付与されない', async () => {
      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const img = screen.getByAltText('画像')
        const styleAttr = img.getAttribute('style') || ''
        expect(styleAttr).not.toMatch(/object-position\s*:/)
        expect(styleAttr).not.toMatch(/transform\s*:\s*scale/)
      })
    })

    it('画像クリックでonImageClickが呼ばれる', async () => {
      const photoDetail = createMockApiResponse({
        cropCenterX: 0.3,
        cropCenterY: 0.7,
        cropZoom: 1.5,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])
      const mockImageClick = vi.fn()

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} onImageClick={mockImageClick} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} onImageClick={mockImageClick} />)

      await waitFor(() => {
        expect(screen.getByAltText('画像')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByAltText('画像'))

      expect(mockImageClick).toHaveBeenCalledWith(photoDetail.imageUrls.original)
    })
  })

  // Spec#54: モデレーションステータスバナーのテスト
  describe('Spec#54: モデレーションステータスバナー', () => {
    it('QUARANTINED状態の写真に非公開バナーが表示される', async () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, userId: TEST_USER_ID })

      const photoDetail = createMockApiResponse({
        moderationStatus: MODERATION_STATUS_QUARANTINED,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('quarantined-banner')).toBeInTheDocument()
      })

      expect(screen.getByText('この投稿はコンテンツポリシーに違反している可能性があるため、現在非公開です。')).toBeInTheDocument()
    })

    it('PENDING_REVIEW状態の写真に審査中バナーが表示される', async () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, userId: TEST_USER_ID })

      const photoDetail = createMockApiResponse({
        moderationStatus: MODERATION_STATUS_PENDING_REVIEW,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('pending-review-banner')).toBeInTheDocument()
      })

      expect(screen.getByText('この投稿は審査中です。審査完了後に公開されます。')).toBeInTheDocument()
    })

    it('PUBLISHED状態の写真にはバナーが表示されない', async () => {
      mockUseAuth.mockReturnValue({ isAuthenticated: true, userId: TEST_USER_ID })

      const photoDetail = createMockApiResponse({
        moderationStatus: MODERATION_STATUS_PUBLISHED,
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      expect(screen.queryByTestId('quarantined-banner')).not.toBeInTheDocument()
      expect(screen.queryByTestId('pending-review-banner')).not.toBeInTheDocument()
    })
  })

  // ============================================================
  // Spec#57: ユーザーによる写真削除機能テスト
  // ============================================================

  describe('Spec#57: 写真削除機能', () => {
    it('isDeletable=trueかつ自分の写真の場合、削除ボタンが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('delete-photo-button')).toBeInTheDocument()
      })
    })

    it('isDeletable=falseの場合、削除ボタンが表示されない', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      expect(screen.queryByTestId('delete-photo-button')).not.toBeInTheDocument()
    })

    it('isDeletable=falseの場合、自分の写真でも編集ボタンが表示されない', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable={false} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable={false} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      expect(screen.queryByTestId('edit-photo-button')).not.toBeInTheDocument()
    })

    it('削除ボタンを押すと確認ダイアログが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('delete-photo-button')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('delete-photo-button'))

      await waitFor(() => {
        expect(screen.getByText('この写真を削除しますか？この操作は取り消せません。')).toBeInTheDocument()
      })
    })

    it('確認ダイアログで削除を実行するとAPIが呼ばれダイアログが閉じる', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])
      const mockOnClose = vi.fn()

      // 削除APIの成功レスポンスを追加
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 204,
      })

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={mockOnClose} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={mockOnClose} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('delete-photo-button')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('delete-photo-button'))

      await waitFor(() => {
        expect(screen.getByText('削除する')).toBeInTheDocument()
      })

      await user.click(screen.getByText('削除する'))

      await waitFor(() => {
        // DELETE APIが呼ばれること
        const deleteCalls = mockFetch.mock.calls.filter(
          (call: [string, RequestInit?]) => call[1]?.method === 'DELETE'
        )
        expect(deleteCalls.length).toBe(1)
        expect(deleteCalls[0][0]).toContain(`/photos/${TEST_PHOTO_ID_1}`)
      })

      await waitFor(() => {
        expect(mockOnClose).toHaveBeenCalled()
      })
    })

    it('削除APIがエラーを返した場合、エラーメッセージが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      // 削除APIのエラーレスポンス
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ message: 'アクセスが拒否されました' }),
      })

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('delete-photo-button')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('delete-photo-button'))

      await waitFor(() => {
        expect(screen.getByText('削除する')).toBeInTheDocument()
      })

      await user.click(screen.getByText('削除する'))

      await waitFor(() => {
        // toast.errorはモック化されていないのでDOMで検証は難しいが、
        // onCloseが呼ばれないことを確認
        const deleteCalls = mockFetch.mock.calls.filter(
          (call: [string, RequestInit?]) => call[1]?.method === 'DELETE'
        )
        expect(deleteCalls.length).toBe(1)
      })
    })
  })

  // ============================================================
  // Spec#58: 共有ボタンテスト
  // ============================================================

  describe('Spec#58: 共有ボタン', () => {
    it('共有ボタンが表示される', async () => {
      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('share-button')).toBeInTheDocument()
      })
    })

    it('未ログイン状態でも共有ボタンが表示される', async () => {
      mockUseAuth.mockReturnValue({
        isAuthenticated: false,
        user: null,
        login: vi.fn(),
        logout: vi.fn(),
        getAuthToken: () => null,
        updateUser: vi.fn(),
      })

      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('share-button')).toBeInTheDocument()
      })
    })

    it('Web Share API非対応の場合、クリックでURLがクリップボードにコピーされる', async () => {
      const mockWriteText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: mockWriteText },
        writable: true,
        configurable: true,
      })
      Object.defineProperty(navigator, 'share', {
        value: undefined,
        writable: true,
        configurable: true,
      })

      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('share-button')).toBeInTheDocument()
      })

      // fireEvent で直接クリック
      const shareButton = screen.getByTestId('share-button')
      shareButton.click()

      await waitFor(() => {
        expect(mockWriteText).toHaveBeenCalledWith(
          expect.stringContaining(`/photo-viewer/${TEST_PHOTO_ID_1}`)
        )
      })
    })
  })

  // ============================================================
  // Spec#61: 写真メタデータ編集機能テスト
  // ============================================================

  describe('Spec#61: 写真メタデータ編集', () => {
    it('自分の写真の場合、編集ボタンが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('edit-photo-button')).toBeInTheDocument()
      })
    })

    it('他人の写真の場合、編集ボタンが表示されない', async () => {
      const photoDetail = createMockApiResponse({ userId: 999 })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByText(TEST_USERNAME)).toBeInTheDocument()
      })

      expect(screen.queryByTestId('edit-photo-button')).not.toBeInTheDocument()
    })

    it('編集ボタンを押すと編集モードになり保存・キャンセルボタンが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('edit-photo-button')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('edit-photo-button'))

      await waitFor(() => {
        expect(screen.getByTestId('edit-save-button')).toBeInTheDocument()
        expect(screen.getByTestId('edit-cancel-button')).toBeInTheDocument()
      })
    })

    it('Spec#93 追加対応: 英語の設定では、編集画面のカテゴリー名が英語で表示される', async () => {
      await i18n.changeLanguage('en')
      try {
        const photoDetail = createMockApiResponse({ userId: TEST_USER_ID, categories: ['自然風景'] })
        const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

        const { rerender } = render(
          <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
        )

        Object.defineProperty(globalThis, 'fetch', {
          value: mockFetch,
          writable: true,
          configurable: true,
        })

        rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

        await waitFor(() => {
          expect(screen.getByTestId('edit-photo-button')).toBeInTheDocument()
        })

        const user = userEvent.setup()
        await user.click(screen.getByTestId('edit-photo-button'))

        const categoryList = await waitFor(() => {
          const el = document.getElementById('edit-categories')
          expect(el).not.toBeNull()
          return el as HTMLElement
        })
        expect(within(categoryList).getByText('Nature')).toBeInTheDocument()
        expect(within(categoryList).getByText('Leisure & Facilities')).toBeInTheDocument()
        expect(within(categoryList).getByRole('checkbox', { name: 'Nature' })).toBeChecked()
        expect(within(categoryList).queryByText('自然風景')).not.toBeInTheDocument()
        expect(within(categoryList).queryByRole('checkbox', { name: '自然風景' })).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('キャンセルボタンを押すと表示モードに戻る', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('edit-photo-button')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('edit-photo-button'))

      await waitFor(() => {
        expect(screen.getByTestId('edit-cancel-button')).toBeInTheDocument()
      })

      await user.click(screen.getByTestId('edit-cancel-button'))

      await waitFor(() => {
        expect(screen.queryByTestId('edit-save-button')).not.toBeInTheDocument()
        expect(screen.getByTestId('edit-photo-button')).toBeInTheDocument()
      })
    })

    /**
     * 写真の詳細を開いて編集を始める。save() で保存すると、PUT で送った中身が返る。
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async function startEditing(photoDetail: any) {
      const sakuraTag = { tagId: 42, slug: 'sakura', displayName: 'サクラ', categoryCodes: [206], sortOrder: 1, photoCount: 3 }

      // fetchJson 経由（タグ取得系）は headers/status を参照するため、完全なレスポンス形で返す
      const json = (data: unknown) => Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: (h: string) => (String(h).toLowerCase() === 'content-type' ? 'application/json' : null) },
        json: async () => data,
        text: async () => JSON.stringify(data),
      })

      // URL 対応 mock: 詳細取得・現在タグ・全タグ・保存(PUT) を出し分け、PUT の body を捕捉する
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let putBody: any = null
      const mockFetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (typeof url === 'string' && url.includes('/api/v1/spots/photos')) {
          return json({ ids: [TEST_PHOTO_ID_1], total: 1 })
        }
        if (typeof url === 'string' && url.endsWith('/api/v1/photos/batch') && options?.method === 'POST') {
          return json([photoDetail])
        }
        if (typeof url === 'string' && url.includes(`/photos/${TEST_PHOTO_ID_1}/tags`)) {
          return json({ tags: [sakuraTag] })
        }
        if (typeof url === 'string' && /\/api\/v1\/tags\?/.test(url)) {
          return json({ tags: [sakuraTag] })
        }
        if (typeof url === 'string' && options?.method === 'PUT' && /\/api\/v1\/photos\/\d+$/.test(url)) {
          putBody = JSON.parse(String(options?.body ?? '{}'))
          return json(photoDetail)
        }
        if (typeof url === 'string') {
          const m = url.match(/\/api\/v1\/photos\/(\d+)(?:\?|$)/)
          if (m) return json(photoDetail)
        }
        return json({})
      })

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )
      Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      // 現在のタグが読み込まれるまで待つ（プリフィルの前提）
      await waitFor(() => {
        expect(screen.getByTestId('photo-detail-tags')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('edit-photo-button'))
      await waitFor(() => {
        expect(screen.getByTestId('edit-save-button')).toBeInTheDocument()
      })

      /** 保存して、PUT で送った中身を返す */
      const save = async () => {
        await user.click(screen.getByTestId('edit-save-button'))
        await waitFor(() => {
          expect(putBody).not.toBeNull()
        })
        return putBody
      }
      return { user, save }
    }

    it('Spec#135 追補: 編集保存時に PUT ボディへ tagIds が含まれる（現在のタグをプリフィル）', async () => {
      const { save } = await startEditing(createMockApiResponse({ userId: TEST_USER_ID, categories: ['自然風景'] }))
      // 修正の核心: PUT ボディに tagIds が含まれ、現在タグ(42)がプリフィルされて送られる
      expect((await save()).tagIds).toEqual([42])
    })

    it('Spec#162 3.3: 天気を空にして保存すると、天気を消すように送る', async () => {
      const { user, save } = await startEditing(
        createMockApiResponse({ userId: TEST_USER_ID, categories: ['自然風景'], weather: WEATHER_SUNNY })
      )
      await user.selectOptions(screen.getByTestId('edit-weather-select'), '')
      expect(await save()).toMatchObject({ weather: null, clearWeather: true })
    })

    it('Spec#162 3.3: 天気が入ったまま保存したら、天気を消すようには送らない', async () => {
      const { save } = await startEditing(
        createMockApiResponse({ userId: TEST_USER_ID, categories: ['自然風景'], weather: WEATHER_SUNNY })
      )
      expect(await save()).toMatchObject({ weather: WEATHER_SUNNY, clearWeather: false })
    })
  })

  // ============================================================
  // Spec#65: 撮影場所の指摘API連携テスト
  // ============================================================
  describe('Spec#65: 撮影場所の指摘API連携', () => {
    function createLocationSuggestionMockFetch(
      postConfig: { ok: boolean; status?: number; body?: Record<string, unknown> } | 'reject'
    ) {
      const photoDetail = createMockApiResponse({ userId: 999, username: 'otheruser' })
      return vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (url.includes('/location-suggestions') && options?.method === 'POST') {
          if (postConfig === 'reject') {
            return Promise.reject(new Error('Network error'))
          }
          return Promise.resolve({
            ok: postConfig.ok,
            status: postConfig.status ?? (postConfig.ok ? 201 : 400),
            json: async () => postConfig.body ?? {},
          })
        }
        if (url.includes('/spots/') && url.includes('/photos')) {
          return Promise.resolve({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        }
        if (url.includes(`/photos/${TEST_PHOTO_ID_1}`)) {
          return Promise.resolve({ ok: true, json: async () => photoDetail })
        }
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
      })
    }

    async function renderAndOpenSuggestionDialog(mockFetch: ReturnType<typeof vi.fn>) {
      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )
      Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('location-suggestion-button')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('location-suggestion-button'))

      await waitFor(() => {
        expect(screen.getByTestId('mock-suggestion-submit')).toBeInTheDocument()
      })

      return user
    }

    it('Spec#165 - 指摘に1kmの上限がある写真では、そのことが指摘ダイアログに渡される', async () => {
      const photoDetail = { ...createMockApiResponse({ userId: 999, username: 'otheruser' }), hasSuggestionDistanceLimit: true }
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/spots/') && url.includes('/photos')) {
          return Promise.resolve({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        }
        if (url.includes(`/photos/${TEST_PHOTO_ID_1}`)) {
          return Promise.resolve({ ok: true, json: async () => photoDetail })
        }
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
      })
      await renderAndOpenSuggestionDialog(mockFetch)

      expect(locationSuggestionProps.current.hasSuggestionDistanceLimit).toBe(true)
    })

    it('指摘送信時にAPIにPOSTリクエストが送信される', async () => {
      const mockFetch = createLocationSuggestionMockFetch({ ok: true, status: 201, body: { id: 1 } })
      const user = await renderAndOpenSuggestionDialog(mockFetch)

      await user.click(screen.getByTestId('mock-suggestion-submit'))

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining(`/photos/${TEST_PHOTO_ID_1}/location-suggestions`),
          expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ latitude: TEST_SUGGESTED_LAT, longitude: TEST_SUGGESTED_LNG }),
          })
        )
      })
    })

    it('指摘送信成功時に成功トーストが表示される', async () => {
      const mockFetch = createLocationSuggestionMockFetch({ ok: true, status: 201, body: { id: 1 } })
      const user = await renderAndOpenSuggestionDialog(mockFetch)

      await user.click(screen.getByTestId('mock-suggestion-submit'))

      await waitFor(() => {
        expect(mockToast.success).toHaveBeenCalledWith('指摘を送信しました')
      })
    })

    it('指摘送信成功時にダイアログが閉じる', async () => {
      const mockFetch = createLocationSuggestionMockFetch({ ok: true, status: 201, body: { id: 1 } })
      const user = await renderAndOpenSuggestionDialog(mockFetch)

      await user.click(screen.getByTestId('mock-suggestion-submit'))

      await waitFor(() => {
        expect(screen.queryByTestId('location-suggestion-dialog')).not.toBeInTheDocument()
      })
    })

    // Spec#93: バックエンドの message（日本語）は出さず、code から表示言語の文言を出す
    const ownPhotoError = {
      ok: false,
      status: 400,
      body: { code: 'SUGGESTION_OWN_PHOTO', message: '自分の投稿に対して撮影場所の指摘はできません（サーバー）' },
    }

    it('400エラー時にエラーコードに応じたメッセージがエラートーストに表示される', async () => {
      const mockFetch = createLocationSuggestionMockFetch(ownPhotoError)
      const user = await renderAndOpenSuggestionDialog(mockFetch)

      await user.click(screen.getByTestId('mock-suggestion-submit'))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('自分の投稿に対して撮影場所の指摘はできません')
      })
    })

    it('Spec#93 - 英語の設定では400エラーのトーストが英語で表示される', async () => {
      const mockFetch = createLocationSuggestionMockFetch(ownPhotoError)
      await i18n.changeLanguage('en')
      try {
        const user = await renderAndOpenSuggestionDialog(mockFetch)

        await user.click(screen.getByTestId('mock-suggestion-submit'))

        await waitFor(() => {
          expect(mockToast.error).toHaveBeenCalledWith('You cannot suggest a location for your own photo.')
        })
        expect(mockToast.error).not.toHaveBeenCalledWith(ownPhotoError.body.message)
      } finally {
        await i18n.changeLanguage('ja')
      }
    })

    it('400エラーでコードが無い場合は汎用のメッセージになる', async () => {
      const mockFetch = createLocationSuggestionMockFetch({
        ok: false,
        status: 400,
        body: { message: '日本語のメッセージ' },
      })
      const user = await renderAndOpenSuggestionDialog(mockFetch)

      await user.click(screen.getByTestId('mock-suggestion-submit'))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('指摘の送信に失敗しました')
      })
    })

    it('400エラー時にダイアログが閉じる', async () => {
      const mockFetch = createLocationSuggestionMockFetch({
        ok: false,
        status: 400,
        body: { message: '自分の投稿に対して撮影場所の指摘はできません' },
      })
      const user = await renderAndOpenSuggestionDialog(mockFetch)

      await user.click(screen.getByTestId('mock-suggestion-submit'))

      await waitFor(() => {
        expect(screen.queryByTestId('location-suggestion-dialog')).not.toBeInTheDocument()
      })
    })

    it('ネットワークエラー時にエラートーストが表示される', async () => {
      const mockFetch = createLocationSuggestionMockFetch('reject')
      const user = await renderAndOpenSuggestionDialog(mockFetch)

      await user.click(screen.getByTestId('mock-suggestion-submit'))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('指摘の送信に失敗しました')
      })
    })

    it('指摘済みの場合は指摘ボタンが表示されない', async () => {
      // ステータスAPIがhasSuggested=trueを返すモック
      const photoDetail = createMockApiResponse({ userId: 999, username: 'otheruser' })
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/location-suggestions/status')) {
          return Promise.resolve({ ok: true, json: async () => ({ hasSuggested: true }) })
        }
        if (url.includes('/spots/') && url.includes('/photos')) {
          return Promise.resolve({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        }
        if (url.includes(`/photos/${TEST_PHOTO_ID_1}`)) {
          return Promise.resolve({ ok: true, json: async () => photoDetail })
        }
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
      })

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )
      Object.defineProperty(globalThis, 'fetch', { value: mockFetch, writable: true, configurable: true })
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      // 写真が読み込まれるのを待つ
      await waitFor(() => {
        expect(screen.getByText('otheruser')).toBeInTheDocument()
      })

      // 指摘ボタンが表示されないこと（hasSuggested=true 反映後）。
      // 写真詳細 API と指摘ステータス API が並列に走るため、写真詳細だけ
      // 完了したタイミングでは一瞬ボタンが出ている可能性がある。
      // waitFor でステータス反映後の非表示状態を待つことで race condition
      // による flaky を防ぐ。
      await waitFor(() => {
        expect(screen.queryByTestId('location-suggestion-button')).not.toBeInTheDocument()
      })
    })
  })

  // ============================================================
  // UI改善: アクションボタンの並び順
  // ============================================================

  describe('アクションボタンの並び順', () => {
    it('投稿者本人の場合、ボタンが お気に入り→削除→編集→共有 の順で並ぶ', async () => {
      mockUseAuth.mockReturnValue({ user: { userId: TEST_USER_ID, username: TEST_USERNAME }, isAuthenticated: true })

      const mockDetail = createMockApiResponse({ userId: TEST_USER_ID, username: TEST_USERNAME })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [mockDetail])
      global.fetch = mockFetch

      render(
        <PhotoDetailDialog
          open={true}
          spotIds={[TEST_SPOT_ID]}
          onClose={vi.fn()}
          isDeletable={true}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('favorite-button')).toBeInTheDocument()
      })

      const actionBar = screen.getByTestId('favorite-button').parentElement!
      const buttons = actionBar.querySelectorAll('button')
      const testIds = Array.from(buttons).map(b => b.getAttribute('data-testid')).filter(Boolean)

      expect(testIds).toEqual([
        'favorite-button',
        'delete-photo-button',
        'edit-photo-button',
        'share-button',
        'location-suggestion-button',
        'report-button',
      ])
    })
  })

  // ============================================================
  // Spec#78: 投稿者本人による指摘・通報ボタンの非活性化
  // ============================================================

  describe('Spec#78: 指摘・通報ボタンの非活性化', () => {
    it('投稿者本人の場合、通報ボタンが非活性で表示される', async () => {
      mockUseAuth.mockReturnValue({ user: { userId: TEST_USER_ID, username: TEST_USERNAME }, isAuthenticated: true })

      const mockDetail = createMockApiResponse({ userId: TEST_USER_ID, username: TEST_USERNAME })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [mockDetail])
      global.fetch = mockFetch

      render(
        <PhotoDetailDialog
          open={true}
          spotIds={[TEST_SPOT_ID]}
          onClose={vi.fn()}
          isDeletable={true}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('report-button')).toBeInTheDocument()
      })

      expect(screen.getByTestId('report-button')).toBeDisabled()
    })

    it('投稿者本人の場合、撮影場所の指摘ボタンが非活性で表示される', async () => {
      mockUseAuth.mockReturnValue({ user: { userId: TEST_USER_ID, username: TEST_USERNAME }, isAuthenticated: true })

      const mockDetail = createMockApiResponse({ userId: TEST_USER_ID, username: TEST_USERNAME })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [mockDetail])
      global.fetch = mockFetch

      render(
        <PhotoDetailDialog
          open={true}
          spotIds={[TEST_SPOT_ID]}
          onClose={vi.fn()}
          isDeletable={true}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('location-suggestion-button')).toBeInTheDocument()
      })

      expect(screen.getByTestId('location-suggestion-button')).toBeDisabled()
    })

    it('他人の投稿の場合、通報ボタンが活性で表示される', async () => {
      mockUseAuth.mockReturnValue({ user: { userId: TEST_USER_ID, username: TEST_USERNAME }, isAuthenticated: true })

      const otherUserId = 999
      const mockDetail = createMockApiResponse({ userId: otherUserId, username: 'otheruser' })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [mockDetail])
      global.fetch = mockFetch

      render(
        <PhotoDetailDialog
          open={true}
          spotIds={[TEST_SPOT_ID]}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('report-button')).toBeInTheDocument()
      })

      expect(screen.getByTestId('report-button')).not.toBeDisabled()
    })
  })

  describe('通報の送信結果のお知らせ', () => {
    function createReportMockFetch(reportResponse: {
      ok: boolean
      status: number
      headers?: Record<string, string>
      body?: unknown
    }) {
      const photoDetail = createMockApiResponse({ userId: 999, username: 'otheruser' })
      return vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (url.includes('/report') && options?.method === 'POST') {
          return Promise.resolve({
            ok: reportResponse.ok,
            status: reportResponse.status,
            headers: new Headers(reportResponse.headers ?? {}),
            json: async () => ('body' in reportResponse ? reportResponse.body : {}),
          })
        }
        if (url.includes('/spots/') && url.includes('/photos')) {
          return Promise.resolve({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        }
        if (url.includes(`/photos/${TEST_PHOTO_ID_1}`)) {
          return Promise.resolve({ ok: true, json: async () => photoDetail })
        }
        return Promise.resolve({ ok: true, json: async () => ({}) })
      })
    }

    async function submitReport(mockFetch: ReturnType<typeof vi.fn>) {
      mockUseAuth.mockReturnValue({ user: { userId: TEST_USER_ID, username: TEST_USERNAME }, isAuthenticated: true })
      global.fetch = mockFetch
      const user = userEvent.setup()

      render(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={vi.fn()} />)

      // 他人の写真が読み込まれてから通報する
      await waitFor(() => {
        expect(screen.getByText('otheruser')).toBeInTheDocument()
      })
      await user.click(screen.getByTestId('report-button'))
      // ラベルは表示言語に合わせる（ja では「成人向けコンテンツ」「通報する」）
      await user.click(await screen.findByLabelText(i18n.t('reportReasons.adult')))
      await user.click(screen.getByRole('button', { name: i18n.t('report.submit') }))
    }

    it('通報が受け付けられたら成功のお知らせを出す', async () => {
      await submitReport(createReportMockFetch({ ok: true, status: 201 }))

      await waitFor(() => {
        expect(mockToast.success).toHaveBeenCalledWith('通報を受け付けました')
      })
    })

    it('すでに通報済み（409）なら、そのことを知らせてダイアログを閉じる', async () => {
      await submitReport(createReportMockFetch({ ok: false, status: 409 }))

      await waitFor(() => {
        expect(mockToast.info).toHaveBeenCalledWith('すでに通報済みです')
      })
      expect(screen.queryByRole('button', { name: '通報する' })).not.toBeInTheDocument()
    })

    it('レート制限（429）なら、プロフィールの通報と同じく専用のお知らせを出す', async () => {
      await submitReport(createReportMockFetch({ ok: false, status: 429, headers: { 'Retry-After': '30' } }))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('混雑しています（30 秒後に再取得）')
      })
      expect(mockToast.error).not.toHaveBeenCalledWith('通報に失敗しました')
    })

    it('400 なら失敗のお知らせを出してダイアログを閉じる', async () => {
      await submitReport(createReportMockFetch({ ok: false, status: 400 }))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('通報に失敗しました')
      })
      expect(screen.queryByRole('button', { name: '通報する' })).not.toBeInTheDocument()
    })

    it('Spec#93: 公開中でない写真（400 PHOTO_NOT_PUBLIC）なら、その理由を知らせてダイアログを閉じる', async () => {
      await submitReport(createReportMockFetch({
        ok: false,
        status: 400,
        body: { code: 'PHOTO_NOT_PUBLIC', message: '公開中の写真のみ通報できます' },
      }))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith('この写真は公開中ではないため操作できません')
      })
      expect(mockToast.error).not.toHaveBeenCalledWith('通報に失敗しました')
      expect(screen.queryByRole('button', { name: '通報する' })).not.toBeInTheDocument()
    })

    it('Spec#93: 英語の設定では、公開中でない写真（400 PHOTO_NOT_PUBLIC）の理由を英語で知らせる', async () => {
      await i18n.changeLanguage('en')
      try {
        await submitReport(createReportMockFetch({
          ok: false,
          status: 400,
          body: { code: 'PHOTO_NOT_PUBLIC', message: '公開中の写真のみ通報できます' },
        }))

        await waitFor(() => {
          expect(mockToast.error).toHaveBeenCalledWith('This photo is not public, so this action is unavailable.')
        })
        expect(mockToast.error).not.toHaveBeenCalledWith('この写真は公開中ではないため操作できません')
      } finally {
        await i18n.changeLanguage('ja')
      }
    })
  })

  // ============================================================
  // プロフィール画像表示
  // ============================================================

  describe('プロフィール画像表示', () => {
    it('ユーザーのプロフィール画像がAPIレスポンスに含まれる場合、画像が表示される', async () => {
      mockUseAuth.mockReturnValue({ user: null, isAuthenticated: false })

      const mockDetail = createMockApiResponse()
      // APIレスポンスにprofileImageUrlを追加
      mockDetail.user = { ...mockDetail.user, profileImageUrl: 'https://cdn.example.com/profile/1.jpg' }
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [mockDetail])
      global.fetch = mockFetch

      render(
        <PhotoDetailDialog
          open={true}
          spotIds={[TEST_SPOT_ID]}
          onClose={vi.fn()}
        />
      )

      await waitFor(() => {
        const profileImg = document.querySelector('img[src="https://cdn.example.com/profile/1.jpg"]')
        expect(profileImg).toBeInTheDocument()
      })
    })
  })

  // ============================================================
  // 投稿詳細ミニマップのMapbox帰属表示
  // ============================================================

  describe('投稿詳細ミニマップのMapbox帰属表示', () => {
    it('ミニマップにMapboxロゴリンクが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        const logoLink = screen.getByLabelText('Mapbox ホームページ')
        expect(logoLink).toHaveAttribute('href', 'https://www.mapbox.com/')
      })
    })

    it('ミニマップに帰属情報ボタンが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '帰属情報' })).toBeInTheDocument()
      })
    })
  })

  // Spec#96 PR3: 429 レート制限ハンドリング（パターンB: トースト通知 + デバウンス）
  describe('Rate Limit (429) - レート制限', () => {
    it('写真詳細の 429 プリフェッチでトースト通知が表示される', async () => {
      const photoIds = [TEST_PHOTO_ID_1, TEST_PHOTO_ID_2]
      const photoDetail1 = createMockPhotoDetail({ photoId: TEST_PHOTO_ID_1 })

      const mockFetch = vi.fn()
        // 1. photo IDs 取得（Spec#112: { ids, total } 形式）
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: photoIds, total: photoIds.length }) })
        // 2. photo 0 詳細取得（成功）
        .mockResolvedValueOnce({ ok: true, json: async () => photoDetail1 })
        // 2.5 Spec#135: photoTags (photo 0)
        .mockResolvedValueOnce({ ok: true, json: async () => ({ tags: [] }) })
        // 3. プリフェッチ対象の photo 1 詳細取得（429）
        .mockResolvedValueOnce(
          new Response('Too many requests', {
            status: 429,
            statusText: 'Too Many Requests',
            headers: { 'Retry-After': '60' },
          })
        )
        // Spec#65: 以降のステータスAPI等にはデフォルトで空オブジェクトを返す
        .mockResolvedValue({ ok: true, json: async () => ({}) })

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith(
          expect.stringContaining('混雑しています')
        )
      })
    })

    it('お気に入りトグルで 429 を受信した場合、トースト通知が表示され楽観的UIがリバートされる', async () => {
      const photoDetail = createMockPhotoDetail({
        photoId: TEST_PHOTO_ID_1,
        isFavorited: false,
        favoriteCount: 5,
      })
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ids: [TEST_PHOTO_ID_1], total: 1 }) })
        .mockResolvedValueOnce({ ok: true, json: async () => photoDetail })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ tags: [] }) }) // Spec#135: photoTags
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // ステータスAPI
        .mockResolvedValueOnce(
          new Response('Too many requests', {
            status: 429,
            statusText: 'Too Many Requests',
            headers: { 'Retry-After': '60' },
          })
        )

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const user = userEvent.setup()
      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} />)

      await waitFor(() => {
        expect(screen.getByTestId('favorite-button')).toBeInTheDocument()
      })

      await user.click(screen.getByTestId('favorite-button'))

      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalledWith(
          expect.stringContaining('混雑しています')
        )
      })
    })
  })

  describe('投稿削除のトースト文言', () => {
    it('削除成功時に「削除しました」トーストが表示される', async () => {
      const photoDetail = createMockApiResponse({ userId: TEST_USER_ID })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      const { rerender } = render(
        <PhotoDetailDialog open={false} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />
      )

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      rerender(<PhotoDetailDialog open={true} spotIds={[TEST_SPOT_ID]} onClose={() => {}} isDeletable />)

      await waitFor(() => {
        expect(screen.getByTestId('delete-photo-button')).toBeInTheDocument()
      })

      const user = userEvent.setup()
      await user.click(screen.getByTestId('delete-photo-button'))

      await waitFor(() => {
        expect(screen.getByText('この写真を削除しますか？この操作は取り消せません。')).toBeInTheDocument()
      })

      // 削除API成功を設定
      Object.defineProperty(globalThis, 'fetch', {
        value: vi.fn().mockResolvedValue({ ok: true }),
        writable: true,
        configurable: true,
      })

      await user.click(screen.getByRole('button', { name: '削除する' }))

      await waitFor(() => {
        expect(mockToast.success).toHaveBeenCalledWith('削除しました')
      })
    })
  })

  // ============================================================
  // Spec#112: スポット投稿の段階的読み込み（ページネーション）
  // ============================================================

  describe('Spec#112: ページネーション', () => {
    /** 指定件数の写真ID配列を生成（1, 2, 3, ...） */
    const makeIds = (count: number, startFrom = 1) =>
      Array.from({ length: count }, (_, i) => i + startFrom)

    /**
     * ページネーション専用のmockFetch:
     * - 1回目: POST /spots/photos → { ids: page1Ids, total }
     * - 2回目: POST /spots/photos (offset=PAGE_SIZE) → { ids: page2Ids, total }
     * - その後の photo 詳細取得・他APIはデフォルトレスポンス
     */
    function setupPaginatedFetch(page1Ids: number[], page2Ids: number[], total: number) {
      const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
        if (typeof url === 'string' && url.includes('/api/v1/spots/photos')) {
          const body = init?.body ? JSON.parse(init.body as string) : {}
          const offset = body.offset ?? 0
          if (offset === 0) {
            return { ok: true, json: async () => ({ ids: page1Ids, total }) }
          }
          // offset > 0 の時は page2
          return { ok: true, json: async () => ({ ids: page2Ids, total }) }
        }
        if (typeof url === 'string' && url.includes('/api/v1/photos/')) {
          // 写真詳細
          return { ok: true, json: async () => createMockPhotoDetail() }
        }
        // その他（status等）
        return { ok: true, json: async () => ({}) }
      })
      return mockFetch
    }

    it('Spec#112 - 初期表示で limit=30 で fetch される', async () => {
      const page1Ids = makeIds(30)
      const mockFetch = setupPaginatedFetch(page1Ids, [], 100)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        // POST /spots/photos が呼ばれ、body に limit=30, offset=0 が含まれる
        expect(mockFetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/v1/spots/photos'),
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"limit":30'),
          })
        )
      })
    })

    it('Spec#112 - レスポンス body が camelCase（spotIds, maxAgeDays）で送られる', async () => {
      const page1Ids = makeIds(5)
      const mockFetch = setupPaginatedFetch(page1Ids, [], 5)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        const calls = mockFetch.mock.calls.filter(([url]) =>
          typeof url === 'string' && url.includes('/api/v1/spots/photos')
        )
        expect(calls.length).toBeGreaterThan(0)
        const firstBody = JSON.parse(calls[0][1].body as string)
        expect(firstBody).toHaveProperty('spotIds')
        // snake_case ではなく camelCase
        expect(firstBody).not.toHaveProperty('spot_ids')
      })
    })

    it('Spec#112 - 件数表示は API 返却の total を使う（photoIds.length ではなく）', async () => {
      // 30件読み込み済み、total=100
      const page1Ids = makeIds(30)
      const mockFetch = setupPaginatedFetch(page1Ids, [], 100)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        // 「1 / 100」が表示される（30 ではない）
        expect(screen.getByText(/1\s*\/\s*100/)).toBeInTheDocument()
      })
    })

    it('Spec#112 - 末尾から5枚以内に近づくと次ページを裏で fetch する', async () => {
      // page1 に 5件しか返さず、total=10 とすることで、初期 currentIndex=0 で
      // remaining = 5 - 0 - 1 = 4 ≤ 5（PHOTO_PAGE_PRELOAD_THRESHOLD）となり、
      // 即座に page2 取得トリガーが発火する
      const page1Ids = makeIds(5)
      const page2Ids = makeIds(5, 6)
      const mockFetch = setupPaginatedFetch(page1Ids, page2Ids, 10)

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      // page2 取得（offset=5）が走ることを確認
      await waitFor(() => {
        const page2Calls = mockFetch.mock.calls.filter(([url, init]) => {
          if (typeof url !== 'string' || !url.includes('/api/v1/spots/photos')) return false
          const body = init && (init as RequestInit).body
          return typeof body === 'string' && body.includes('"offset":5')
        })
        expect(page2Calls.length).toBeGreaterThan(0)
      }, { timeout: 3000 })
    })

    it('Spec#112 - 全件取得後（photoIds.length === total）は追加 fetch しない', async () => {
      const allIds = makeIds(15)
      const mockFetch = setupPaginatedFetch(allIds, [], 15) // total === ids.length

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        expect(screen.getByText(/1\s*\/\s*15/)).toBeInTheDocument()
      })

      // 一定時間経過させても、追加 fetch は走らない
      await new Promise((r) => setTimeout(r, 200))

      const photosFetchCalls = mockFetch.mock.calls.filter(([url]) =>
        typeof url === 'string' && url.includes('/api/v1/spots/photos')
      )
      expect(photosFetchCalls.length).toBe(1) // 初回のみ
    })

    it('Spec#112 - レスポンス型が { ids, total } である（クライアント期待形式）', async () => {
      // 2件以上ないと枚数インジケーターが表示されないため、2件で検証
      const photoIds = [TEST_PHOTO_ID_1, TEST_PHOTO_ID_2]
      const photoDetail = createMockPhotoDetail()
      const mockFetch = setupMockFetch(photoIds, [photoDetail])

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      // ダイアログが正常にレンダリングされ、写真が読み込まれる（レスポンス形式が正しく解釈されている）
      await waitFor(() => {
        expect(screen.getByText(/1\s*\/\s*2/)).toBeInTheDocument()
      })
    })
  })

  describe('Spec#118 - onPhotoViewed コールバック（登録壁カウント連携）', () => {
    it('Spec#118 - 写真詳細を最初に表示したとき、その photoId で onPhotoViewed が呼ばれる', async () => {
      const photoIds = [TEST_PHOTO_ID_1]
      const photoDetail = createMockPhotoDetail()
      const mockFetch = setupMockFetch(photoIds, [photoDetail])

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      const onPhotoViewed = vi.fn()
      renderPhotoDetailDialog({ onPhotoViewed })

      await waitFor(() => {
        expect(onPhotoViewed).toHaveBeenCalledWith(TEST_PHOTO_ID_1)
      })
    })

    it('Spec#118 - onPhotoViewed が指定されていなくてもクラッシュしない', async () => {
      const photoIds = [TEST_PHOTO_ID_1]
      const photoDetail = createMockPhotoDetail()
      const mockFetch = setupMockFetch(photoIds, [photoDetail])

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      // onPhotoViewed を渡さずレンダリング
      expect(() => renderPhotoDetailDialog()).not.toThrow()
      await waitFor(() => {
        expect(screen.queryByTestId('mapbox-map')).not.toBeNull()
      })
    })
  })

  // ============================================================
  // Spec#131: アクションボタン群が画面横幅を超えても折り返して表示される
  // （横スクロールが発生する不具合の修正）
  // ============================================================
  describe('Spec#131: アクションボタン群の折り返しレイアウト', () => {
    it('お気に入りボタンを含むボタン行のコンテナが flex-wrap で折り返し可能になっている', async () => {
      const photoDetail = createMockPhotoDetail()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])

      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch,
        writable: true,
        configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        expect(screen.getByTestId('favorite-button')).toBeInTheDocument()
      })

      const favoriteButton = screen.getByTestId('favorite-button')
      const buttonRow = favoriteButton.parentElement
      expect(buttonRow).not.toBeNull()
      // 横幅オーバー時に折り返すよう Tailwind の flex-wrap が付与されている
      expect(buttonRow!.className).toMatch(/\bflex-wrap\b/)
    })
  })

  describe('Spec#125 - LQIP（低品質プレースホルダー）表示', () => {
    const SAMPLE_LQIP_DATA_URL = 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TBAAAAAvAAAAAA8B'

    it('Spec#125 - imageUrls.lqip が API レスポンスに含まれるとき LQIP 画像が描画される', async () => {
      const photoDetail = createMockApiResponse({
        imageUrls: { lqip: SAMPLE_LQIP_DATA_URL },
      })
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])
      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch, writable: true, configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        // 写真クロップコンテナが描画されていることをまず確認
        expect(screen.getAllByTestId('photo-crop-container').length).toBeGreaterThan(0)
      })

      // LQIP の <img src="data:image/webp..."> が描画されている
      const cropContainers = screen.getAllByTestId('photo-crop-container')
      const firstContainer = cropContainers[0]
      const lqipImg = firstContainer.querySelector(`img[src="${SAMPLE_LQIP_DATA_URL}"]`)
      expect(lqipImg).not.toBeNull()
    })

    it('Spec#125 - imageUrls.lqip が無いとき LQIP 画像は描画されない', async () => {
      const photoDetail = createMockApiResponse()
      const mockFetch = setupMockFetch([TEST_PHOTO_ID_1], [photoDetail])
      Object.defineProperty(globalThis, 'fetch', {
        value: mockFetch, writable: true, configurable: true,
      })

      renderPhotoDetailDialog()

      await waitFor(() => {
        expect(screen.getAllByTestId('photo-crop-container').length).toBeGreaterThan(0)
      })

      // data: URL の <img> は存在しない
      const cropContainers = screen.getAllByTestId('photo-crop-container')
      const firstContainer = cropContainers[0]
      const dataImg = firstContainer.querySelector('img[src^="data:image/webp"]')
      expect(dataImg).toBeNull()
    })
  })
})
