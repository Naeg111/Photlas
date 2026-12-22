import { expect, Page } from '@playwright/test'
import { getTestImagePath } from './test-image'

/**
 * 写真の投稿の E2E テストで共有する補助関数
 */

/** 投稿（POST /api/v1/photos）の中身のうち、テストで確かめる項目 */
export interface CreatePhotoRequestBody {
  s3ObjectKey: string
  latitude: number
  longitude: number
  categories: string[]
  weather?: number
  deviceType: number
  tagIds?: number[]
  aiOriginatedTagIds?: number[]
  analyzeToken?: string
  takenAt: string
  takenAtOffsetMinutes?: number
  takenAtOffsetSource?: number
}

/** 審査の状態（公開） */
const MODERATION_STATUS_PUBLISHED = 1002
/** 偽の応答で返す写真の ID は、この番号の次から順に付ける */
const PHOTO_ID_BASE = 999000

interface PostingMockOptions {
  /** AI 解析の応答。渡さなければ、解析は失敗する（503） */
  analysis?: {
    categories: number[]
    weather: number | null
    suggestedTags: { tagId: number; slug: string; displayName: string; confidence: number }[]
  }
  /** 投稿（POST /api/v1/photos）を、最初の何回だけ失敗（500）させるか */
  failedPostCount?: number
}

/**
 * 写真の投稿で呼ばれる API を偽の応答に置き換え、投稿（POST /api/v1/photos）の中身を記録する。
 * S3 へのアップロードと AI 解析は、ローカルでは AWS につながらず、投稿の中身を確かめるテストの対象でもないため。
 * 残り枚数の API は置き換えず、本物のバックエンドの応答を使う。
 */
export async function mockPhotoPostingApis(
  page: Page,
  { analysis, failedPostCount = 0 }: PostingMockOptions = {}
): Promise<CreatePhotoRequestBody[]> {
  const createPhotoRequests: CreatePhotoRequestBody[] = []
  let uploadUrlCount = 0

  await page.route('**/api/v1/photos/analyze', (route) =>
    analysis
      ? route.fulfill({
          json: { ...analysis, confidence: {}, analyzeToken: 'e2e-token', parentFallbacks: [], exifRulesFired: [] },
        })
      : route.fulfill({ status: 503, body: '' })
  )
  await page.route('**/api/v1/photos/upload-url', (route) => {
    uploadUrlCount += 1
    return route.fulfill({
      json: {
        uploadUrl: `http://localhost:5173/e2e-mock-s3/photo-${uploadUrlCount}.jpg`,
        objectKey: `uploads/e2e/photo-${uploadUrlCount}.jpg`,
      },
    })
  })
  // 本物の S3 と同じく、署名に入っている If-None-Match: * のない書き込みは断る（Spec#162 3.11）
  await page.route('**/e2e-mock-s3/**', (route) =>
    route.fulfill({ status: route.request().headers()['if-none-match'] === '*' ? 200 : 403, body: '' })
  )
  await page.route('**/api/v1/photos', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    createPhotoRequests.push(route.request().postDataJSON())
    if (createPhotoRequests.length <= failedPostCount) {
      await route.fulfill({ status: 500, json: { code: 'INTERNAL_SERVER_ERROR', message: '' } })
      return
    }
    await route.fulfill({
      status: 201,
      json: {
        photo: {
          photo_id: PHOTO_ID_BASE + createPhotoRequests.length,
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
  // 投稿した写真は、すぐに公開されたことにする
  await page.route(/\/api\/v1\/photos\/statuses\?/, (route) => {
    const ids = new URL(route.request().url()).searchParams.get('ids') ?? ''
    return route.fulfill({
      json: ids.split(',').map((id) => ({ photoId: Number(id), moderationStatus: MODERATION_STATUS_PUBLISHED })),
    })
  })
  return createPhotoRequests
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

/** 一覧の写真のカード */
export const photoCards = (page: Page) => page.getByTestId('photo-card')

/** 写真を選ぶ（残り枚数を取り終えて、選べるようになるまで待つ） */
export async function selectPhotos(
  page: Page,
  files: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]
): Promise<void> {
  const input = page.locator('input[type="file"]')
  await expect(input).toBeEnabled()
  await input.setInputFiles(files)
}

/** 一覧の index 枚目（0 から）の編集画面を開く */
export async function openEditor(page: Page, index = 0): Promise<void> {
  await photoCards(page).nth(index).getByRole('button', { name: '写真の情報を編集' }).click()
  await expect(page.getByRole('heading', { name: '写真の情報を編集' })).toBeVisible()
}

/** 編集画面・地図の画面から、一覧に戻る */
export async function backToList(page: Page): Promise<void> {
  await page.getByRole('button', { name: '一覧に戻る' }).click()
  await expect(page.getByRole('heading', { name: '写真を投稿' })).toBeVisible()
}

/** 場所のない写真（一覧の index 枚目）に、地図のピンの位置を指定する */
export async function setLocationOnMap(page: Page, index = 0): Promise<void> {
  await photoCards(page).nth(index).getByRole('button', { name: '地図で場所を指定' }).click()
  await page.getByRole('button', { name: 'この場所にする' }).click()
  await expect(page.getByRole('heading', { name: '写真を投稿' })).toBeVisible()
}

/**
 * 編集画面でカテゴリーを選ぶ。
 * チェックボックス自体はクリックを受けず、それを囲む枠がボタンになっているため、枠を押す。
 */
export async function selectCategory(page: Page, name: string): Promise<void> {
  await page
    .getByRole('button')
    .filter({ has: page.getByRole('checkbox', { name, exact: true }) })
    .click()
}

/** 編集画面で機材種別・天気を選ぶ */
export async function selectOption(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).click()
}

/**
 * 「投稿する」を押し、確認の段階で「この内容で投稿する」を押す。
 * AI が埋めた項目も足りない項目もない写真だけなら、確認の段階は出ずにそのまま送られる（Spec#162 3.3）ので、使わない。
 */
export async function submitWithConfirmation(page: Page): Promise<void> {
  await page.getByRole('button', { name: '投稿する', exact: true }).click()
  await page.getByRole('button', { name: 'この内容で投稿する' }).click()
}

/**
 * 投稿画面が閉じるまで待つ。
 * 見出しが見えないことでは確かめない（閉じるかを確かめる画面が手前に出ているだけでも、getByRole の対象から外れるため）。
 */
export async function expectDialogClosed(page: Page): Promise<void> {
  await expect(page.locator('[data-slot="dialog-content"]')).toHaveCount(0, { timeout: 15000 })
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

/** 投稿ダイアログを開き、必須項目を入れて写真を 1 枚投稿する（先に、analysis なしで mockPhotoPostingApis を呼んでおく） */
export async function submitPhoto(page: Page): Promise<void> {
  await openPhotoContributionDialog(page)
  await selectPhotos(page, getTestImagePath('small'))
  await setLocationOnMap(page)
  await openEditor(page)
  await selectCategory(page, '自然風景')
  await selectOption(page, '一眼レフ')
  await backToList(page)
  await page.getByRole('button', { name: '投稿する', exact: true }).click()
  await expectDialogClosed(page)
}
