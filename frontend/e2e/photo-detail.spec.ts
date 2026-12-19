import { test, expect, Page } from '@playwright/test'
import {
  waitForSplash,
  createAccountAndLogin,
  clearStorage,
  getCurrentUser,
  initCookieConsent,
  openProfileDialog,
} from './helpers/auth'
import { ensureFixtures } from './helpers/test-image'
import { clickFirstPin, jumpToLocation, waitForMapReady, waitForPinsOrClusters } from './helpers/map-pins'
import { expectMessageOnTop, mockPhotoPostingApis, submitPhoto } from './helpers/photo-contribution'
import {
  MOCK_LOCATION,
  mockFavoriteApi,
  mockMyPendingSpots,
  mockMyPhotos,
  mockPhotoDetail,
  mockReportApi,
  mockSpotPhotos,
  mockSpots,
  type MockPhotoDetail,
} from './helpers/photo-data'

/**
 * 写真詳細・お気に入り機能 E2Eテスト
 *
 * テスト対象:
 * 1. 写真詳細ダイアログの表示
 * 2. 写真カルーセル（前後ナビゲーション）
 * 3. お気に入り追加・解除
 * 4. お気に入り件数の更新
 * 5. 投稿者情報の表示
 * 6. カメラ情報の表示
 *
 * 前提条件:
 * - バックエンドと DB が動いていること（アカウント作成とログインに使う）
 * - 写真のデータは helpers/photo-data.ts の偽の応答を使うので、DB に写真がなくてもよい
 *
 * Spec#55: Symbol Layer移行に伴い、ピン検出を queryRenderedFeatures ベースに変更
 */

/** 応答を用意した写真の ID（DB にある写真と重ならない大きな値） */
const MOCK_PHOTO_ID = 900001
/** 天気「晴れ」のコード（Spec#87） */
const WEATHER_SUNNY = 401
/** 通報理由「スパム」のコード（Spec#87） */
const REPORT_REASON_SPAM = 805

const photoDialog = (page: Page) => page.getByTestId('photo-detail-dialog')

/**
 * 写真のあるピンを 1 つ用意し、そのピンをクリックして写真詳細を開く
 * Spec#55: queryRenderedFeatures + map.project でピンクリック
 */
async function openPhotoDetailFromPin(
  page: Page,
  photos: MockPhotoDetail[] = [{ photoId: MOCK_PHOTO_ID }]
): Promise<void> {
  await mockSpots(page, [{ spotId: 1, ...MOCK_LOCATION, photoCount: photos.length }])
  await mockSpotPhotos(page, photos)
  await jumpToLocation(page, MOCK_LOCATION.longitude, MOCK_LOCATION.latitude, 14)
  await waitForPinsOrClusters(page)
  expect(await clickFirstPin(page)).toBe(true)
  await expect(photoDialog(page)).toBeVisible({ timeout: 5000 })
}

/** 写真詳細の通報ボタンを押し、通報ダイアログを開く */
async function openReportDialog(page: Page): Promise<void> {
  await photoDialog(page).getByTestId('report-button').click()
  await expect(page.getByRole('heading', { name: 'この投稿を通報' })).toBeVisible({ timeout: 5000 })
}

/**
 * 写真のリンク（/photo-viewer/{photoId}、Spec#58）から写真詳細を開く
 */
async function openPhotoByLink(page: Page, photoId: number): Promise<void> {
  await page.goto(`/photo-viewer/${photoId}`)
  await waitForSplash(page)
  await expect(photoDialog(page)).toBeVisible({ timeout: 10000 })
}

/**
 * 自分の写真を 1 枚用意し、プロフィールの投稿一覧から写真詳細を開く
 */
async function openOwnPhotoFromProfile(page: Page): Promise<void> {
  const { userId } = await getCurrentUser(page)
  await mockMyPhotos(page, MOCK_PHOTO_ID)
  await mockPhotoDetail(page, { photoId: MOCK_PHOTO_ID, userId })

  await openProfileDialog(page)
  await page.getByTestId(`post-photo-item-${MOCK_PHOTO_ID}`).click()
  await expect(photoDialog(page)).toBeVisible({ timeout: 10000 })
}

