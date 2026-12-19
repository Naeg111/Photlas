import { test, expect, Page } from '@playwright/test'
import {
  waitForSplash,
  clearStorage,
  initCookieConsent,
  openLoginDialog,
} from './helpers/auth'

/**
 * パスワードリセット機能 E2Eテスト
 *
 * テスト対象:
 * 1. パスワードリセットリクエストダイアログの表示と操作
 * 2. パスワードリセットリクエストのバリデーション
 * 3. パスワードリセットページの表示と操作
 * 4. パスワードリセットページのバリデーション
 *
 * 前提条件:
 * - テスト環境が稼働していること
 */

/**
 * パスワードリセットリクエストダイアログを開く
 */
async function openPasswordResetDialog(page: Page): Promise<void> {
  await openLoginDialog(page)
  await page.getByRole('button', { name: 'パスワードをお忘れですか？' }).click()
  await expect(page.getByRole('heading', { name: 'パスワードリセット' })).toBeVisible()
}

test.describe('パスワードリセット機能', () => {
  test.beforeEach(async ({ page }) => {
    await initCookieConsent(page)
    await page.goto('/')
    await waitForSplash(page)
    await clearStorage(page)
  })

  // ============================================================
  // パスワードリセットリクエストダイアログ
  // ============================================================

  test.describe('リセットリクエストダイアログ', () => {
    test('ログインダイアログからパスワードリセットダイアログが開く', async ({ page }) => {
      await openPasswordResetDialog(page)

      // ダイアログが表示される
      await expect(page.getByRole('heading', { name: 'パスワードリセット' })).toBeVisible()
      await expect(page.getByText('登録メールアドレスを入力してください。')).toBeVisible()
    })

    test('メールアドレスを入力して送信できる', async ({ page }) => {
      await openPasswordResetDialog(page)

      // メールアドレスを入力
      await page.getByLabel('メールアドレス').fill('test@example.com')

      // 送信ボタンをクリック
      await page.getByRole('button', { name: '送信', exact: true }).click()

      // 成功メッセージが表示される（ユーザー列挙攻撃防止のため、存在しないメールでも成功扱い）
      await expect(page.getByText('パスワード再設定用のメールを送信しました。受信トレイをご確認ください。')).toBeVisible({
        timeout: 10000,
      })
    })

    test('メールアドレスが未入力のあいだは送信できない', async ({ page }) => {
      await openPasswordResetDialog(page)

      // 未入力のあいだは「送信」ボタンが押せず、入力すると押せるようになる（Spec#6 5.）
      const submitButton = page.getByRole('button', { name: '送信', exact: true })
      await expect(submitButton).toBeDisabled()
      await page.getByLabel('メールアドレス').fill('test@example.com')
      await expect(submitButton).toBeEnabled()
    })

    test('不正なメールアドレス形式でエラーが表示される', async ({ page }) => {
      await openPasswordResetDialog(page)

      // 不正な形式を入力
      await page.getByLabel('メールアドレス').fill('invalid-email')
      await page.getByRole('button', { name: '送信', exact: true }).click()

      // エラーメッセージが表示され、送信は行われない（Spec#6 5.）
      await expect(page.getByText('メールアドレスの形式が正しくありません')).toBeVisible()
      await expect(page.getByText('パスワード再設定用のメールを送信しました')).toHaveCount(0)
    })

    test('閉じるボタンでダイアログを閉じられる', async ({ page }) => {
      await openPasswordResetDialog(page)

      // 右上の閉じるボタン（×）をクリック
      await page.getByRole('button', { name: 'Close' }).click()

      // ダイアログが閉じる
      await expect(page.getByRole('heading', { name: 'パスワードリセット' })).not.toBeVisible()
    })
  })

  // ============================================================
  // パスワードリセットページ
  // ============================================================

  test.describe('リセットページ', () => {
    test('トークンなしでアクセスすると無効なリンクメッセージが表示される', async ({ page }) => {
      await page.goto('/reset-password')

      await expect(page.getByText('無効なリンクです')).toBeVisible()
      await expect(page.getByText('パスワードリセットのリンクが無効です')).toBeVisible()
    })

    test('トークンなしのページからトップページに戻れる', async ({ page }) => {
      await page.goto('/reset-password')

      await expect(page.getByText('無効なリンクです')).toBeVisible()

      // トップページへのリンクをクリック
      await page.getByText('トップページへ').click()

      // トップページに遷移する
      await expect(page).toHaveURL('/')
    })

    test('トークン付きでアクセスするとリセットフォームが表示される', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')

      // リセットフォームが表示される
      await expect(page.getByRole('heading', { name: 'パスワードの再設定' })).toBeVisible()
      await expect(page.getByLabel('新しいパスワード', { exact: true })).toBeVisible()
      await expect(page.getByLabel('新しいパスワード（確認）')).toBeVisible()
      await expect(page.getByRole('button', { name: 'パスワードを再設定' })).toBeVisible()
    })

    test('パスワードが一致しない場合エラーが表示される', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')

      await page.getByLabel('新しいパスワード', { exact: true }).fill('NewPass123')
      await page.getByLabel('新しいパスワード（確認）').fill('DifferentPass456')

      await page.getByRole('button', { name: 'パスワードを再設定' }).click()

      await expect(page.getByText('パスワードが一致しません')).toBeVisible()
    })

    test('パスワードが8文字未満の場合エラーが表示される', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')

      await page.getByLabel('新しいパスワード', { exact: true }).fill('Short1A')
      await page.getByLabel('新しいパスワード（確認）').fill('Short1A')

      await page.getByRole('button', { name: 'パスワードを再設定' }).click()

      await expect(page.getByText('パスワードは8文字以上20文字以内で入力してください')).toBeVisible()
    })

    test('パスワードに大文字が含まれない場合エラーが表示される', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')
      await page.waitForTimeout(1000)

      await page.getByLabel('新しいパスワード', { exact: true }).fill('password1')
      await page.getByLabel('新しいパスワード（確認）').fill('password1')
      await page.getByRole('button', { name: 'パスワードを再設定' }).click()

      await expect(page.getByText(/大文字/)).toBeVisible({ timeout: 5000 })
    })

    test('パスワードに小文字が含まれない場合エラーが表示される', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')
      await page.waitForTimeout(1000)

      await page.getByLabel('新しいパスワード', { exact: true }).fill('PASSWORD1')
      await page.getByLabel('新しいパスワード（確認）').fill('PASSWORD1')
      await page.getByRole('button', { name: 'パスワードを再設定' }).click()

      await expect(page.getByText(/小文字/)).toBeVisible({ timeout: 5000 })
    })

    test('パスワードに数字が含まれない場合エラーが表示される', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')
      await page.waitForTimeout(1000)

      await page.getByLabel('新しいパスワード', { exact: true }).fill('Passwords')
      await page.getByLabel('新しいパスワード（確認）').fill('Passwords')
      await page.getByRole('button', { name: 'パスワードを再設定' }).click()

      await expect(page.getByText(/数字/)).toBeVisible({ timeout: 5000 })
    })

    test('パスワードは20文字までしか入力できない', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')

      // 新規登録と同じルール（Spec#6・#21: 8〜20文字）。入力欄は 21 文字目以降を受け付けない（signup.spec.ts と同じ）
      const longPassword = 'Abcdefghij1234567890k' // 21文字
      const passwordInput = page.getByLabel('新しいパスワード', { exact: true })
      const confirmInput = page.getByLabel('新しいパスワード（確認）')
      await passwordInput.fill(longPassword)
      await confirmInput.fill(longPassword)

      await expect(passwordInput).toHaveValue(longPassword.slice(0, 20))
      await expect(confirmInput).toHaveValue(longPassword.slice(0, 20))
    })

    test('パスワードの表示/非表示を切り替えられる', async ({ page }) => {
      await page.goto('/reset-password?token=test-token')

      const passwordInput = page.getByLabel('新しいパスワード', { exact: true })
      await passwordInput.fill('TestPass123')

      // 初期状態では非表示
      await expect(passwordInput).toHaveAttribute('type', 'password')

      // 表示ボタンをクリック
      await page.getByRole('button', { name: 'パスワードを表示' }).first().click()

      // 表示状態になる
      await expect(passwordInput).toHaveAttribute('type', 'text')
    })
  })
})
