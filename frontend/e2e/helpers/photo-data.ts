import { Page } from '@playwright/test'
import { createPhotoFile } from './test-image'

/**
 * 写真のデータが必要な E2E テストで、サーバーの応答を用意する補助関数
 *
 * 手元では写真の保存先（S3）につながらず、DB に写真を用意できないため、応答をテスト側で決める。
 * 応答の形は、バックエンドの SpotResponse・PhotoDetailResponse などに合わせている。
 */

/** 地図のピン 1 つ分 */
export interface MockSpot {
  spotId: number
  latitude: number
  longitude: number
  photoCount: number
  /** 個別ピンの色（サーバーが件数から決める。省略時は Green） */
  pinColor?: 'Green' | 'Yellow' | 'Orange' | 'Red' | 'Purple'
  /** 写真のカテゴリーのコード（フィルターの対象にするとき） */
  categoryCode?: number
}

/** 写真詳細の応答のうち、テストで指定する項目 */
export interface MockPhotoDetail {
  photoId: number
  userId?: number
  username?: string
  placeName?: string
  favoriteCount?: number
  weather?: number
  cameraInfo?: {
    body?: string
    lens?: string
    focalLength35mm?: number
    fValue?: string
    shutterSpeed?: string
    iso?: string
    imageWidth?: number
    imageHeight?: number
  }
}

const MOCK_IMAGE_URL = 'http://localhost:5173/e2e-mock-image/photo.png'
/** 用意した写真の撮影場所（東京駅） */
export const MOCK_LOCATION = { latitude: 35.6812, longitude: 139.7671 }

/** 要求された地図の範囲とカテゴリーに合うピンだけを返す（実際の API と同じ） */
function findSpots(requestUrl: string, spots: MockSpot[]) {
  const params = new URL(requestUrl).searchParams
  const bound = (name: string) => Number(params.get(name))
  const categories = params.getAll('subject_categories').map(Number)
  return spots
    .filter(({ categoryCode }) => categories.length === 0 || (categoryCode && categories.includes(categoryCode)))
    .filter(
      ({ latitude, longitude }) =>
        latitude <= bound('north') &&
        latitude >= bound('south') &&
        longitude <= bound('east') &&
        longitude >= bound('west')
    )
    .map(({ spotId, latitude, longitude, photoCount, pinColor = 'Green' }) => ({
      spotId, latitude, longitude, photoCount, pinColor, title: '', thumbnailUrl: MOCK_IMAGE_URL,
    }))
}

/** 公開されている写真のピン（GET /api/v1/spots）を用意する */
export async function mockSpots(page: Page, spots: MockSpot[]): Promise<void> {
  await page.route(/\/api\/v1\/spots\?/, (route) =>
    route.fulfill({ json: findSpots(route.request().url(), spots) })
  )
}

/**
 * 審査中の自分の写真のピン（GET /api/v1/spots/mine-pending）を用意する。
 * 投稿の前後で中身を変えられるよう、呼ばれるたびに getSpots を見る。
 */
export async function mockMyPendingSpots(page: Page, getSpots: () => MockSpot[]): Promise<void> {
  await page.route(/\/api\/v1\/spots\/mine-pending\?/, (route) =>
    route.fulfill({ json: findSpots(route.request().url(), getSpots()) })
  )
}

function buildPhotoDetailResponse(detail: MockPhotoDetail) {
  const {
    photoId, userId = 1, username = 'テストユーザー', placeName = null, favoriteCount = 0, weather = null, cameraInfo = null,
  } = detail
  return {
    photoId,
    imageUrls: { thumbnail: MOCK_IMAGE_URL, standard: MOCK_IMAGE_URL, original: MOCK_IMAGE_URL },
    placeName,
    shotAt: '2025-11-11T14:30:00',
    weather,
    isFavorited: false,
    favoriteCount,
    cameraInfo,
    user: { userId, username },
    spot: { spotId: 1, ...MOCK_LOCATION },
  }
}

/** 写真詳細（GET /api/v1/photos/{photoId}）と、その画像を用意する */
export async function mockPhotoDetail(page: Page, detail: MockPhotoDetail): Promise<void> {
  await page.route('**/e2e-mock-image/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: createPhotoFile().buffer })
  )
  await page.route(`**/api/v1/photos/${detail.photoId}`, (route) =>
    route.fulfill({ json: buildPhotoDetailResponse(detail) })
  )
}

/**
 * ピンやクラスタを押したときに開く写真の一覧（POST /api/v1/spots/photos）と、それぞれの写真詳細を用意する。
 * 戻り値は、一覧の要求で送られたスポットの ID（要求ごとに 1 件。開発時の React は効果を 2 回動かすので、同じ要求が 2 回入る）。
 */
export async function mockSpotPhotos(page: Page, photos: MockPhotoDetail[]): Promise<number[][]> {
  const requestedSpotIds: number[][] = []
  for (const photo of photos) await mockPhotoDetail(page, photo)
  await page.route('**/api/v1/photos/batch', (route) => {
    const { photoIds } = route.request().postDataJSON()
    const requested = photos.filter(({ photoId }) => photoIds.includes(photoId))
    return route.fulfill({ json: requested.map(buildPhotoDetailResponse) })
  })
  await page.route('**/api/v1/spots/photos', (route) => {
    requestedSpotIds.push(route.request().postDataJSON().spotIds)
    return route.fulfill({ json: { ids: photos.map(({ photoId }) => photoId), total: photos.length } })
  })
  return requestedSpotIds
}

/** お気に入りの追加（POST）・解除（DELETE）を成功させ、呼ばれたメソッドを順に記録する */
export async function mockFavoriteApi(page: Page, photoId: number): Promise<string[]> {
  const methods: string[] = []
  await page.route(`**/api/v1/photos/${photoId}/favorite`, (route) => {
    const method = route.request().method()
    methods.push(method)
    return route.fulfill({ status: method === 'POST' ? 201 : 204 })
  })
  return methods
}

/** 通報（POST /api/v1/photos/{photoId}/report）を成功させ、送られた中身を記録する */
export async function mockReportApi(page: Page, photoId: number): Promise<Array<{ reason: number; details?: string }>> {
  const reports: Array<{ reason: number; details?: string }> = []
  await page.route(`**/api/v1/photos/${photoId}/report`, (route) => {
    reports.push(route.request().postDataJSON())
    return route.fulfill({ status: 201 })
  })
  return reports
}

/** プロフィールの自分の投稿一覧（GET /api/v1/users/me/photos）に、写真を 1 枚用意する */
export async function mockMyPhotos(page: Page, photoId: number): Promise<void> {
  await page.route(/\/api\/v1\/users\/me\/photos\?/, (route) =>
    route.fulfill({
      json: {
        content: [
          {
            photo: { photo_id: photoId, image_url: MOCK_IMAGE_URL, thumbnail_url: MOCK_IMAGE_URL },
            spot: { spot_id: 1 },
          },
        ],
        total_elements: 1,
        total_pages: 1,
        pageable: { page_number: 0, page_size: 20 },
        last: true,
      },
    })
  )
}
