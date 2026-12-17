import * as fs from 'fs'
import { test, expect, Page } from '@playwright/test'
import {
  waitForSplash,
  createAccountAndLogin,
  clearStorage,
  initCookieConsent,
  TEST_PASSWORD,
} from './helpers/auth'
import { getTestImagePath, ensureFixtures, saveTestImage } from './helpers/test-image'
import {
  expectMessageOnTop,
  mockPhotoPostingApis,
  openPhotoContributionDialog,
  selectCategory,
} from './helpers/photo-contribution'

/**
 * 写真投稿機能 E2Eテスト
 *
 * テスト対象:
 * 1. 写真選択と保存
 * 2. 投稿成功フロー
 * 3. 必須入力バリデーション
 * 4. ファイルサイズ・形式バリデーション
 * 5. カテゴリ選択（1つだけ選べる）
 * 6. 位置情報設定
 * 7. HEIC形式対応
 *
 * 前提条件:
 * - テスト環境（test.photlas.jp）が稼働していること
 * - ログイン済みの状態でテスト実行
 */

// テスト用定数（Spec#159: 「星空」を「星」に改名し、「レジャー・施設」を「その他」の前に追加した）
const PHOTO_CATEGORIES = [
  '自然風景', '街並み', '建造物', '夜景', 'グルメ', '植物',
  '動物', '野鳥', '自動車', 'バイク', '鉄道', '飛行機', '星', 'レジャー・施設', 'その他',
]

/** 選べる写真の大きさの上限（Spec#119 9.2） */
const MAX_PHOTO_BYTES = 100 * 1024 * 1024

// テスト用の固定アカウント（E2Eテスト用に事前作成）
const TEST_ACCOUNT = {
  email: 'e2e-photo-test@example.com',
  password: TEST_PASSWORD,
}

/**
 * 投稿ダイアログが開けない場合（未ログイン）、ログイン要求ダイアログが表示されることを確認
 */
async function expectLoginRequiredDialog(page: Page): Promise<void> {
  await expect(page.getByText('ログインが必要です')).toBeVisible({ timeout: 5000 })
}

/** 投稿の地図の上に出る案内（ja.json の photo.locationInstruction） */
const LOCATION_INSTRUCTION = 'マップをドラッグして撮影場所にピンを合わせてください'
/** 位置情報のない写真を選んだときのピンの既定の位置（東京駅。PhotoContributionDialog と同じ） */
const DEFAULT_PIN_POSITION = { lat: 35.6812, lng: 139.7671 }
/** 地図をドラッグする距離（px） */
const MAP_DRAG_PX = 150
/** ドラッグで位置がずれたとみなす最小の量（度）。ズーム 15 で 150px は経度 0.003 度ほど（慣性でさらに動くこともある） */
const MIN_DRAG_SHIFT_DEG = 0.001
/** 地図の移動（アニメーション）が終わるまで待つ時間 */
const MAP_SETTLE_MS = 2000

/**
 * テスト用画像ファイルを準備
 */
function ensureTestImages(): void {
  ensureFixtures()
}

