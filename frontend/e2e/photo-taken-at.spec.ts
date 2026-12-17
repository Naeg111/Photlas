import { test, expect, Page } from '@playwright/test'
import { createAccountAndLogin, initCookieConsent, waitForSplash } from './helpers/auth'
import { createPhotoFile } from './helpers/test-image'
import { mockPhotoPostingApis, openPhotoContributionDialog } from './helpers/photo-contribution'

/**
 * Spec#161: 撮影日時と UTC オフセットの E2E テスト（期待値は spec の 3.2・3.3・3.8 から）
 */

const MISSING_MESSAGE =
  '撮影日時の情報がない写真は投稿できません。カメラやスマートフォンで撮影した元の写真を選んでください。'
const INVALID_MESSAGE =
  '撮影日時が正しくない写真（未来の日時や、1990年より前の日時）は投稿できません。カメラの日時の設定を確かめてください。'

const cropArea = (page: Page) => page.getByTestId('photo-crop-area')

async function selectPhoto(page: Page, file: ReturnType<typeof createPhotoFile>): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles(file)
}

/**
 * メッセージ（トースト）が、ダイアログの裏に隠れずに一番手前に見えていることを確かめる。
 * toBeVisible は、ほかの要素の裏に隠れていても通るため、メッセージの中心にある一番手前の要素を調べる。
 */
async function expectMessageOnTop(page: Page, message: string): Promise<void> {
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

/** 必須項目を選んで投稿し、投稿の API に送られた中身を返す */
async function submitAndGetRequest(page: Page, requests: Awaited<ReturnType<typeof mockPhotoPostingApis>>) {
  await page.getByText('自然風景', { exact: true }).click()
  await page.getByText('一眼レフ', { exact: true }).click()
  await page.getByRole('button', { name: '投稿する' }).click()
  await expect.poll(() => requests.length, { timeout: 15000 }).toBe(1)
  return requests[0]
}

test.describe('撮影日時と UTC オフセット (Spec#161)', () => {
  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
  })

  test('撮影日時のない写真は、メッセージが出て選べない。同じ写真を選び直せるよう、ファイル選択の欄も空に戻る', async ({ page }) => {
    await createAccountAndLogin(page, 'taken-at-missing')
    await openPhotoContributionDialog(page)

    await selectPhoto(page, createPhotoFile())
    await expectMessageOnTop(page, MISSING_MESSAGE)
    await expect(cropArea(page)).not.toBeVisible()
    await expect(page.getByRole('button', { name: '写真を選択', exact: true })).toBeVisible()
    // ブラウザは、欄に同じファイルが残っていると change イベントを起こさない。Playwright は必ず起こすため、欄の中身で確かめる
    await expect(page.locator('input[type="file"]')).toHaveValue('')
  })

  test('撮影日時が遠い未来の写真は、理由つきのメッセージが出て選べない', async ({ page }) => {
    await createAccountAndLogin(page, 'taken-at-future')
    await openPhotoContributionDialog(page)

    await selectPhoto(page, createPhotoFile({ dateTimeOriginal: '2137:01:01 00:00:00' }))

    await expectMessageOnTop(page, INVALID_MESSAGE)
    await expect(cropArea(page)).not.toBeVisible()

    // 手前に出たメッセージを押しても、投稿画面は閉じない
    await page.getByText(INVALID_MESSAGE).click()
    await expect(page.getByRole('heading', { name: '写真を投稿' })).toBeVisible()
  })

  test('撮影日時のある写真は、撮影日時が表示され、オフセットと一緒に投稿される', async ({ page }) => {
    const requests = await mockPhotoPostingApis(page)
    await createAccountAndLogin(page, 'taken-at-offset')
    await openPhotoContributionDialog(page)

    await selectPhoto(
      page,
      createPhotoFile({ dateTimeOriginal: '2025:11:11 14:30:00', offsetTimeOriginal: '+05:45', hasGps: false })
    )
    await expect(cropArea(page)).toBeVisible()
    await expect(page.getByText('2025年11月11日 14:30')).toBeVisible()

    const request = await submitAndGetRequest(page, requests)
    expect(request.takenAt).toBe('2025-11-11T14:30:00')
    expect(request.takenAtOffsetMinutes).toBe(345)
    expect(request.takenAtOffsetSource).toBe(1601)
  })

  test('オフセットを記録しないカメラの写真も投稿でき、オフセットと出どころは送られない', async ({ page }) => {
    const requests = await mockPhotoPostingApis(page)
    await createAccountAndLogin(page, 'taken-at-no-offset')
    await openPhotoContributionDialog(page)

    await selectPhoto(page, createPhotoFile({ dateTimeOriginal: '2025:11:11 14:30:00', hasGps: false }))
    await expect(cropArea(page)).toBeVisible()

    const request = await submitAndGetRequest(page, requests)
    expect(request.takenAt).toBe('2025-11-11T14:30:00')
    expect(request).not.toHaveProperty('takenAtOffsetMinutes')
    expect(request).not.toHaveProperty('takenAtOffsetSource')
  })
})
