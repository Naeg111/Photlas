import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AppLoginReturnPage from './AppLoginReturnPage'

const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Safari/604.1'

/** Spec#163: アプリのログインの戻り先を、ブラウザで開いてしまったときのページのテスト */
describe('AppLoginReturnPage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const renderPage = (query: string, userAgent = ANDROID) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    render(
      <MemoryRouter initialEntries={[`/app/auth/callback${query}`]}>
        <AppLoginReturnPage />
      </MemoryRouter>
    )
  }
  const queryButton = () => screen.queryByRole('link', { name: 'アプリで開く' })

  it('Spec#163 - アプリに戻るよう案内し、検索には載せない', () => {
    renderPage('?code=abc')

    expect(screen.getByRole('heading', { name: 'アプリに戻ってください' })).toBeInTheDocument()
    expect(screen.getByText('ログインの続きは、Photlas のアプリで行います。')).toBeInTheDocument()
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', expect.stringContaining('noindex'))
  })

  it.each([
    ['?code=abc', 'code=abc'],
    ['?error=USER_SUSPENDED', 'error=USER_SUSPENDED'],
    ['?code=a%23Intent%3Bpackage%3Devil%3Bend&next=x', 'code=a%23Intent%3Bpackage%3Devil%3Bend'],
  ])('Spec#163 - Android では、Photlas のアプリだけを開くボタンを出す（%s）', (query, passedQuery) => {
    renderPage(query)

    expect(queryButton()).toHaveAttribute(
      'href', `intent://photlas.jp/app/auth/callback?${passedQuery}#Intent;scheme=https;package=jp.photlas.app;end`
    )
  })

  it('Spec#163 - Android 用のリンクが使えない iPhone・パソコンでは、ボタンを出さない', () => {
    renderPage('?code=abc', IPHONE)

    expect(queryButton()).not.toBeInTheDocument()
  })

  it('Spec#163 - 続けられるものが URL にないときは、ボタンを出さない', () => {
    renderPage('')

    expect(queryButton()).not.toBeInTheDocument()
  })
})