test.describe('写真投稿機能', () => {
  test.beforeAll(() => {
    // テスト画像を事前に生成
    ensureTestImages()
  })

  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
    await clearStorage(page)
  })

  // ============================================================
  // 投稿ダイアログの基本表示テスト
  // ============================================================

  test.describe('投稿ダイアログの基本表示', () => {
    test('未ログイン状態で投稿ボタンを押すとログイン要求ダイアログが表示される', async ({ page }) => {
      // 投稿ボタンをクリック
      await page.getByRole('button', { name: '投稿' }).click()

      // ログイン要求ダイアログが表示される
      await expectLoginRequiredDialog(page)
    })

    test('ログイン状態で投稿ボタンを押すと投稿ダイアログが表示される', async ({ page }) => {
      // ログイン
      await createAccountAndLogin(page, 'photo-dialog')

      // 投稿ダイアログを開く
      await openPhotoContributionDialog(page)

      // ダイアログの主要要素が表示されている
      await expect(page.getByRole('heading', { name: '写真を投稿' })).toBeVisible()
      await expect(page.getByText('写真を選択')).toBeVisible()
      await expect(page.getByRole('button', { name: '投稿する' })).toBeVisible()
    })

    test('Spec#159 - 投稿ダイアログに15種類のカテゴリーが表示される', async ({ page }) => {
      await createAccountAndLogin(page, 'photo-categories')
      await openPhotoContributionDialog(page)

      // 全カテゴリーがチェックボックスとして表示され、ほかにはないことを確認
      for (const category of PHOTO_CATEGORIES) {
        await expect(page.getByRole('checkbox', { name: category, exact: true })).toBeVisible()
      }
      await expect(page.getByRole('checkbox')).toHaveCount(15)
    })
  })

  // ============================================================
  // 写真選択・プレビューテスト
  // ============================================================

  test.describe('写真選択とプレビュー', () => {
    test('写真を選択するとプレビューが表示される', async ({ page }) => {
      await createAccountAndLogin(page, 'photo-preview')
      await openPhotoContributionDialog(page)

      // ファイル選択
      const testImagePath = getTestImagePath('small')
      const fileInput = page.locator('input[type="file"]')
      await fileInput.setInputFiles(testImagePath)

      // プレビュー画像が表示される
      await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible({ timeout: 5000 })
    })

    test('選択した写真を削除できる', async ({ page }) => {
      await createAccountAndLogin(page, 'photo-delete')
      await openPhotoContributionDialog(page)

      // ファイル選択
      const testImagePath = getTestImagePath('small')
      const fileInput = page.locator('input[type="file"]')
      await fileInput.setInputFiles(testImagePath)

      // プレビューが表示される
      await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible()

      // 削除ボタンをクリック
      await page.getByRole('button', { name: '削除', exact: true }).click()

      // プレビューが消える
      await expect(page.locator('[data-testid="photo-crop-area"]')).not.toBeVisible()
    })
  })

  // ============================================================
  // バリデーションテスト
  // ============================================================

  test.describe('バリデーション', () => {
    test.describe('必須入力バリデーション', () => {
      test('写真が未選択の場合は投稿できない', async ({ page }) => {
        await createAccountAndLogin(page, 'validation-photo')
        await openPhotoContributionDialog(page)

        // 写真のほかの必須項目（カテゴリーと機材種別）を選ぶ
        await selectCategory(page, '自然風景')
        await page.getByText('一眼レフ', { exact: true }).click()

        // 投稿ボタンがdisabledであることを確認
        const submitButton = page.getByRole('button', { name: '投稿する' })
        await expect(submitButton).toBeDisabled()
      })

      test('写真・カテゴリー・機材種別を選ぶと投稿ボタンが有効になる', async ({ page }) => {
        await mockPhotoPostingApis(page)
        await createAccountAndLogin(page, 'validation-required')
        await openPhotoContributionDialog(page)

        const testImagePath = getTestImagePath('small')
        await page.locator('input[type="file"]').setInputFiles(testImagePath)
        await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible()
        await selectCategory(page, '自然風景')
        await page.getByText('一眼レフ', { exact: true }).click()

        // 位置は写真を選ぶと自動で入るため、投稿ボタンが有効になる
        const submitButton = page.getByRole('button', { name: '投稿する' })
        await expect(submitButton).toBeEnabled({ timeout: 3000 })
      })

      test('カテゴリが未選択の場合は投稿できない', async ({ page }) => {
        await mockPhotoPostingApis(page)
        await createAccountAndLogin(page, 'validation-category')
        await openPhotoContributionDialog(page)

        // カテゴリーのほかの必須項目（写真と機材種別）を選ぶ
        const testImagePath = getTestImagePath('small')
        await page.locator('input[type="file"]').setInputFiles(testImagePath)
        await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible()
        await page.getByText('一眼レフ', { exact: true }).click()

        // 投稿ボタンがdisabledであることを確認
        const submitButton = page.getByRole('button', { name: '投稿する' })
        await expect(submitButton).toBeDisabled()
      })
    })

    test.describe('ファイルバリデーション', () => {
      test('100MBを超えるファイルは選択できない', async ({ page }, testInfo) => {
        await createAccountAndLogin(page, 'validation-size')
        await openPhotoContributionDialog(page)

        // 中身は空のまま、大きさだけを上限より 1 バイト大きくしたファイルを作る
        const largeFilePath = testInfo.outputPath('large.jpg')
        fs.writeFileSync(largeFilePath, '')
        fs.truncateSync(largeFilePath, MAX_PHOTO_BYTES + 1)
        await page.locator('input[type="file"]').setInputFiles(largeFilePath)

        // メッセージが出て、プレビューは表示されない（Spec#119 9.2・Spec#162）
        await expectMessageOnTop(page, 'ファイルサイズは100MB以下にしてください。')
        await expect(page.locator('[data-testid="photo-crop-area"]')).not.toBeVisible()
      })

      test('非対応形式（GIF）のファイルは選択できない', async ({ page }) => {
        await createAccountAndLogin(page, 'validation-format')
        await openPhotoContributionDialog(page)

        await page.locator('input[type="file"]').setInputFiles(getTestImagePath('invalid'))

        // メッセージが出て、プレビューは表示されない（Spec#162）
        await expectMessageOnTop(page, 'JPEG、PNG、HEIC形式のファイルのみ対応しています。')
        await expect(page.locator('[data-testid="photo-crop-area"]')).not.toBeVisible()
      })
    })
  })

  // ============================================================
  // カテゴリ選択テスト
  // ============================================================

  test.describe('カテゴリ選択', () => {
    test('単一カテゴリを選択できる', async ({ page }) => {
      await createAccountAndLogin(page, 'category-single')
      await openPhotoContributionDialog(page)

      await selectCategory(page, '自然風景')

      // チェックされていることを確認
      await expect(page.getByRole('checkbox', { name: '自然風景' })).toBeChecked()
    })

    test('Spec#159 - 2つ目のカテゴリを選ぶと、1つ目と入れ替わる', async ({ page }) => {
      await createAccountAndLogin(page, 'category-replace')
      await openPhotoContributionDialog(page)

      await selectCategory(page, '自然風景')
      await expect(page.getByRole('checkbox', { name: '自然風景' })).toBeChecked()
      await selectCategory(page, '街並み')

      // 後から選んだ 1 つだけが選ばれている
      await expect(page.getByRole('checkbox', { name: '街並み' })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: '自然風景' })).not.toBeChecked()
      await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1)
    })

    test('Spec#159 - 選択したカテゴリをもう一度押しても、選ばれたまま', async ({ page }) => {
      await createAccountAndLogin(page, 'category-reselect')
      await openPhotoContributionDialog(page)

      const categoryCheckbox = page.getByRole('checkbox', { name: '自然風景' })

      await selectCategory(page, '自然風景')
      await expect(categoryCheckbox).toBeChecked()

      // カテゴリーは必須で 1 つだけ選ぶもの（ラジオボタンと同じ）なので、押し直しても外れない
      await selectCategory(page, '自然風景')
      await expect(categoryCheckbox).toBeChecked()
    })
  })

  // ============================================================
  // 位置情報設定テスト
  // ============================================================

  test.describe('位置情報設定', () => {
    test('地図で位置を選択できる', async ({ page }) => {
      await createAccountAndLogin(page, 'location-map')
      await openPhotoContributionDialog(page)

      // 写真を選択すると位置情報がデフォルトで設定される
      const testImagePath = getTestImagePath('small')
      await page.locator('input[type="file"]').setInputFiles(testImagePath)
      await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible()

      // InlineMapPickerが表示されていることで位置設定済みを確認
      await expect(page.getByText(LOCATION_INSTRUCTION)).toBeVisible({ timeout: 5000 })
    })

    test('地図をドラッグすると、投稿する位置が変わる', async ({ page }) => {
      const createPhotoRequests = await mockPhotoPostingApis(page)

      await createAccountAndLogin(page, 'location-change')
      await openPhotoContributionDialog(page)

      // 位置情報（EXIF の GPS）のない写真を選ぶと、ピンは既定の位置（東京駅）に置かれる
      await page.locator('input[type="file"]').setInputFiles(getTestImagePath('small'))
      await expect(page.getByText(LOCATION_INSTRUCTION)).toBeVisible({ timeout: 5000 })
      const mapPicker = page.getByTestId('inline-map-picker')
      await expect(mapPicker.locator('canvas.mapboxgl-canvas')).toBeVisible({ timeout: 10000 })
      // 既定の位置への移動（アニメーション）が終わるのを待ってから、地図全体が見える位置までスクロールする
      await page.waitForTimeout(MAP_SETTLE_MS)
      await mapPicker.scrollIntoViewIfNeeded()

      // 地図を左へドラッグする。中心に固定されたピンの位置は、東（経度が大きい方）へずれる
      const box = await mapPicker.boundingBox()
      if (!box) throw new Error('地図の位置を取得できません')
      const startX = box.x + box.width / 2
      const startY = box.y + box.height / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX - MAP_DRAG_PX, startY, { steps: 10 })
      await page.mouse.up()
      await page.waitForTimeout(MAP_SETTLE_MS)

      // 必須項目を選んで投稿する
      await page.getByText('自然風景', { exact: true }).click()
      await page.getByText('スマートフォン', { exact: true }).click()
      const submitButton = page.getByRole('button', { name: '投稿する' })
      await expect(submitButton).toBeEnabled({ timeout: 3000 })
      await submitButton.click()

      // 投稿の API に、ドラッグした後の位置が送られる
      await expect.poll(() => createPhotoRequests.length, { timeout: 15000 }).toBe(1)
      const { latitude, longitude } = createPhotoRequests[0]
      expect(longitude).toBeGreaterThan(DEFAULT_PIN_POSITION.lng + MIN_DRAG_SHIFT_DEG)
      expect(Math.abs(latitude - DEFAULT_PIN_POSITION.lat)).toBeLessThan(MIN_DRAG_SHIFT_DEG)
    })
  })

  // ============================================================
  // 投稿成功フローテスト
  // ============================================================

  test.describe('投稿成功フロー', () => {
    test('全ての必須項目を入力して投稿が成功する', async ({ page }) => {
      const createPhotoRequests = await mockPhotoPostingApis(page)
      await createAccountAndLogin(page, 'post-success')
      await openPhotoContributionDialog(page)

      // 1. 写真を選択
      const testImagePath = getTestImagePath('small')
      await page.locator('input[type="file"]').setInputFiles(testImagePath)
      await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible()

      // 2. カテゴリを選択
      await selectCategory(page, '自然風景')
      await expect(page.getByRole('checkbox', { name: '自然風景' })).toBeChecked()

      // 3. 機材種別を選択
      await page.getByText('一眼レフ', { exact: true }).click()

      // 4. 投稿ボタンが有効になっていることを確認してクリック
      const submitButton = page.getByRole('button', { name: '投稿する' })
      await expect(submitButton).toBeEnabled({ timeout: 3000 })
      await submitButton.click()

      // 5. 投稿の API が 1 回だけ呼ばれ、成功の表示が出る
      await expect(page.getByText('完了しました')).toBeVisible({ timeout: 30000 })
      expect(createPhotoRequests).toHaveLength(1)

      // 6. ダイアログが最終的に閉じることを確認
      const dialogHeading = page.getByRole('heading', { name: '写真を投稿' })
      await expect(dialogHeading).not.toBeVisible({ timeout: 10000 })
    })

    test('投稿後にダイアログのフォームがリセットされる', async ({ page }) => {
      await mockPhotoPostingApis(page)
      await createAccountAndLogin(page, 'post-reset')
      await openPhotoContributionDialog(page)

      // 投稿を実行
      const testImagePath = getTestImagePath('small')
      await page.locator('input[type="file"]').setInputFiles(testImagePath)
      await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible()
      await selectCategory(page, '自然風景')
      await expect(page.getByRole('checkbox', { name: '自然風景' })).toBeChecked()
      // 機材種別を選択
      await page.getByText('一眼レフ', { exact: true }).click()

      // 投稿ボタンが有効になっていることを確認
      await expect(page.getByRole('button', { name: '投稿する' })).toBeEnabled({ timeout: 3000 })
      await page.getByRole('button', { name: '投稿する' }).click()

      // アップロード完了を待機
      const successMsg = page.getByText('完了しました')
      await expect(successMsg).toBeVisible({ timeout: 30000 })

      // ダイアログが閉じるのを待機
      await expect(page.getByRole('heading', { name: '写真を投稿' })).not.toBeVisible({ timeout: 10000 })

      // 再度ダイアログを開く
      await openPhotoContributionDialog(page)

      // フォームがリセットされている
      await expect(page.locator('[data-testid="photo-crop-area"]')).not.toBeVisible()
      await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
    })
  })

  // ============================================================
  // 機材種別選択テスト
  // ============================================================

  test.describe('機材種別選択', () => {
    test('6種類の機材種別が表示される', async ({ page }) => {
      await createAccountAndLogin(page, 'device-type-list')
      await openPhotoContributionDialog(page)

      // 「その他」はカテゴリにも存在するため、重複しない5種類で確認し、
      // 「その他」は機材種別セクション内で確認する
      const uniqueDeviceTypes = ['一眼レフ', 'ミラーレス', 'コンパクトデジカメ', 'スマートフォン', 'フィルム']
      for (const type of uniqueDeviceTypes) {
        await expect(page.getByText(type, { exact: true })).toBeVisible()
      }
      // 機材種別の「その他」: カテゴリのチェックボックスではないほうを確認
      const deviceOther = page.getByText('その他', { exact: true }).nth(1)
      await expect(deviceOther).toBeVisible()
    })

    test('機材種別を選択できる', async ({ page }) => {
      await createAccountAndLogin(page, 'device-type-select')
      await openPhotoContributionDialog(page)

      // 一眼レフを選択
      const slrOption = page.getByText('一眼レフ', { exact: true })
      await slrOption.click()

      // 選択状態のスタイルが適用される（border-primaryクラス）
      const container = slrOption.locator('..')
      await expect(container).toHaveClass(/border-primary/)
    })

    test('機材種別が未選択の場合は投稿できない', async ({ page }) => {
      await mockPhotoPostingApis(page)
      await createAccountAndLogin(page, 'device-type-required')
      await openPhotoContributionDialog(page)

      // 写真・カテゴリを選択（機材種別は選択しない）
      const testImagePath = getTestImagePath('small')
      await page.locator('input[type="file"]').setInputFiles(testImagePath)
      await expect(page.locator('[data-testid="photo-crop-area"]')).toBeVisible()
      await selectCategory(page, '自然風景')

      // 投稿ボタンがdisabledであることを確認
      const submitButton = page.getByRole('button', { name: '投稿する' })
      await expect(submitButton).toBeDisabled()
    })
  })

  // ============================================================
  // 天気選択テスト
  // ============================================================

  test.describe('天気選択', () => {
    test('4種類の天気が表示される', async ({ page }) => {
      await createAccountAndLogin(page, 'weather-list')
      await openPhotoContributionDialog(page)

      const weatherOptions = ['晴れ', '曇り', '雨', '雪']
      for (const weather of weatherOptions) {
        await expect(page.getByText(weather, { exact: true })).toBeVisible()
      }
    })

    test('天気を選択・解除できる（トグル動作）', async ({ page }) => {
      await createAccountAndLogin(page, 'weather-toggle')
      await openPhotoContributionDialog(page)

      // 晴れを選択
      const sunnyOption = page.getByText('晴れ', { exact: true })
      await sunnyOption.click()

      // 選択状態のスタイルが適用される
      const container = sunnyOption.locator('..')
      await expect(container).toHaveClass(/border-primary/)

      // 同じ天気をクリックして解除
      await sunnyOption.click()

      // 選択解除される
      await expect(container).not.toHaveClass(/border-primary/)
    })
  })

  // ============================================================
  // 施設名・店名入力テスト
  // ============================================================

  test.describe('施設名・店名入力', () => {
    test('施設名の入力欄と文字数カウンターが表示される', async ({ page }) => {
      await createAccountAndLogin(page, 'place-name-display')
      await openPhotoContributionDialog(page)

      // 施設名入力欄が表示される
      const placeNameInput = page.getByLabel('場所の名前')
      await expect(placeNameInput).toBeVisible()

      // 文字数カウンターが表示される
      await expect(page.getByText('0/100文字')).toBeVisible()
    })

    test('施設名を入力すると文字数カウンターが更新される', async ({ page }) => {
      await createAccountAndLogin(page, 'place-name-counter')
      await openPhotoContributionDialog(page)

      const placeNameInput = page.getByLabel('場所の名前')
      await placeNameInput.fill('東京タワー')

      // カウンターが更新される
      await expect(page.getByText('5/100文字')).toBeVisible()
    })
  })

  // ============================================================
  // キャンセル操作テスト
  // ============================================================

  test.describe('キャンセル操作', () => {
    test('キャンセルボタンでダイアログを閉じられる', async ({ page }) => {
      await createAccountAndLogin(page, 'cancel-button')
      await openPhotoContributionDialog(page)

      // キャンセルボタンをクリック
      await page.getByRole('button', { name: 'キャンセル' }).click()

      // ダイアログが閉じる
      await expect(page.getByRole('heading', { name: '写真を投稿' })).not.toBeVisible()
    })

    test('ダイアログ外をクリックして閉じられる', async ({ page }) => {
      await createAccountAndLogin(page, 'cancel-outside')
      await openPhotoContributionDialog(page)

      // ダイアログ外（オーバーレイ）をクリック - 左上隅をクリック
      const overlay = page.locator('[data-slot="dialog-overlay"]')
      await overlay.click({ position: { x: 10, y: 10 } })

      // ダイアログが閉じる
      await expect(page.getByRole('heading', { name: '写真を投稿' })).not.toBeVisible({ timeout: 3000 })
    })
  })
})
