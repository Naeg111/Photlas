import { test, expect, Page } from '@playwright/test'
import {
  waitForSplash,
  createAccountAndLogin,
  clearStorage,
  initCookieConsent,
} from './helpers/auth'
import {
  findPinsAndClusters,
  clickFirstPin,
  clickFirstCluster,
  jumpToLocation,
  waitForMapReady,
  waitForPinsOrClusters,
} from './helpers/map-pins'
import { mockPhotoPostingApis, submitPhoto } from './helpers/photo-contribution'
import { mockMyPendingSpots, mockSpotPhotos, mockSpots, type MockSpot } from './helpers/photo-data'

/**
 * ピン表示・クラスタリング機能 E2Eテスト（Spec#39）
 *
 * テスト対象:
 * 1. 複数投稿による同一スポットへの集約（200m以内）
 * 2. ズームアウト時のピンクラスタリング統合
 * 3. クラスタリング時の投稿件数に基づくピン色変化
 * 4. クラスタクリックによる写真の一覧の表示（Spec#55）
 * 5. フィルター適用後のピン表示
 * 6. 地図移動後のピン再取得
 *
 * 前提条件:
 * - テスト環境（test.photlas.jp）が稼働していること
 * - テスト用画像がフィクスチャに存在すること
 */

/**
 * Google Maps APIを通じてズームレベルを変更（keyboardShortcuts: falseでも動作）
 */
async function setMapZoom(page: Page, zoom: number): Promise<void> {
  await page.evaluate((targetZoom) => {
    const map = (window as unknown as Record<string, any>).__photlas_map
    if (map?.setZoom) {
      map.setZoom(targetZoom)
    }
  }, zoom)
  await page.waitForTimeout(2000)
}

/**
 * 今のズームレベルを取得
 */
async function getMapZoom(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as Record<string, any>).__photlas_map.getZoom())
}

/** 低いズームでは 1 つのクラスタにまとまる、東京駅の近くの 3 か所（投稿は合わせて 9 件） */
const NEARBY_SPOTS: MockSpot[] = [
  { spotId: 1, latitude: 35.6812, longitude: 139.7671, photoCount: 2 },
  { spotId: 2, latitude: 35.69, longitude: 139.77, photoCount: 3 },
  { spotId: 3, latitude: 35.67, longitude: 139.75, photoCount: 4 },
]
/** 応答を用意した写真の ID（DB にある写真と重ならない大きな値） */
const MOCK_PHOTO_ID = 900001
/** カテゴリー「自然風景」「街並み」のコード（Spec#159） */
const CATEGORY_NATURE = 201
const CATEGORY_CITYSCAPE = 202

