import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { useRobotsNoindex } from '../hooks/useRobotsNoindex'
import { WEB_ORIGIN } from '../utils/webPageUrl'

/** URL から受け取って、アプリに渡すもの。どちらか1つだけが付く */
const PASSED_PARAMS = ['code', 'error'] as const

/**
 * Spec#163: アプリのログインの戻り先（/app/auth/callback）を、ブラウザで開いてしまったときのページ。
 *
 * このページではコードを使わない。コードは、ログインを始めたアプリだけが持つ値と組にしないと使えない。
 */
export default function AppLoginReturnPage() {
  useRobotsNoindex()
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const appUrl = buildAndroidAppUrl(searchParams)

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-black px-8 text-center text-white">
      <h1 className="text-lg font-semibold">{t('app.loginReturn.title')}</h1>
      <p className="text-sm break-keep text-gray-300">{t('app.loginReturn.description')}</p>
      {appUrl && (
        <Button variant="secondary" asChild>
          <a href={appUrl}>{t('app.loginReturn.open')}</a>
        </Button>
      )}
    </main>
  )
}

/**
 * Photlas のアプリだけを開く、Android 用のリンク（intent:）を作る。
 * iPhone やパソコンでは使えないリンクなので、Android 以外では null を返す。
 */
function buildAndroidAppUrl(searchParams: URLSearchParams): string | null {
  if (!/Android/i.test(navigator.userAgent)) return null
  const name = PASSED_PARAMS.find((param) => searchParams.get(param))
  if (!name) return null

  const query = `${name}=${encodeURIComponent(searchParams.get(name) ?? '')}`
  return `intent://${new URL(WEB_ORIGIN).host}/app/auth/callback?${query}#Intent;scheme=https;package=jp.photlas.app;end`
}
