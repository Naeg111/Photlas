import { Page, expect, test } from '@playwright/test'

/**
 * E2Eテスト用認証ヘルパー
 */

// テストで使用する定数
export const TEST_PASSWORD = 'TestPass123'
export const SPLASH_WAIT_MS = 3000
const TEST_API_KEY = 'e2e-test-api-key'

/**
 * バックエンドAPIのベースURLを取得
 * ステージング環境ではtest.photlas.jpのAPI、ローカルではlocalhost:8080を使用
 * 開いているページの URL ではなく Playwright の設定（baseURL）で決めるので、ページを開く前に呼んでもよい
 */
function getApiBaseUrl(): string {
  const baseURL = test.info().project.use.baseURL ?? ''
  if (baseURL.includes('test.photlas.jp')) {
    return 'https://test.photlas.jp/api/v1'
  }
  return 'http://localhost:8080/api/v1'
}

/**
 * ユニークなメールアドレスを生成
 * chromium と mobile-chrome が同じミリ秒に同じテストを動かしても重ならないよう、乱数も足す
 */
export function generateUniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`
}

/**
 * Cookie同意バナーが表示されないよう、ページ読み込み前に同意済み状態を設定
 * page.goto() の前に呼ぶこと
 */
export async function initCookieConsent(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('cookie_consent', 'accepted'))
}

/**
 * スプラッシュ画面の終了を待機
 *
 * Spec#156: スプラッシュはピン取得完了まで待つようになり、表示時間が
 * 最短 2 秒〜最長 10 秒（＋地図ロード遅延）の可変になった。固定待機だと
 * 取得が遅い環境で「スプラッシュ表示中にアサーションが走る」ため、
 * スプラッシュ要素の消滅をポーリングで待つ方式に変更する。
 */
export async function waitForSplash(page: Page): Promise<void> {
  await page
    .locator('[data-testid="splash-screen"]')
    .waitFor({ state: 'detached', timeout: 15000 })
    .catch(() => {
      // 万一検出できない場合でも従来相当の固定待機でフォールバック
      return page.waitForTimeout(SPLASH_WAIT_MS)
    })
}

/**
 * ログインダイアログを開く
 */
export async function openLoginDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'メニュー' }).click()
  await page.getByRole('button', { name: 'ログイン' }).click()
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
}

/** 新規登録ダイアログの見出し */
export const SIGN_UP_HEADING = 'アカウントを新規登録'

/**
 * 新規登録ダイアログを開く
 * Spec#104 でメニューの「新規アカウント作成」はなくなり、ログインダイアログの「新規登録」から開く。
 */
export async function openSignUpDialog(page: Page): Promise<void> {
  await openLoginDialog(page)
  await page.getByRole('button', { name: '新規登録' }).click()
  await expect(page.getByRole('heading', { name: SIGN_UP_HEADING })).toBeVisible()
}

/**
 * メニューから自分のプロフィールを開く（Spec#114: メニューの項目名は「プロフィール」）
 */
export async function openProfileDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'メニュー' }).click()
  await page.getByRole('button', { name: 'プロフィール', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'プロフィール' })).toBeVisible({ timeout: 5000 })
}

/**
 * ログイン中のユーザーの ID と表示名を取得する
 */
export async function getCurrentUser(page: Page): Promise<{ userId: number; username: string }> {
  return page.evaluate(async () => {
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token')
    const response = await fetch('/api/v1/users/me', { headers: { Authorization: `Bearer ${token}` } })
    if (!response.ok) throw new Error(`ユーザー情報を取得できません: ${response.status}`)
    const { userId, username } = await response.json()
    return { userId, username }
  })
}

/**
 * ログインを実行
 */
export async function performLogin(
  page: Page,
  email: string,
  password: string,
  rememberMe: boolean = true
): Promise<void> {
  await page.getByPlaceholder('example@photlas.com').fill(email)
  await page.getByPlaceholder('パスワードを入力').fill(password)
  if (rememberMe) {
    await page.getByLabel('ログイン状態を保持する').check()
    await page.waitForTimeout(100)
  }
  const loginButton = page.getByRole('button', { name: 'ログイン', exact: true })
  await expect(loginButton).toBeEnabled()
  await loginButton.click()
}

/**
 * 新規登録フォームの同意のチェックボックス（Spec#109: 利用規約・プライバシーポリシー・13 歳以上）
 */
export const SIGN_UP_CONSENT_CHECKBOXES = {
  terms: '#terms',
  privacy: '#privacy',
  age: '#age-confirmation',
} as const

/**
 * 新規登録フォームに入力し、同意のチェックボックスをすべて入れる（登録ボタンは押さない）
 */
export async function fillSignUpForm(
  page: Page,
  email: string,
  password: string,
  displayName: string = 'テストユーザー'
): Promise<void> {
  await page.getByPlaceholder('山田太郎、半角・全角12文字以内').fill(displayName)
  await page.getByPlaceholder('example@photlas.com').fill(email)
  await page.getByPlaceholder('例: Abcde123').fill(password)
  await page.getByPlaceholder('パスワードを再入力').fill(password)
  for (const selector of Object.values(SIGN_UP_CONSENT_CHECKBOXES)) {
    await page.locator(selector).check()
  }
}

/**
 * 新規登録を実行
 */
export async function performSignUp(
  page: Page,
  email: string,
  password: string,
  displayName: string = 'テストユーザー'
): Promise<void> {
  await fillSignUpForm(page, email, password, displayName)
  await page.getByRole('button', { name: '登録する' }).click()
}

/**
 * メール認証をバイパスする（テスト用内部APIを使用）
 */
export async function verifyEmailByApi(page: Page, email: string): Promise<void> {
  const apiBaseUrl = getApiBaseUrl()
  const response = await page.request.post(`${apiBaseUrl}/internal/test/verify-email`, {
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': TEST_API_KEY,
    },
    data: { email },
  })
  if (!response.ok()) {
    throw new Error(`メール認証バイパスに失敗: ${response.status()} ${await response.text()}`)
  }
}

/**
 * 認証済み状態を確認
 */
export async function expectAuthenticated(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'メニュー' }).click()
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible()
  await page.keyboard.press('Escape')
}

/**
 * 未認証状態を確認
 */
export async function expectUnauthenticated(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'メニュー' }).click()
  await expect(page.getByRole('button', { name: 'ログイン' })).toBeVisible()
  await page.keyboard.press('Escape')
}

/**
 * ログアウトを実行
 */
export async function performLogout(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'メニュー' }).click()
  await page.getByRole('button', { name: 'ログアウト' }).click()
}

/**
 * ローカルストレージとセッションストレージをクリア
 */
export async function clearStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    localStorage.clear()
    sessionStorage.clear()
    // Cookie同意バナーが表示されないよう、同意済み状態を設定
    localStorage.setItem('cookie_consent', 'accepted')
  })
}

/**
 * API で新規アカウントを作成する（規約・プライバシーポリシー・年齢確認に同意済み）
 *
 * 新規登録の画面そのものは signup.spec.ts で確かめる。ログイン済みの状態が欲しいだけのテストは、
 * 画面の変更（同意のチェックボックスや確認の手順など）に左右されないよう API で作る。
 */
export async function registerAccountByApi(page: Page, email: string): Promise<void> {
  const apiBaseUrl = getApiBaseUrl()
  // 表示名は 2〜12 文字。並列で動いても重ならないよう、時刻と乱数から 11 文字で作る
  const username = `e${Date.now().toString(36).slice(-6)}${Math.random().toString(36).slice(2, 6)}`
  const response = await page.request.post(`${apiBaseUrl}/auth/register`, {
    data: {
      username,
      email,
      password: TEST_PASSWORD,
      agreedToTerms: true,
      agreedToPrivacy: true,
      ageConfirmed: true,
    },
  })
  if (!response.ok()) {
    throw new Error(`アカウント作成に失敗: ${response.status()} ${await response.text()}`)
  }
}

/**
 * 新規アカウントを作成してログイン状態にする
 */
export async function createAccountAndLogin(
  page: Page,
  emailPrefix: string = 'e2e-test'
): Promise<string> {
  const email = generateUniqueEmail(emailPrefix)

  await registerAccountByApi(page, email)

  // メール認証をバイパス
  await verifyEmailByApi(page, email)

  // ログインを実行
  await openLoginDialog(page)
  await performLogin(page, email, TEST_PASSWORD)

  // 認証状態を確認
  await expect(page.getByText('ログインしました')).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(500)

  return email
}
