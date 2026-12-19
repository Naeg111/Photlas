import { test, expect } from '@playwright/test'
import { initCookieConsent, openLoginDialog, openSignUpDialog, SIGN_UP_HEADING, waitForSplash } from './helpers/auth'

/**
 * 認証テスト
 * ログイン・新規登録のフォーム操作を確認
 */
test.describe('Authentication Tests', () => {
  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
  })

  test.describe('ログインフォーム', () => {
    test.beforeEach(async ({ page }) => {
      await openLoginDialog(page)
    })

    test('ログインフォームが表示される', async ({ page }) => {
      // メールアドレス入力欄が表示されることを確認
      await expect(page.getByPlaceholder('example@photlas.com')).toBeVisible()
      // パスワード入力欄が表示されることを確認
      await expect(page.getByPlaceholder('パスワードを入力')).toBeVisible()
    })

    test('メールアドレスとパスワードを入力できる', async ({ page }) => {
      await page.getByPlaceholder('example@photlas.com').fill('test@example.com')
      await page.getByPlaceholder('パスワードを入力').fill('Password123')

      // 入力値が反映されていることを確認
      await expect(page.getByPlaceholder('example@photlas.com')).toHaveValue('test@example.com')
      await expect(page.getByPlaceholder('パスワードを入力')).toHaveValue('Password123')
    })

    test('パスワードの表示/非表示を切り替えられる', async ({ page }) => {
      const passwordInput = page.getByPlaceholder('パスワードを入力')
      await passwordInput.fill('Password123')

      // 初期状態ではパスワードが非表示（type="password"）
      await expect(passwordInput).toHaveAttribute('type', 'password')

      // 表示ボタンをクリック
      await page.getByRole('button', { name: 'パスワードを表示' }).click()

      // パスワードが表示される（type="text"）
      await expect(passwordInput).toHaveAttribute('type', 'text')
    })

    test('「ログイン状態を保持する」チェックボックスが機能する', async ({ page }) => {
      const checkbox = page.getByRole('checkbox', { name: 'ログイン状態を保持する' })

      // 初期状態ではチェックされていない
      await expect(checkbox).not.toBeChecked()

      // クリックしてチェック
      await checkbox.click()
      await expect(checkbox).toBeChecked()
    })

    test('新規登録リンクから新規登録ダイアログに遷移できる', async ({ page }) => {
      // ダイアログ内の新規登録リンクをクリック
      await page.getByRole('button', { name: '新規登録' }).click()

      // 新規登録ダイアログが表示されることを確認
      await expect(page.getByRole('heading', { name: SIGN_UP_HEADING })).toBeVisible()
    })
  })

  test.describe('新規登録フォーム', () => {
    test.beforeEach(async ({ page }) => {
      // Spec#104: メニューの「新規アカウント作成」はなくなり、ログインダイアログの「新規登録」から開く
      await openSignUpDialog(page)
    })

    test('新規登録フォームが表示される', async ({ page }) => {
      // 表示名入力欄が表示されることを確認
      await expect(page.getByPlaceholder('山田太郎、半角・全角12文字以内')).toBeVisible()
      // メールアドレス入力欄が表示されることを確認
      await expect(page.getByPlaceholder('example@photlas.com')).toBeVisible()
      // パスワード入力欄が表示されることを確認
      await expect(page.getByPlaceholder('例: Abcde123')).toBeVisible()
    })

    test('フォームに入力できる', async ({ page }) => {
      await page.getByPlaceholder('山田太郎、半角・全角12文字以内').fill('テストユーザー')
      await page.getByPlaceholder('example@photlas.com').fill('test@example.com')

      // 入力値が反映されていることを確認
      await expect(page.getByPlaceholder('山田太郎、半角・全角12文字以内')).toHaveValue('テストユーザー')
      await expect(page.getByPlaceholder('example@photlas.com')).toHaveValue('test@example.com')
    })

    test('ログインへのリンクからログインダイアログに遷移できる', async ({ page }) => {
      // ダイアログ内のログインへのリンク（「Google、LINEアカウントで登録される方は こちら」）をクリック
      await page.getByRole('button', { name: 'こちら', exact: true }).click()

      // ログインダイアログが表示され、新規登録ダイアログは閉じる
      await expect(page.getByRole('heading', { name: 'ログイン', exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: SIGN_UP_HEADING })).not.toBeVisible()
    })
  })
})
