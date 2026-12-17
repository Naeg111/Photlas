import { expect, Page } from '@playwright/test'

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