test.describe('ピン表示・クラスタリング機能（Spec#39）', () => {
  // タイムアウトを長めに設定（投稿を含むテスト用）
  test.setTimeout(120000)

  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
    await clearStorage(page)
    await waitForMapReady(page)
  })

  // ============================================================
  // ピン表示の基本テスト
  // ============================================================

  test.describe('ピン表示の基本', () => {
    for (const zoom of [5, 0]) {
      test(`Spec#103 - 低ズームレベル（${zoom}）でもクラスタピンが表示される`, async ({ page }) => {
        await mockSpots(page, NEARBY_SPOTS)
        // 一度拡大してから縮小し、目的のズームでピンを取得し直させる
        await jumpToLocation(page, 139.7671, 35.6812, 14)
        await setMapZoom(page, zoom)
        expect(await getMapZoom(page)).toBeCloseTo(zoom, 0)

        await expect
          .poll(async () => (await findPinsAndClusters(page)).clusterCount, { timeout: 10000 })
          .toBeGreaterThan(0)
      })
    }
  })

  // ============================================================
  // ピンの色分けテスト
  // ============================================================

  test.describe('ピンの色分け', () => {
    /** ピンの色が変わる境目の件数と色（Spec#103）。地図上で重ならないよう、離れた都市に置く */
    const PIN_COLORS = [
      { photoCount: 9, pinColor: 'Green', hex: '#00d68f', latitude: 43.06, longitude: 141.35 },
      { photoCount: 10, pinColor: 'Yellow', hex: '#ffbe0b', latitude: 35.68, longitude: 139.77 },
      { photoCount: 50, pinColor: 'Orange', hex: '#ff6b35', latitude: 34.7, longitude: 135.5 },
      { photoCount: 100, pinColor: 'Red', hex: '#ff006e', latitude: 33.59, longitude: 130.4 },
      { photoCount: 1000, pinColor: 'Purple', hex: '#8b5cf6', latitude: 26.21, longitude: 127.68 },
    ] as const
    const EXPECTED_ICONS = PIN_COLORS.map(({ hex, photoCount }) => `pin-${hex}-${photoCount}`).sort()

    test('Spec#103 - クラスタピンが、投稿件数の合計に応じた色で表示される', async ({ page }) => {
      // 都市ごとに、すぐ近くの 2 か所に分けて置く（件数の合計で色が決まる）
      await mockSpots(page, PIN_COLORS.flatMap(({ photoCount, latitude, longitude }, i): MockSpot[] => [
        { spotId: i * 2 + 1, latitude, longitude, photoCount: photoCount - 1 },
        { spotId: i * 2 + 2, latitude: latitude + 0.01, longitude, photoCount: 1 },
      ]))
      await jumpToLocation(page, 134.5, 35, 4.1)

      await expect
        .poll(async () => (await findPinsAndClusters(page)).clusters.map((c) => c.iconImage).sort(), { timeout: 10000 })
        .toEqual(EXPECTED_ICONS)
    })

    test('個別ピンが、サーバーの決めた色と投稿件数で表示される', async ({ page }) => {
      await mockSpots(page, PIN_COLORS.map(({ photoCount, pinColor, latitude, longitude }, i) => (
        { spotId: i + 1, latitude, longitude, photoCount, pinColor }
      )))
      await jumpToLocation(page, 134.5, 35, 4.1)

      await expect
        .poll(async () => (await findPinsAndClusters(page)).pins.map((p) => p.iconImage).sort(), { timeout: 10000 })
        .toEqual(EXPECTED_ICONS)
    })
  })

  // ============================================================
  // クラスタリング表示テスト
  // ============================================================

  test.describe('クラスタリング表示', () => {
    test('ズームアウト時にピンがクラスタとして統合される', async ({ page }) => {
      // 約 270m 離れた 2 か所
      await mockSpots(page, [
        { spotId: 1, latitude: 35.6812, longitude: 139.7671, photoCount: 1 },
        { spotId: 2, latitude: 35.6812, longitude: 139.7701, photoCount: 1 },
      ])
      const countPins = async () => {
        const { pinCount, clusterCount } = await findPinsAndClusters(page)
        return { pinCount, clusterCount }
      }

      await jumpToLocation(page, 139.7686, 35.6812, 16)
      await expect.poll(countPins, { timeout: 10000 }).toEqual({ pinCount: 2, clusterCount: 0 })

      await setMapZoom(page, 13)
      await expect.poll(countPins, { timeout: 10000 }).toEqual({ pinCount: 0, clusterCount: 1 })
    })

    test('クラスタピンに、まとまったスポットの投稿件数の合計が表示される', async ({ page }) => {
      await mockSpots(page, NEARBY_SPOTS)
      await jumpToLocation(page, 139.7671, 35.6812, 5)

      await expect
        .poll(async () => (await findPinsAndClusters(page)).clusterCount, { timeout: 10000 })
        .toBe(1)
      const { clusters } = await findPinsAndClusters(page)
      expect(clusters[0].properties.point_count).toBe(3)
      expect(clusters[0].properties.totalPhotoCount).toBe(9)
      expect(clusters[0].iconImage).toBe('pin-#00d68f-9')
    })

    test('Spec#55 - クラスタクリックで、まとまったスポットすべての写真の一覧が開く', async ({ page }) => {
      await mockSpots(page, NEARBY_SPOTS)
      const requestedSpotIds = await mockSpotPhotos(page, [{ photoId: MOCK_PHOTO_ID }])
      await jumpToLocation(page, 139.7671, 35.6812, 5)
      await expect
        .poll(async () => (await findPinsAndClusters(page)).clusterCount, { timeout: 10000 })
        .toBe(1)

      expect(await clickFirstCluster(page)).toBe(true)

      await expect(page.getByTestId('photo-detail-dialog')).toBeVisible({ timeout: 5000 })
      await expect.poll(() => requestedSpotIds.at(-1)?.toSorted()).toEqual([1, 2, 3])
    })
  })

  // ============================================================
  // ピンクリック → 写真詳細テスト
  // ============================================================

  test.describe('ピンクリック', () => {
    test('個別ピンクリックで、そのスポットの写真詳細ダイアログが開く', async ({ page }) => {
      await mockSpots(page, [{ spotId: 7, latitude: 35.6812, longitude: 139.7671, photoCount: 1 }])
      const requestedSpotIds = await mockSpotPhotos(page, [{ photoId: MOCK_PHOTO_ID }])
      await jumpToLocation(page, 139.7671, 35.6812, 14)
      await waitForPinsOrClusters(page)

      expect(await clickFirstPin(page)).toBe(true)

      await expect(page.getByTestId('photo-detail-dialog')).toBeVisible({ timeout: 5000 })
      await expect.poll(() => requestedSpotIds.at(-1)).toEqual([7])
    })
  })

  // ============================================================
  // 投稿後のピン表示テスト
  // ============================================================

  test.describe('投稿後のピン表示', () => {
    test('Spec#127 - 新規投稿後、開き直さなくてもピンが地図上に表示される', async ({ page }) => {
      const createPhotoRequests = await mockPhotoPostingApis(page)
      await mockSpots(page, [])
      // 投稿した写真は、審査が終わるまで「審査中の自分の写真」として返る（Spec#127 9.3）
      await mockMyPendingSpots(page, () =>
        createPhotoRequests.map(({ latitude, longitude }) => ({ spotId: 1, latitude, longitude, photoCount: 1 }))
      )
      await createAccountAndLogin(page, 'pin-post')

      // 位置情報のない写真の既定の位置（東京駅）を映しておく。投稿前はピンがない
      await jumpToLocation(page, 139.7671, 35.6812, 14)
      await page.waitForTimeout(1000)
      const before = await findPinsAndClusters(page)
      expect(before.pinCount + before.clusterCount).toBe(0)

      await submitPhoto(page)

      const { pinCount } = await waitForPinsOrClusters(page)
      expect(pinCount).toBe(1)
    })
  })

  // ============================================================
  // フィルター連動テスト
  // ============================================================

  test.describe('フィルター連動', () => {
    test('Spec#16 - フィルターは「適用」を押すと、条件に合うピンだけになる', async ({ page }) => {
      await mockSpots(page, [
        { spotId: 1, latitude: 35.6812, longitude: 139.7671, photoCount: 1, categoryCode: CATEGORY_NATURE },
        { spotId: 2, latitude: 35.6812, longitude: 139.7701, photoCount: 1, categoryCode: CATEGORY_CITYSCAPE },
      ])
      const visibleSpotIds = async () =>
        (await findPinsAndClusters(page)).pins.map((pin) => pin.properties.spotId).sort()
      await jumpToLocation(page, 139.7686, 35.6812, 16)
      await expect.poll(visibleSpotIds, { timeout: 10000 }).toEqual([1, 2])

      // カテゴリーを選んだだけでは、ピンは変わらない
      await page.getByRole('button', { name: 'フィルター' }).click()
      await page.getByRole('button', { name: '自然風景' }).click()
      await page.waitForTimeout(1000)
      expect(await visibleSpotIds()).toEqual([1, 2])

      await page.getByRole('button', { name: '適用' }).click()
      await expect.poll(visibleSpotIds, { timeout: 10000 }).toEqual([1])
    })
  })

  // ============================================================
  // 地図移動後のピン再取得テスト
  // ============================================================

  test.describe('地図移動後のピン再取得', () => {
    test('Spec#13 - 地図をドラッグすると、新しい範囲のピンが取得される', async ({ page }) => {
      await jumpToLocation(page, 139.7671, 35.6812, 14)
      await page.waitForTimeout(1000)

      // 画面の左端から 100px 外側にピンを置く。まだ範囲の外なので表示されない
      const spot = await page.evaluate(() => {
        const map = (window as unknown as Record<string, any>).__photlas_map
        const { lng, lat } = map.unproject([-100, map.getContainer().clientHeight / 2])
        return { latitude: lat, longitude: lng }
      })
      await mockSpots(page, [{ spotId: 1, ...spot, photoCount: 1 }])
      expect((await findPinsAndClusters(page)).pinCount).toBe(0)

      // 地図を右へ 200px ドラッグする（離す前に止めて、慣性で動き続けないようにする）
      const box = await page.locator('.mapboxgl-map').first().boundingBox()
      if (!box) throw new Error('地図の位置を取得できません')
      const startX = box.x + box.width / 2 - 100
      const startY = box.y + box.height / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + 200, startY, { steps: 10 })
      await page.waitForTimeout(300)
      await page.mouse.up()

      const { pinCount } = await waitForPinsOrClusters(page)
      expect(pinCount).toBe(1)
    })
  })
})
