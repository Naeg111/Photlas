import { test, expect, Page } from '@playwright/test'
import { waitForSplash, clearStorage, initCookieConsent } from './helpers/auth'
import { waitForMapReady } from './helpers/map-pins'

/**
 * 地図表示・フィルター・現在地機能 E2Eテスト
 *
 * テスト対象:
 * 1. 地図と操作ボタンの表示
 * 2. フィルター機能（Spec#16・#46・#63）: 選んだ条件で、地図のピンを取りに行く
 * 3. 現在地機能（Spec#106・#115）
 * 4. 地図のズーム操作（マウスホイール・ピンチ）
 *
 * ピンの表示・色分け・クラスタ・ドラッグ・ピンのクリックは pin-display.spec.ts で確かめる。
 */

/** 地図の今の中心とズーム */
async function getMapView(page: Page): Promise<{ lng: number; lat: number; zoom: number }> {
  return page.evaluate(() => {
    const map = (window as unknown as Record<string, any>).__photlas_map
    const { lng, lat } = map.getCenter()
    return { lng, lat, zoom: map.getZoom() }
  })
}

/**
 * フィルターパネルを開く
 */
async function openFilterPanel(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'フィルター' }).click()
  await expect(page.getByRole('heading', { name: '写真フィルター' })).toBeVisible({ timeout: 5000 })
}

/** フィルターパネルの選択肢を押す（ラベルの文字だけのボタン） */
async function selectOption(page: Page, label: string): Promise<void> {
  await page.getByRole('button', { name: label, exact: true }).click()
}

/** 「上級者向け」を開く（Spec#63） */
async function openAdvancedFilter(page: Page): Promise<void> {
  await page.getByRole('button', { name: '上級者向け', exact: true }).click()
  await expect(page.getByText('機材種別', { exact: true })).toBeVisible()
}

/** 地図のピンを取りに行く要求（GET /api/v1/spots）を待ち、その条件を返す */
async function waitForSpotsRequest(page: Page, action: () => Promise<void>): Promise<URLSearchParams> {
  const request = page.waitForRequest(/\/api\/v1\/spots\?/)
  await action()
  return new URL((await request).url()).searchParams
}

/** 「適用」を押し、そのときにピンを取りに行く要求の条件を返す */
async function applyFilter(page: Page): Promise<URLSearchParams> {
  return waitForSpotsRequest(page, () => page.getByRole('button', { name: '適用' }).click())
}

/** 条件の値（同じ名前で複数あるものは並べ替えて返す） */
function valuesOf(params: URLSearchParams, name: string): string[] {
  return params.getAll(name).flatMap((value) => value.split(',')).sort()
}

/** フィルターの条件として使う、要求の項目名（Spec#16・#46・#63） */
const FILTER_PARAM_NAMES = [
  'subject_categories', 'months', 'times_of_day', 'weathers', 'max_age_days',
  'aspect_ratios', 'device_types', 'focal_length_ranges', 'max_iso',
]

/** フィルターの条件が 1 つも付いていないこと */
function expectNoFilterParams(params: URLSearchParams): void {
  for (const name of FILTER_PARAM_NAMES) {
    expect(params.getAll(name), name).toEqual([])
  }
}

/** 選択肢のコード（Spec#87・#159） */
const CODE = {
  categoryNature: '201',
  categoryCityscape: '202',
  morning: '301',
  evening: '303',
  sunny: '401',
  slr: '501',
} as const

