import * as fs from 'fs'
import { test, expect, Page } from '@playwright/test'
import { clearStorage, createAccountAndLogin, initCookieConsent, waitForSplash } from './helpers/auth'
import {
  backToList,
  expectDialogClosed,
  expectMessageOnTop,
  mockPhotoPostingApis,
  openEditor,
  openPhotoContributionDialog,
  photoCards,
  selectCategory,
  selectOption,
  selectPhotos,
  setLocationOnMap,
  submitWithConfirmation,
} from './helpers/photo-contribution'
import { createPhotoFile, getTestImagePath } from './helpers/test-image'

/**
 * 写真投稿機能 E2Eテスト（Spec#162: 複数枚の投稿）
 *
 * 期待値は SPEC-0162 の 3章（画面の文言は 3.12・3.19）から決めている。
 * 解析・送信・審査の細かい場合分けは単体テストで確かめ、ここでは画面を通した主な流れを確かめる。
 */

// Spec#159: 「星空」を「星」に改名し、「レジャー・施設」を「その他」の前に追加した
const PHOTO_CATEGORIES = [
  '自然風景', '街並み', '建造物', '夜景', 'グルメ', '植物',
  '動物', '野鳥', '自動車', 'バイク', '鉄道', '飛行機', '星', 'レジャー・施設', 'その他',
]
// Spec#165: 「フィルム」は、フィルムの写真に対応するまで出さない
const DEVICE_TYPES = ['一眼レフ', 'ミラーレス', 'コンパクトデジカメ', 'スマートフォン', 'その他']
const WEATHERS = ['晴れ', '曇り', '雨', '雪']

/** 選べる写真の大きさの上限（Spec#119 9.2） */
const MAX_PHOTO_BYTES = 100 * 1024 * 1024

/** 位置情報のない写真を開いたときの、地図の最初の位置（東京駅） */
const DEFAULT_PIN_POSITION = { lat: 35.6812, lng: 139.7671 }
/** 地図をドラッグする距離（px） */
const MAP_DRAG_PX = 150
/** ドラッグで位置がずれたとみなす最小の量（度）。ズーム 15 で 150px は経度 0.003 度ほど（慣性でさらに動くこともある） */
const MIN_DRAG_SHIFT_DEG = 0.001
/** 地図の移動（アニメーション）が終わるまで待つ時間 */
const MAP_SETTLE_MS = 2000

/** 撮影日時と GPS のある写真。撮影日時の古い順に 朝・昼・夜 */
const MORNING = createPhotoFile({ dateTimeOriginal: '2025:11:11 08:00:00' }, { name: 'morning.png' })
const NOON = createPhotoFile({ dateTimeOriginal: '2025:11:11 12:00:00' }, { name: 'noon.png', width: 20 })
const NIGHT = createPhotoFile({ dateTimeOriginal: '2025:11:11 20:00:00' }, { name: 'night.png', width: 30 })

/** AI がカテゴリー「夜景」・天気「晴れ」・詳細カテゴリー1つを推定した応答 */
const ANALYSIS = {
  categories: [204],
  weather: 401,
  suggestedTags: [{ tagId: 999001, slug: 'e2e-tag', displayName: 'テスト用の詳細カテゴリー', confidence: 0.9 }],
}

const postButton = (page: Page) => page.getByRole('button', { name: '投稿する', exact: true })
const dialogHeading = (page: Page) => page.getByRole('heading', { name: '写真を投稿' })

/** 一覧の index 枚目のカードに出ている値（カテゴリー・天気・機材種別・詳細カテゴリー） */
const cardValues = (page: Page, index = 0) => photoCards(page).nth(index).getByTestId('photo-value')

/** ログインして投稿画面を開く */
async function loginAndOpen(page: Page, accountPrefix: string): Promise<void> {
  await createAccountAndLogin(page, accountPrefix)
  await openPhotoContributionDialog(page)
}

