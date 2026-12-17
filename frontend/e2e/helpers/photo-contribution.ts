import { expect, Page } from '@playwright/test'
import { getTestImagePath } from './test-image'

/**
 * 写真の投稿の E2E テストで共有する補助関数
 */

/** 投稿（POST /api/v1/photos）の中身のうち、テストで確かめる項目 */
export interface CreatePhotoRequestBody {
  latitude: number
  longitude: number
  takenAt: string
  takenAtOffsetMinutes?: number
  takenAtOffsetSource?: number
}

/**
 * 投稿ダイアログを開く
 */
export async function openPhotoContributionDialog(page: Page): Promise<void> {
  // FABボタン（+ボタン）をクリック
  await page.getByRole('button', { name: '投稿' }).click()
  // ダイアログが開くのを待機
  await expect(page.getByRole('heading', { name: '写真を投稿' })).toBeVisible({ timeout: 5000 })
}

/**
 * 投稿ダイアログでカテゴリーを選ぶ。
 * チェックボックス自体はクリックを受けず、それを囲む枠がボタンになっているため、枠を押す。
 */
export async function selectCategory(page: Page, name: string): Promise<void> {
  await page
    .getByRole('button')
    .filter({ has: page.getByRole('checkbox', { name, exact: true }) })
    .click()
}

/**
 * 写真の投稿で呼ばれる API を偽の応答に置き換え、投稿（POST /api/v1/photos）の中身を記録する。
 * S3 へのアップロードと AI 解析は、ローカルでは AWS につながらず、投稿の中身を確かめるテストの対象でもないため。
 */
export async function mockPhotoPostingApis(page: Page): Promise<CreatePhotoRequestBody[]> {
  const createPhotoRequests: CreatePhotoRequestBody[] = []
  await page.route('**/api/v1/photos/analyze', (route) => route.fulfill({ status: 503, body: '' }))
  await page.route('**/api/v1/photos/upload-url', (route) =>
    route.fulfill({
      json: { uploadUrl: 'http://localhost:5173/e2e-mock-s3/photo.jpg', objectKey: 'uploads/e2e/photo.jpg' },
    })
  )
  await page.route('**/e2e-mock-s3/**', (route) => route.fulfill({ status: 200, body: '' }))
  await page.route('**/api/v1/photos', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    createPhotoRequests.push(route.request().postDataJSON())
    await route.fulfill({
      status: 201,
      json: {
        photo: {
          photo_id: 999999,
          image_url: '',
          shot_at: '2026-01-01T00:00:00',
          weather: null,
          is_favorited: false,
          favorite_count: 0,
        },
        spot: { spot_id: 999999, latitude: 0, longitude: 0 },
      },
    })
  })
  return createPhotoRequests
}

/**
 * メッセージ（トースト）が、ダイアログの裏に隠れずに一番手前に見えていることを確かめる。
 * toBeVisible は、ほかの要素の裏に隠れていても通るため、メッセージの中心にある一番手前の要素を調べる。
 */
export async function expectMessageOnTop(page: Page, message: string): Promise<void> {
  const locator = page.getByText(message)
  await expect(locator).toBeVisible()
  await expect
    .poll(() =>
      locator.evaluate((element) => {
        // ダイアログを開いているあいだは、ダイアログの外の要素がクリックを受けず、調べる対象から外れてしまう
        const style = document.createElement('style')
        style.textContent = '* { pointer-events: auto !important; }'
        document.head.append(style)
        const { x, y, width, height } = element.getBoundingClientRect()
        const front = document.elementFromPoint(x + width / 2, y + height / 2)
        style.remove()
        return front !== null && (front === element || element.contains(front))
      })
    )
    .toBe(true)
}

/** 投稿ダイアログを開き、必須項目を選んで写真を 1 枚投稿する（先に mockPhotoPostingApis を呼んでおく） */
export async function submitPhoto(page: Page): Promise<void> {
  await openPhotoContributionDialog(page)
  await page.locator('input[type="file"]').setInputFiles(getTestImagePath('small'))
  await expect(page.getByTestId('photo-crop-area')).toBeVisible()
  await selectCategory(page, '自然風景')
  await page.getByText('一眼レフ', { exact: true }).click()
  await page.getByRole('button', { name: '投稿する' }).click()

  await expect(page.getByText('完了しました')).toBeVisible({ timeout: 30000 })
  await expect(page.getByRole('heading', { name: '写真を投稿' })).not.toBeVisible({ timeout: 10000 })
}
