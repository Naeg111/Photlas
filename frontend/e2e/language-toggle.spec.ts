import { test, expect, Page } from '@playwright/test'
import { initCookieConsent, waitForSplash } from './helpers/auth'

/**
 * 利用規約・プライバシーポリシーの表示言語テスト（Spec#93）
 *
 * Spec#93 で、規約・ポリシーの画面にあった言語の切り替えスイッチはなくなり、
 * メニューの言語スイッチで選んだ言語で表示されるようになった。
 */

/** メニューの言語スイッチで言語を選ぶ（メニューは開いたまま） */
async function selectLanguage(page: Page, label: '日' | 'EN'): Promise<void> {
  await page.getByRole('button', { name: label, exact: true }).click()
}

/** 規約・ポリシーそれぞれの、表示を確かめる見出し（第 1 条） */
const DOCUMENTS = [
  {
    name: '利用規約',
    menuItem: { ja: '利用規約', en: 'Terms of Service' },
    firstArticle: { ja: '第1条（適用）', en: 'Article 1 (Application)' },
  },
  {
    name: 'プライバシーポリシー',
    menuItem: { ja: 'プライバシーポリシー', en: 'Privacy Policy' },
    firstArticle: { ja: '第1条（基本方針）', en: 'Article 1 (Basic Policy)' },
  },
] as const

for (const document of DOCUMENTS) {
  test.describe(`${document.name}の表示言語`, () => {
    /** メニューから開く。メニューの項目名も、表示言語で変わる */
    async function openDocument(page: Page, language: 'ja' | 'en'): Promise<void> {
      await page.getByRole('button', { name: document.menuItem[language], exact: true }).click()
      await expect(page.getByRole('heading', { name: document.menuItem[language], exact: true })).toBeVisible({
        timeout: 10000,
      })
    }

    test.beforeEach(async ({ page }) => {
      await initCookieConsent(page)
      await page.goto('/')
      await waitForSplash(page)
      await page.getByRole('button', { name: 'メニュー' }).click()
    })

    test('初期表示は日本語である', async ({ page }) => {
      await openDocument(page, 'ja')

      await expect(page.getByText(document.firstArticle.ja)).toBeVisible()
    })

    test('Spec#93 - 画面に言語の切り替えスイッチはない', async ({ page }) => {
      await openDocument(page, 'ja')

      await expect(page.getByRole('dialog').getByRole('switch')).toHaveCount(0)
    })

    test('Spec#93 - メニューで英語を選ぶと、英語版が表示される', async ({ page }) => {
      await selectLanguage(page, 'EN')
      await openDocument(page, 'en')

      await expect(page.getByText(document.firstArticle.en)).toBeVisible()
      await expect(page.getByText(document.firstArticle.ja)).toHaveCount(0)
    })

    test('Spec#93 - メニューで日本語に戻すと、日本語版に戻る', async ({ page }) => {
      await selectLanguage(page, 'EN')
      await selectLanguage(page, '日')
      await openDocument(page, 'ja')

      await expect(page.getByText(document.firstArticle.ja)).toBeVisible()
      await expect(page.getByText(document.firstArticle.en)).toHaveCount(0)
    })
  })
}