test.describe('写真詳細・お気に入り機能', () => {
  test.beforeAll(() => {
    ensureFixtures()
  })

  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
    await clearStorage(page)
    await waitForMapReady(page)
  })

  // ============================================================
  // 写真詳細ダイアログ表示テスト
  // ============================================================

  test.describe('写真詳細ダイアログ表示', () => {
    test('ピンクリックで写真詳細ダイアログが開き、写真が表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      const photo = photoDialog(page).getByRole('img', { name: '画像', exact: true })
      await expect(photo).toBeVisible({ timeout: 10000 })
      // 画像の読み込みに成功している（失敗すると幅が 0 になる）
      await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    })

    test('写真詳細ダイアログを閉じることができる', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      await photoDialog(page).getByRole('button', { name: '閉じる' }).click()

      await expect(photoDialog(page)).not.toBeVisible({ timeout: 5000 })
    })
  })

  // ============================================================
  // 投稿者情報表示テスト
  // ============================================================

  test.describe('投稿者情報表示', () => {
    test('投稿者の表示名が表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page, [{ photoId: MOCK_PHOTO_ID, username: '撮影した人' }])

      await expect(photoDialog(page).getByText('撮影した人', { exact: true })).toBeVisible({ timeout: 10000 })
    })
  })

  // ============================================================
  // 写真カルーセルテスト
  // ============================================================

  test.describe('写真カルーセル', () => {
    const PHOTOS: MockPhotoDetail[] = [
      { photoId: MOCK_PHOTO_ID, placeName: '1枚目の場所' },
      { photoId: MOCK_PHOTO_ID + 1, placeName: '2枚目の場所' },
    ]

    test('複数写真がある場合、前後ボタンで写真を切り替えられる', async ({ page }) => {
      await openPhotoDetailFromPin(page, PHOTOS)
      const dialog = photoDialog(page)
      await expect(dialog.getByText('1枚目の場所')).toBeVisible({ timeout: 10000 })

      await dialog.getByRole('button', { name: '次の写真' }).click()
      await expect(dialog.getByText('2枚目の場所')).toBeVisible()
      await expect(dialog.getByText('1枚目の場所')).not.toBeVisible()

      await dialog.getByRole('button', { name: '前の写真' }).click()
      await expect(dialog.getByText('1枚目の場所')).toBeVisible()
    })

    test('Spec#112 - 複数写真がある場合、何枚目かと全体の枚数が表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page, PHOTOS)
      const dialog = photoDialog(page)
      await expect(dialog.getByText('1 / 2', { exact: true })).toBeVisible({ timeout: 10000 })

      await dialog.getByRole('button', { name: '次の写真' }).click()
      await expect(dialog.getByText('2 / 2', { exact: true })).toBeVisible()
    })
  })

  // ============================================================
  // お気に入り機能テスト
  // ============================================================

  test.describe('お気に入り機能', () => {
    test('未ログイン状態ではお気に入りボタンが無効化されている', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      await expect(photoDialog(page).getByTestId('favorite-button')).toBeDisabled()
    })

    test('ログイン状態でお気に入りを追加・解除できる', async ({ page }) => {
      const favoriteMethods = await mockFavoriteApi(page, MOCK_PHOTO_ID)
      await createAccountAndLogin(page, 'favorite-toggle')
      await openPhotoDetailFromPin(page)

      await photoDialog(page).getByRole('button', { name: 'お気に入りに追加' }).click()
      const removeButton = photoDialog(page).getByRole('button', { name: 'お気に入りから削除' })
      await expect(removeButton).toBeVisible()
      await expect.poll(() => favoriteMethods).toEqual(['POST'])

      await removeButton.click()
      await expect(photoDialog(page).getByRole('button', { name: 'お気に入りに追加' })).toBeVisible()
      await expect.poll(() => favoriteMethods).toEqual(['POST', 'DELETE'])
    })

    test('お気に入り件数が更新される', async ({ page }) => {
      await mockFavoriteApi(page, MOCK_PHOTO_ID)
      await createAccountAndLogin(page, 'favorite-count')
      await openPhotoDetailFromPin(page, [{ photoId: MOCK_PHOTO_ID, favoriteCount: 5 }])
      const favoriteCount = photoDialog(page).getByTestId('favorite-count')
      await expect(favoriteCount).toHaveText('(5)')

      await photoDialog(page).getByTestId('favorite-button').click()

      await expect(favoriteCount).toHaveText('(6)')
    })
  })

  // ============================================================
  // カメラ情報表示テスト
  // ============================================================

  test.describe('カメラ情報表示', () => {
    test('Spec#44 - EXIF情報がある場合、「撮影情報」ブロックに各項目が表示される', async ({ page }) => {
      await mockPhotoDetail(page, {
        photoId: MOCK_PHOTO_ID,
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
      await openPhotoByLink(page, MOCK_PHOTO_ID)

      const dialog = photoDialog(page)
      await expect(dialog.getByRole('heading', { name: '撮影情報' })).toBeVisible({ timeout: 10000 })
      for (const value of [
        'Canon EOS R5', 'RF 24-70mm f/2.8L', '35mm', 'f/2.8', '1/1000', 'ISO 400', '8192 x 5464',
      ]) {
        await expect(dialog.getByText(value, { exact: true })).toBeVisible()
      }
    })

    test('Spec#44 - 一部の項目だけがある場合、ある項目だけが表示される', async ({ page }) => {
      await mockPhotoDetail(page, { photoId: MOCK_PHOTO_ID, cameraInfo: { body: 'Canon EOS R5' } })
      await openPhotoByLink(page, MOCK_PHOTO_ID)

      const dialog = photoDialog(page)
      await expect(dialog.getByText('カメラ', { exact: true })).toBeVisible({ timeout: 10000 })
      await expect(dialog.getByText('Canon EOS R5', { exact: true })).toBeVisible()
      for (const label of ['レンズ', '焦点距離', '絞り', 'シャッタースピード', 'ISO', '解像度']) {
        await expect(dialog.getByText(label, { exact: true })).toHaveCount(0)
      }
    })
  })

  // ============================================================
  // 通報ボタンテスト
  // ============================================================

  test.describe('通報ボタン', () => {
    test('未ログイン状態では通報ボタンが表示されない', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      // ほかのボタンが出そろってから確かめる
      await expect(photoDialog(page).getByTestId('share-button')).toBeVisible({ timeout: 5000 })
      await expect(photoDialog(page).getByTestId('report-button')).toHaveCount(0)
    })

    test('ログイン状態では通報ボタンが表示され、クリックすると通報ダイアログが開く', async ({ page }) => {
      await createAccountAndLogin(page, 'report-dialog')
      await openPhotoDetailFromPin(page)

      await expect(photoDialog(page).getByRole('button', { name: 'この投稿を通報' })).toBeEnabled()
      await openReportDialog(page)
    })
  })

  // ============================================================
  // 撮影コンテクスト情報表示テスト
  // ============================================================

  test.describe('撮影コンテクスト情報表示', () => {
    test('Spec#44 - 撮影日時が表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      await expect(photoDialog(page).getByText('2025年11月11日 14:30')).toBeVisible({ timeout: 10000 })
    })

    test('施設名がある場合に表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page, [{ photoId: MOCK_PHOTO_ID, placeName: '東京スカイツリー' }])

      await expect(photoDialog(page).getByText('東京スカイツリー', { exact: true })).toBeVisible({ timeout: 10000 })
    })

    test('天気情報がある場合に「天気:」ラベルで表示される', async ({ page }) => {
      await mockPhotoDetail(page, { photoId: MOCK_PHOTO_ID, weather: WEATHER_SUNNY })
      await openPhotoByLink(page, MOCK_PHOTO_ID)

      await expect(photoDialog(page).getByText('天気: 晴れ')).toBeVisible({ timeout: 10000 })
    })
  })

  // ============================================================
  // ライトボックステスト
  // ============================================================

  test.describe('ライトボックス', () => {
    test('写真をクリックするとライトボックスが開き、ズーム倍率が表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      await photoDialog(page).getByRole('img', { name: '画像', exact: true }).click()

      await expect(page.getByRole('img', { name: 'フルサイズ写真' })).toBeVisible({ timeout: 10000 })
      await expect(page.getByText('拡大: 100%')).toBeVisible()
    })
  })

  // ============================================================
  // ミニマップ表示テスト
  // ============================================================

  test.describe('ミニマップ表示', () => {
    test('Spec#45 - 写真詳細ダイアログに、ピンつきのミニマップが表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      const minimap = photoDialog(page).getByTestId('detail-minimap')
      await expect(minimap.locator('canvas.mapboxgl-canvas')).toBeVisible({ timeout: 10000 })
      await expect(minimap.getByTestId('minimap-pin')).toBeVisible()
    })
  })

  // ============================================================
  // 通報送信テスト
  // ============================================================

  test.describe('通報送信', () => {
    test('Spec#54 - 通報理由を選ぶと送信でき、受け付けのお知らせが出る', async ({ page }) => {
      const reports = await mockReportApi(page, MOCK_PHOTO_ID)
      await createAccountAndLogin(page, 'report-send')
      await openPhotoDetailFromPin(page)
      await openReportDialog(page)

      // 理由を選ぶまでは送信できない
      const submitButton = page.getByRole('button', { name: '通報する' })
      await expect(submitButton).toBeDisabled()
      await page.getByLabel('スパム').click()
      await submitButton.click()

      await expectMessageOnTop(page, '通報を受け付けました')
      await expect(page.getByRole('heading', { name: 'この投稿を通報' })).not.toBeVisible({ timeout: 10000 })
      expect(reports).toEqual([{ reason: REPORT_REASON_SPAM }])
    })

    test('通報理由「その他」選択時は詳細が必須になる', async ({ page }) => {
      await createAccountAndLogin(page, 'report-other')
      await openPhotoDetailFromPin(page)
      await openReportDialog(page)

      // 「その他」を選択
      await page.getByLabel('その他', { exact: true }).click()

      // 詳細未入力では送信ボタンが無効
      const submitButton = page.getByRole('button', { name: '通報する' })
      await expect(submitButton).toBeDisabled()

      // 詳細を入力すると有効化
      await page.getByPlaceholder('通報理由の詳細を入力してください（300文字以内）').fill('テスト通報理由')
      await expect(submitButton).toBeEnabled()
    })
  })

  // ============================================================
  // 投稿後の表示確認テスト
  // ============================================================

  test.describe('投稿後の表示確認', () => {
    test('投稿した後に地図を開き直しても、ピンが地図上に表示される', async ({ page }) => {
      const createPhotoRequests = await mockPhotoPostingApis(page)
      await mockSpots(page, [])
      // 投稿した写真は、審査が終わるまで「審査中の自分の写真」として返る（Spec#127 9.3）
      await mockMyPendingSpots(page, () =>
        createPhotoRequests.map(({ latitude, longitude }) => ({ spotId: 1, latitude, longitude, photoCount: 1 }))
      )
      await createAccountAndLogin(page, 'post-display')
      await submitPhoto(page)

      // 地図を開き直し、投稿した位置へ移動する
      await page.reload()
      await waitForSplash(page)
      await waitForMapReady(page)
      const { latitude, longitude } = createPhotoRequests[0]
      await jumpToLocation(page, longitude, latitude, 14)

      const { pinCount } = await waitForPinsOrClusters(page)
      expect(pinCount).toBe(1)
    })
  })

  // ============================================================
  // 共有機能テスト
  // ============================================================

  test.describe('共有機能', () => {
    test('Spec#58 - ログインしていなくても、写真詳細ダイアログに共有ボタンが表示される', async ({ page }) => {
      await openPhotoDetailFromPin(page)

      await expect(photoDialog(page).getByRole('button', { name: 'この写真を共有' })).toBeVisible({ timeout: 5000 })
    })
  })

  // ============================================================
  // 写真編集・削除テスト
  // ============================================================

  // どちらのボタンも、プロフィールの投稿一覧から開いたときだけ表示される（削除: Spec#57、編集: Spec#61）
  test.describe('写真編集・削除', () => {
    test('自分の写真をプロフィールから開くと、編集ボタンが表示される', async ({ page }) => {
      await createAccountAndLogin(page, 'edit-own')
      await openOwnPhotoFromProfile(page)

      await expect(page.getByRole('button', { name: '写真情報を編集' })).toBeVisible({ timeout: 10000 })
    })

    test('自分の写真をプロフィールから開くと、削除ボタンが表示される', async ({ page }) => {
      await createAccountAndLogin(page, 'delete-own')
      await openOwnPhotoFromProfile(page)

      await expect(page.getByRole('button', { name: 'この写真を削除' })).toBeVisible({ timeout: 10000 })
    })
  })
})