/** 地図の真ん中から左へドラッグする。中心に固定されたピンの位置は、東（経度が大きい方）へずれる */
async function dragMapToEast(page: Page): Promise<void> {
  const map = page.getByTestId('inline-map-picker')
  await expect(map.locator('canvas.mapboxgl-canvas')).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(MAP_SETTLE_MS)
  const box = await map.boundingBox()
  if (!box) throw new Error('地図の位置を取得できません')
  const startX = box.x + box.width / 2
  const startY = box.y + box.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX - MAP_DRAG_PX, startY, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(MAP_SETTLE_MS)
}

test.describe('写真投稿機能', () => {
  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
    await clearStorage(page)
  })

  test.describe('投稿ダイアログの表示', () => {
    test('未ログイン状態で投稿ボタンを押すとログイン要求ダイアログが表示される', async ({ page }) => {
      await page.getByRole('button', { name: '投稿' }).click()
      await expect(page.getByText('ログインが必要です')).toBeVisible({ timeout: 5000 })
    })

    test('写真を選ぶボタンと、あと何枚投稿できるかが出る。写真を選ぶまでは投稿できない', async ({ page }) => {
      await loginAndOpen(page, 'photo-dialog')
      await expect(page.getByRole('button', { name: '写真を選択' })).toBeEnabled()
      // 投稿したことのないアカウントなので、24時間の上限（100枚）がそのまま残っている
      await expect(page.getByText('あと100枚投稿できます')).toBeVisible()
      await expect(postButton(page)).toBeDisabled()
    })

    test('残り枚数が0のときは、写真を選べず、上限のメッセージ（待ち時間つき）が出る', async ({ page }) => {
      await page.route('**/api/v1/users/me/post-quota', (route) =>
        route.fulfill({
          json: {
            postLimit: 100, postsUsed: 100, postsRemaining: 0,
            analyzeLimit: 150, analyzesUsed: 100, analyzesRemaining: 50,
            uploadUrlLimit: 150, uploadUrlsUsed: 100, uploadUrlsRemaining: 50,
            // 2時間29分1秒。分の単位に切り上げて「2時間30分」と出す（3.12）
            retryAfterSeconds: 2 * 3600 + 29 * 60 + 1,
          },
        })
      )
      await loginAndOpen(page, 'photo-quota')
      await expectMessageOnTop(
        page,
        '24時間で投稿できるのは100枚までです。あと2時間30分で、また投稿できるようになります。'
      )
      await expect(page.getByRole('button', { name: '写真を選択' })).toBeDisabled()
    })
  })

  test.describe('写真の選択', () => {
    test('まとめて選んだ写真が、撮影日時の古い順に並ぶ。あとから追加もでき、✕ で外せる', async ({ page }) => {
      await loginAndOpen(page, 'photo-select')
      await selectPhotos(page, [NIGHT, MORNING])
      await expect(photoCards(page)).toHaveCount(2)
      await expect(page.getByRole('button', { name: '写真を追加' })).toBeVisible()
      await selectPhotos(page, NOON)
      await expect(photoCards(page)).toHaveCount(3)

      for (const [index, takenAt] of ['08:00', '12:00', '20:00'].entries()) {
        await openEditor(page, index)
        await expect(page.getByText(`2025年11月11日 ${takenAt}`)).toBeVisible()
        await backToList(page)
      }

      await photoCards(page).nth(1).getByRole('button', { name: 'この写真を外す' }).click()
      await expect(photoCards(page)).toHaveCount(2)
      await openEditor(page, 1)
      await expect(page.getByText('2025年11月11日 20:00')).toBeVisible()
    })

    test('すでに選んでいる写真は追加されず、そのことが表示される', async ({ page }) => {
      await loginAndOpen(page, 'photo-duplicate')
      await selectPhotos(page, MORNING)
      await expect(photoCards(page)).toHaveCount(1)
      await selectPhotos(page, [MORNING, NOON])
      await expectMessageOnTop(page, 'すでに選んでいる写真1枚は追加しませんでした。')
      await expect(photoCards(page)).toHaveCount(2)
    })

    test('100MBを超える写真だけが外れ、ほかの写真は追加される', async ({ page }, testInfo) => {
      await loginAndOpen(page, 'validation-size')
      // 中身は空のまま、大きさだけを上限より 1 バイト大きくしたファイルを作る
      const largeFilePath = testInfo.outputPath('large.jpg')
      fs.writeFileSync(largeFilePath, '')
      fs.truncateSync(largeFilePath, MAX_PHOTO_BYTES + 1)

      await selectPhotos(page, [largeFilePath, getTestImagePath('small')])
      await expectMessageOnTop(page, 'ファイルサイズは100MB以下にしてください。')
      await expect(photoCards(page)).toHaveCount(1)
    })

    test('非対応形式（GIF）のファイルは選択できない', async ({ page }) => {
      await loginAndOpen(page, 'validation-format')
      await selectPhotos(page, getTestImagePath('invalid'))
      await expectMessageOnTop(page, 'JPEG、PNG、HEIC形式のファイルのみ対応しています。')
      await expect(photoCards(page)).toHaveCount(0)
    })
  })

  test.describe('足りない項目', () => {
    test('場所と機材種別が入るまで投稿できない。カテゴリーは空のまま押せるが、確認の段階で選ぶまで送れない', async ({ page }) => {
      const requests = await mockPhotoPostingApis(page)
      await loginAndOpen(page, 'validation-required')
      await selectPhotos(page, getTestImagePath('small'))
      const card = photoCards(page).first()
      await expect(card.getByText('場所が未指定')).toBeVisible()
      await expect(card.getByText('機材種別が未選択')).toBeVisible()
      await expect(postButton(page)).toBeDisabled()

      await setLocationOnMap(page)
      await expect(card.getByText('場所が未指定')).not.toBeVisible()
      await expect(postButton(page)).toBeDisabled()

      await openEditor(page)
      await selectOption(page, '一眼レフ')
      await backToList(page)
      await expect(card.getByText('機材種別が未選択')).not.toBeVisible()
      await expect(card.getByText('カテゴリーを選んでください')).not.toBeVisible()
      await postButton(page).click()

      // AI 解析が失敗したので、AI の値なしで確認の段階に進む（3.5）
      const submitButton = page.getByRole('button', { name: 'この内容で投稿する' })
      await expect(page.getByText('投稿する前に内容を確かめてください')).toBeVisible()
      await expect(card.getByText('カテゴリーを選んでください')).toBeVisible()
      await expect(submitButton).toBeDisabled()

      await openEditor(page)
      await selectCategory(page, '自然風景')
      await backToList(page)
      await expect(submitButton).toBeEnabled()
      expect(requests).toHaveLength(0)
    })
  })

  test.describe('1枚分の編集画面', () => {
    test.beforeEach(async ({ page }) => {
      await loginAndOpen(page, 'photo-editor')
      await selectPhotos(page, MORNING)
      await openEditor(page)
    })

    test('トリミングの枠・地図と、15種類のカテゴリー・5種類の機材種別・4種類の天気が出る', async ({ page }) => {
      await expect(page.getByTestId('photo-crop-area')).toBeVisible()
      await expect(page.getByTestId('inline-map-picker')).toBeVisible()
      for (const category of PHOTO_CATEGORIES) {
        await expect(page.getByRole('checkbox', { name: category, exact: true })).toBeVisible()
      }
      await expect(page.getByRole('checkbox')).toHaveCount(PHOTO_CATEGORIES.length)
      for (const name of [...DEVICE_TYPES, ...WEATHERS]) {
        // 「その他」はカテゴリーにもあるので、カテゴリーではないほう（あとに並ぶ）を確かめる
        await expect(page.getByRole('button', { name, exact: true }).last()).toBeVisible()
      }
    })

    test('Spec#159 - カテゴリーは1つだけ選べる。押し直しても外れない', async ({ page }) => {
      await selectCategory(page, '自然風景')
      await expect(page.getByRole('checkbox', { name: '自然風景' })).toBeChecked()

      await selectCategory(page, '街並み')
      await expect(page.getByRole('checkbox', { name: '街並み' })).toBeChecked()
      await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1)

      await selectCategory(page, '街並み')
      await expect(page.getByRole('checkbox', { name: '街並み' })).toBeChecked()
    })

    test('天気は、もう一度押すと選択を外せる', async ({ page }) => {
      const sunny = page.getByRole('button', { name: '晴れ', exact: true })
      await sunny.click()
      await expect(sunny).toHaveAttribute('aria-pressed', 'true')
      await sunny.click()
      await expect(sunny).toHaveAttribute('aria-pressed', 'false')
    })

    test('場所の名前を入力すると、文字数が更新される', async ({ page }) => {
      await expect(page.getByText('0/100文字')).toBeVisible()
      await page.getByLabel('場所の名前').fill('東京タワー')
      await expect(page.getByText('5/100文字')).toBeVisible()
    })
  })

  test.describe('場所の指定', () => {
    test('地図を開いて動かしただけでは指定したことにならず、「この場所にする」を押した位置で投稿される', async ({ page }) => {
      const requests = await mockPhotoPostingApis(page)
      await loginAndOpen(page, 'location-map')
      await selectPhotos(page, getTestImagePath('small'))
      const card = photoCards(page).first()

      await card.getByRole('button', { name: '地図で場所を指定' }).click()
      await dragMapToEast(page)
      await backToList(page)
      await expect(card.getByText('場所が未指定')).toBeVisible()

      await card.getByRole('button', { name: '地図で場所を指定' }).click()
      await dragMapToEast(page)
      await page.getByRole('button', { name: 'この場所にする' }).click()
      await expect(dialogHeading(page)).toBeVisible()
      await expect(card.getByText('場所が未指定')).not.toBeVisible()

      await openEditor(page)
      await selectCategory(page, '自然風景')
      await selectOption(page, 'スマートフォン')
      await backToList(page)
      await postButton(page).click()

      await expect.poll(() => requests.length, { timeout: 15000 }).toBe(1)
      expect(requests[0].longitude).toBeGreaterThan(DEFAULT_PIN_POSITION.lng + MIN_DRAG_SHIFT_DEG)
      expect(Math.abs(requests[0].latitude - DEFAULT_PIN_POSITION.lat)).toBeLessThan(MIN_DRAG_SHIFT_DEG)
    })
  })

  test.describe('投稿の流れ', () => {
    test('3枚をまとめて投稿する: まとめて入力 → AI の値を確かめる → 送信 → 完了して閉じ、審査のお知らせが出る', async ({ page }) => {
      const requests = await mockPhotoPostingApis(page, { analysis: ANALYSIS })
      await loginAndOpen(page, 'post-batch')
      await selectPhotos(page, [NIGHT, NOON, MORNING])
      await expect(photoCards(page)).toHaveCount(3)

      // 1枚だけ、先に自分でカテゴリーを入れておく
      await openEditor(page, 0)
      await selectCategory(page, '植物')
      await backToList(page)

      // 共通の項目（機材種別）を、すべての写真に当てはめる
      await page.getByRole('button', { name: 'まとめて入力' }).click()
      await selectOption(page, '一眼レフ')
      await page.getByRole('button', { name: '全体に当てはめる' }).click()
      await expect(page.getByText('機材種別が未選択')).toHaveCount(0)

      // 確認の段階: 空いていた項目だけに AI の値が入り、「AI」の印が付く。まだ何も送られない
      await postButton(page).click()
      await expect(page.getByText('AI が入力した項目を確かめてください')).toBeVisible()
      await expect(cardValues(page, 0)).toHaveText(['植物', 'AI晴れ', '一眼レフ', 'AIテスト用の詳細カテゴリー'])
      await expect(cardValues(page, 1)).toHaveText(['AI夜景', 'AI晴れ', '一眼レフ', 'AIテスト用の詳細カテゴリー'])
      await expect(page.getByRole('button', { name: '写真を追加' })).not.toBeVisible()
      expect(requests).toHaveLength(0)

      // AI の値を1つ直すと、印が外れる
      await openEditor(page, 2)
      await selectOption(page, '雨')
      await backToList(page)
      await expect(cardValues(page, 2)).toHaveText(['AI夜景', '雨', '一眼レフ', 'AIテスト用の詳細カテゴリー'])

      await page.getByRole('button', { name: 'この内容で投稿する' }).click()
      await expect(photoCards(page).getByText('完了')).toHaveCount(3)
      await expectDialogClosed(page)
      await expectMessageOnTop(page, '3枚が公開されました')

      const sent = [...requests].sort((a, b) => a.takenAt.localeCompare(b.takenAt))
      expect(sent.map(({ takenAt, categories, weather }) => ({ takenAt, categories, weather }))).toEqual([
        { takenAt: '2025-11-11T08:00:00', categories: ['植物'], weather: 401 },
        { takenAt: '2025-11-11T12:00:00', categories: ['夜景'], weather: 401 },
        { takenAt: '2025-11-11T20:00:00', categories: ['夜景'], weather: 403 },
      ])
      for (const request of sent) {
        expect(request).toMatchObject({ tagIds: [999001], aiOriginatedTagIds: [999001], analyzeToken: 'e2e-token' })
      }
      expect(new Set(sent.map(({ s3ObjectKey }) => s3ObjectKey)).size).toBe(3)

      // 開き直すと、前の写真は残っていない
      await openPhotoContributionDialog(page)
      await expect(photoCards(page)).toHaveCount(0)
    })

    test('1枚の投稿が失敗したら閉じず、その写真だけを送り直して完了する', async ({ page }) => {
      const requests = await mockPhotoPostingApis(page, { analysis: ANALYSIS, failedPostCount: 1 })
      await loginAndOpen(page, 'post-retry')
      await selectPhotos(page, [MORNING, NOON])
      await page.getByRole('button', { name: 'まとめて入力' }).click()
      await selectOption(page, '一眼レフ')
      await page.getByRole('button', { name: '全体に当てはめる' }).click()
      await submitWithConfirmation(page)

      await expectMessageOnTop(
        page,
        '送信できなかった写真があります。「送り直す」からもう一度お試しください。'
      )
      await expect(photoCards(page).getByText('失敗')).toHaveCount(1)
      await expect(photoCards(page).getByText('完了')).toHaveCount(1)
      const failedTakenAt = requests[0].takenAt

      await page.getByRole('button', { name: '送り直す' }).click()
      await expect(photoCards(page).getByText('完了')).toHaveCount(2)
      await expectDialogClosed(page)
      // 送り直したのは、失敗した写真だけ
      expect(requests).toHaveLength(3)
      expect(requests[2].takenAt).toBe(failedTakenAt)
    })
  })

  test.describe('閉じる操作', () => {
    test('写真を選んでいなければ、キャンセルでも外側を押しても、そのまま閉じる', async ({ page }) => {
      await loginAndOpen(page, 'cancel-empty')
      await page.getByRole('button', { name: 'キャンセル' }).click()
      await expectDialogClosed(page)

      await openPhotoContributionDialog(page)
      await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 10, y: 10 } })
      await expectDialogClosed(page)
    })

    test('写真を選んでいたら、破棄するかを確かめる', async ({ page }) => {
      await loginAndOpen(page, 'cancel-confirm')
      await selectPhotos(page, MORNING)
      await expect(photoCards(page)).toHaveCount(1)

      await page.getByRole('button', { name: 'キャンセル' }).click()
      await expect(page.getByText('入力した内容を破棄しますか？')).toBeVisible()
      await page.getByRole('button', { name: '戻る' }).click()
      await expect(photoCards(page)).toHaveCount(1)

      await page.getByRole('button', { name: 'キャンセル' }).click()
      await page.getByRole('button', { name: '破棄する' }).click()
      await expectDialogClosed(page)
    })
  })
})
