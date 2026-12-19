import { test, expect } from '@playwright/test'
import {
  waitForSplash,
  createAccountAndLogin,
  clearStorage,
  initCookieConsent,
  TEST_PASSWORD,
  generateUniqueEmail,
  openLoginDialog,
  performLogin,
  expectAuthenticated,
} from './helpers/auth'

/**
 * アカウント設定 E2Eテスト
 *
 * テスト対象:
 * 1. アカウント設定ダイアログの表示
 * 2. メールアドレス変更
 * 3. パスワード変更
 * 4. パスワード変更バリデーション
 * 5. アカウント削除と、ログインによる復旧（Spec#92）
 *
 * 前提条件:
 * - テスト環境が稼働していること
 */

test.describe('アカウント設定', () => {
  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
    await clearStorage(page)
  })

  test('アカウント設定ダイアログが開く', async ({ page }) => {
    await createAccountAndLogin(page, 'settings-open')

    // メニュー → アカウント設定
    await page.getByRole('button', { name: 'メニュー' }).click()
    await page.getByText('アカウント設定').click()

    // ダイアログが表示される
    await expect(page.getByRole('heading', { name: 'アカウント設定' })).toBeVisible({ timeout: 5000 })

    // 各セクションが表示される
    await expect(page.getByText('メールアドレスの変更')).toBeVisible()
    await expect(page.getByText('パスワードの変更')).toBeVisible()
    await expect(page.getByText('アカウント削除')).toBeVisible()
  })

  test('メールアドレスを変更できる', async ({ page }) => {
    const email = await createAccountAndLogin(page, 'settings-email')
    const newEmail = generateUniqueEmail('settings-new-email')

    // メニュー → アカウント設定
    await page.getByRole('button', { name: 'メニュー' }).click()
    await page.getByText('アカウント設定').click()
    await expect(page.getByRole('heading', { name: 'アカウント設定' })).toBeVisible({ timeout: 5000 })

    // 新しいメールアドレスとパスワードを入力
    await page.getByLabel('新しいメールアドレス').fill(newEmail)
    await page.locator('#email-password').fill(TEST_PASSWORD)

    // 変更ボタンをクリック
    await page.getByRole('button', { name: 'メールアドレスを変更' }).click()

    // Spec#86: すぐには変わらず、新しいメールアドレスに確認メールが送られる
    await expect(page.getByText('確認メールを送信しました')).toBeVisible({ timeout: 10000 })
    await expect(page.getByLabel('現在のメールアドレス')).toHaveValue(email)
  })

  test('パスワードを変更できる', async ({ page }) => {
    await createAccountAndLogin(page, 'settings-pw')
    const newPassword = 'NewPass456'

    // メニュー → アカウント設定
    await page.getByRole('button', { name: 'メニュー' }).click()
    await page.getByText('アカウント設定').click()
    await expect(page.getByRole('heading', { name: 'アカウント設定' })).toBeVisible({ timeout: 5000 })

    // 現在のパスワードと新しいパスワードを入力
    await page.getByLabel('現在のパスワード').fill(TEST_PASSWORD)
    await page.getByLabel('新しいパスワード', { exact: true }).fill(newPassword)
    await page.getByLabel('新しいパスワード（確認）').fill(newPassword)

    // 変更ボタンをクリック
    await page.getByRole('button', { name: 'パスワードを変更' }).click()

    // 成功トーストを確認
    await expect(page.getByText('パスワードを変更しました')).toBeVisible({ timeout: 10000 })
  })

  test('パスワード変更: 不一致の場合エラーが表示される', async ({ page }) => {
    await createAccountAndLogin(page, 'settings-pw-err')

    // メニュー → アカウント設定
    await page.getByRole('button', { name: 'メニュー' }).click()
    await page.getByText('アカウント設定').click()
    await expect(page.getByRole('heading', { name: 'アカウント設定' })).toBeVisible({ timeout: 5000 })

    // 現在のパスワードと不一致の新パスワードを入力
    await page.getByLabel('現在のパスワード').fill(TEST_PASSWORD)
    await page.getByLabel('新しいパスワード', { exact: true }).fill('NewPass456')
    await page.getByLabel('新しいパスワード（確認）').fill('DifferentPass789')

    // 変更ボタンをクリック
    await page.getByRole('button', { name: 'パスワードを変更' }).click()

    // エラーメッセージを確認
    await expect(page.getByText('新しいパスワードが一致しません')).toBeVisible({ timeout: 5000 })
  })

  test('アカウントを削除でき（ソフトデリート）、ログインすると復旧する', async ({ page }) => {
    test.setTimeout(180000)
    const email = await createAccountAndLogin(page, 'settings-delete')

    // メニュー → アカウント設定
    await page.getByRole('button', { name: 'メニュー' }).click()
    await page.getByText('アカウント設定').click()
    await expect(page.getByRole('heading', { name: 'アカウント設定' })).toBeVisible({ timeout: 5000 })

    // アカウント削除ボタンをクリック
    await page.getByRole('button', { name: 'アカウントを削除' }).click()

    // 確認ダイアログが表示される
    await expect(page.getByText('本当に削除しますか？')).toBeVisible({ timeout: 5000 })

    // パスワードを入力
    await page.getByLabel('パスワードを入力して確認').fill(TEST_PASSWORD)

    // 確認ボタンをクリック
    await page.getByRole('button', { name: '削除する' }).click()

    // Spec#72: 退会完了メッセージが表示される
    await expect(page.getByText('アカウントの削除を受け付けました')).toBeVisible({ timeout: 40000 })
    await expect(page.getByText('90日後にすべてのデータが完全に削除されます')).toBeVisible()

    // 「閉じる」ボタンをクリックしてログアウト
    await page.getByRole('button', { name: '閉じる' }).click()

    // 認証状態更新とナビゲーションの完了を待機
    await page.waitForTimeout(2000)

    // ホーム画面に遷移し、未認証状態になる
    await page.getByRole('button', { name: 'メニュー' }).click()
    await expect(page.getByRole('button', { name: 'ログイン' })).toBeVisible({ timeout: 5000 })

    // 削除したアカウントでログインする
    await page.keyboard.press('Escape')
    await openLoginDialog(page)
    await performLogin(page, email, TEST_PASSWORD)

    // Spec#92: 保持期間（90日）のうちに正しいパスワードでログインすると、アカウントが復旧してログインできる
    // （「ログインしました」のお知らせは、最初のログインのものが残っていることがあるので、ダイアログが閉じることで確かめる）
    await expect(page.getByRole('dialog', { name: 'ログイン' })).toBeHidden({ timeout: 10000 })
    await expectAuthenticated(page)
  })
})