test.describe('地図表示・フィルター・現在地機能', () => {
  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
    await clearStorage(page)
    await waitForMapReady(page)
  })

  // ============================================================
  // 地図の基本表示テスト
  // ============================================================

  test.describe('地図の基本表示', () => {
    test('地図が正常に表示される', async ({ page }) => {
      // Mapboxのコンテナが表示される
      await expect(page.locator('.mapboxgl-map').first()).toBeVisible()
    })

    test('フィルターボタンが表示される', async ({ page }) => {
      await expect(page.getByRole('button', { name: 'フィルター' })).toBeVisible()
    })

    test('メニューボタンが表示される', async ({ page }) => {
      await expect(page.getByRole('button', { name: 'メニュー' })).toBeVisible()
    })

    test('投稿ボタン（FAB）が表示される', async ({ page }) => {
      await expect(page.getByRole('button', { name: '投稿' })).toBeVisible()
    })

    test('現在地ボタンが表示される', async ({ page }) => {
      await expect(page.getByRole('button', { name: '現在位置' })).toBeVisible()
    })
  })

  // ============================================================
  // フィルター機能テスト（Spec#16）
  // ============================================================

  test.describe('フィルター機能', () => {
    test('フィルターパネルが開き、「適用」を押すと閉じる', async ({ page }) => {
      await openFilterPanel(page)
      await expect(page.getByRole('button', { name: '自然風景', exact: true })).toBeVisible()

      await selectOption(page, '自然風景')
      await applyFilter(page)

      await expect(page.getByRole('heading', { name: '写真フィルター' })).not.toBeVisible()
    })

    test('カテゴリフィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '自然風景')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'subject_categories')).toEqual([CODE.categoryNature])
    })

    test('複数のカテゴリで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '自然風景')
      await selectOption(page, '街並み')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'subject_categories')).toEqual([CODE.categoryNature, CODE.categoryCityscape])
    })

    test('時間帯フィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '朝')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'times_of_day')).toEqual([CODE.morning])
    })

    test('天気フィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '晴れ')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'weathers')).toEqual([CODE.sunny])
    })

    test('月フィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '1月')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'months')).toEqual(['1'])
    })

    test('「クリア」を押すと、すべての条件が外れる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '自然風景')
      await selectOption(page, '朝')
      await applyFilter(page)

      // もう一度開いて「クリア」を押すと、条件なしでピンを取りに行く（全件表示に戻る）
      await openFilterPanel(page)
      const params = await waitForSpotsRequest(page, () => page.getByRole('button', { name: 'クリア' }).click())
      expectNoFilterParams(params)
    })

    test('複合フィルター（カテゴリ + 時間帯 + 天気）で絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '自然風景')
      await selectOption(page, '夕方')
      await selectOption(page, '晴れ')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'subject_categories')).toEqual([CODE.categoryNature])
      expect(valuesOf(params, 'times_of_day')).toEqual([CODE.evening])
      expect(valuesOf(params, 'weathers')).toEqual([CODE.sunny])
    })
  })

  // ============================================================
  // 詳細フィルター機能テスト（Spec#46・#63）
  // ============================================================

  test.describe('詳細フィルター機能', () => {
    test('Spec#63 - 「上級者向け」を開くと、機材種別・焦点距離・ISO感度だけが出る', async ({ page }) => {
      await openFilterPanel(page)
      await expect(page.getByText('機材種別', { exact: true })).not.toBeVisible()

      await openAdvancedFilter(page)

      await expect(page.getByText('焦点距離（フルサイズ換算）', { exact: true })).toBeVisible()
      await expect(page.getByText('ISO感度', { exact: true })).toBeVisible()
      // 撮影時期と撮影の向きは、上級者向けではなく通常のフィルターにある
      await page.getByRole('button', { name: '上級者向け', exact: true }).click()
      await expect(page.getByText('機材種別', { exact: true })).not.toBeVisible()
      await expect(page.getByText('撮影時期', { exact: true })).toBeVisible()
      await expect(page.getByText('撮影の向き', { exact: true })).toBeVisible()
    })

    test('機材種別フィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await openAdvancedFilter(page)
      await selectOption(page, '一眼レフ')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'device_types')).toEqual([CODE.slr])
    })

    test('Spec#63 - 撮影日からの経過期間フィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '1年以内')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'max_age_days')).toEqual(['365'])
    })

    test('Spec#63 - 撮影の向きフィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '横')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'aspect_ratios')).toEqual(['HORIZONTAL'])
    })

    test('焦点距離フィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await openAdvancedFilter(page)
      await selectOption(page, '広角（24mm未満）')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'focal_length_ranges')).toEqual(['WIDE'])
    })

    test('ISO感度フィルターで絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await openAdvancedFilter(page)
      await selectOption(page, 'ISO 400以下')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'max_iso')).toEqual(['400'])
    })

    test('基本フィルターと詳細フィルターを組み合わせて絞り込みができる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '自然風景')
      await selectOption(page, '晴れ')
      await selectOption(page, '横')
      await openAdvancedFilter(page)
      await selectOption(page, '一眼レフ')

      const params = await applyFilter(page)
      expect(valuesOf(params, 'subject_categories')).toEqual([CODE.categoryNature])
      expect(valuesOf(params, 'weathers')).toEqual([CODE.sunny])
      expect(valuesOf(params, 'aspect_ratios')).toEqual(['HORIZONTAL'])
      expect(valuesOf(params, 'device_types')).toEqual([CODE.slr])
    })

    test('クリアボタンで詳細フィルターもリセットされる', async ({ page }) => {
      await openFilterPanel(page)
      await selectOption(page, '自然風景')
      await openAdvancedFilter(page)
      await selectOption(page, '一眼レフ')
      await applyFilter(page)

      await openFilterPanel(page)
      const params = await waitForSpotsRequest(page, () => page.getByRole('button', { name: 'クリア' }).click())
      expectNoFilterParams(params)
    })
  })

  // ============================================================
  // 現在地機能テスト
  // ============================================================

  test.describe('現在地機能', () => {
    /** 現在地として使う場所（大阪駅。起動時に移る東京から離れた場所） */
    const CURRENT_LOCATION = { latitude: 34.7025, longitude: 135.4959 }

    test('現在地ボタンを押すと、地図が現在地へ移り、現在位置マーカーが表示される', async ({ page, context }) => {
      await context.grantPermissions(['geolocation'])
      await context.setGeolocation(CURRENT_LOCATION)

      await page.getByRole('button', { name: '現在位置' }).click()

      await expect
        .poll(async () => {
          const { lng, lat } = await getMapView(page)
          return Math.max(Math.abs(lng - CURRENT_LOCATION.longitude), Math.abs(lat - CURRENT_LOCATION.latitude))
        }, { message: '地図の中心と現在地の差（度）', timeout: 15000 })
        .toBeLessThan(0.01)
      await expect(page.locator('.location-pulse')).toBeVisible()
    })

    test('位置情報が拒否された場合は、地図は動かず、現在位置マーカーも表示されない', async ({ page, context }) => {
      await context.clearPermissions()
      const before = await getMapView(page)

      await page.getByRole('button', { name: '現在位置' }).click()
      await page.waitForTimeout(2000)

      // Spec#106: 現在地を取れないときは何もしない。Spec#115: 許可がなければ現在位置マーカーは出ない
      const after = await getMapView(page)
      expect(after.lng).toBeCloseTo(before.lng, 4)
      expect(after.lat).toBeCloseTo(before.lat, 4)
      await expect(page.locator('.location-pulse')).toHaveCount(0)
      await expect(page.locator('.mapboxgl-map').first()).toBeVisible()
    })
  })

  // ============================================================
  // 地図のズーム操作テスト
  // ============================================================

  test.describe('地図のズーム操作', () => {
    test('マウスホイールでズームイン・アウトできる', async ({ page }) => {
      const mapContainer = page.locator('.mapboxgl-map').first()
      await mapContainer.hover()
      const { zoom: initialZoom } = await getMapView(page)

      // ホイール 1 回で動くのは 0.2〜0.4 段ほど（画面の大きさで変わる）
      await page.mouse.wheel(0, -300) // ズームイン
      await expect.poll(async () => (await getMapView(page)).zoom, { timeout: 5000 }).toBeGreaterThan(initialZoom + 0.1)
      await page.waitForTimeout(1000) // ズームの動きが止まるのを待つ
      const { zoom: zoomedIn } = await getMapView(page)

      await page.mouse.wheel(0, 300) // ズームアウト
      await expect.poll(async () => (await getMapView(page)).zoom, { timeout: 5000 }).toBeLessThan(zoomedIn - 0.1)
    })

    test('ピンチでズームイン・アウトできる', async ({ page }) => {
      const { zoom: initialZoom } = await getMapView(page)

      await pinch(page, 3) // 指を広げる（ズームイン）
      await expect.poll(async () => (await getMapView(page)).zoom, { timeout: 5000 }).toBeGreaterThan(initialZoom + 0.5)
      await page.waitForTimeout(1000) // 指を離したあとの動き（慣性）が止まるのを待つ
      const { zoom: zoomedIn } = await getMapView(page)

      await pinch(page, 1 / 3) // 指を狭める（ズームアウト）
      await expect.poll(async () => (await getMapView(page)).zoom, { timeout: 5000 }).toBeLessThan(zoomedIn - 0.5)
    })
  })
})

/**
 * 地図の中央で、2 本の指を広げる（scale > 1）・狭める（scale < 1）操作をする。
 * Playwright にはピンチの操作がないため、Chromium の開発者向けの機能（CDP）でタッチを送る。
 */
async function pinch(page: Page, scale: number): Promise<void> {
  const box = await page.locator('.mapboxgl-canvas').first().boundingBox()
  if (!box) throw new Error('地図の位置を取得できません')
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  const startDistance = scale > 1 ? 40 : 120
  const endDistance = startDistance * scale
  const fingersAt = (distance: number) => [
    { x: centerX - distance, y: centerY, id: 0 },
    { x: centerX + distance, y: centerY, id: 1 },
  ]

  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingersAt(startDistance) })
  const steps = 10
  for (let step = 1; step <= steps; step++) {
    const distance = startDistance + ((endDistance - startDistance) * step) / steps
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingersAt(distance) })
    await page.waitForTimeout(20)
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await client.detach()
}
