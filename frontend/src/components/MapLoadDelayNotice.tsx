import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAP_LOAD_NOTICE_DELAY_MS } from '../config/app'
import { AppNotice } from './AppNotice'
import { Button } from './ui/button'

/**
 * Spec#163: アプリの起動で、地図をなかなか読み込めないときのお知らせ。読み込みを待つ間だけ描画する。
 *
 * Wi-Fi につながっていてもインターネットに出られないとき（店の Wi-Fi でログインする前など）は、
 * 端末は「電波あり」と答えるので、起動時の確認（useStartupCheck）では見つけられない。そのため時間で判断する。
 */
export function MapLoadDelayNotice() {
  const { t } = useTranslation()
  const [isDelayed, setIsDelayed] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setIsDelayed(true), MAP_LOAD_NOTICE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])

  // 失敗した地図の読み込みは、待っても自分ではやり直さない。最低バージョンの確認なども含めて、最初からやり直す
  const handleRetry = () => globalThis.location.reload()

  if (!isDelayed) return null
  return (
    <AppNotice title={t('app.networkError')}>
      <Button variant="secondary" onClick={handleRetry}>{t('app.retry')}</Button>
    </AppNotice>
  )
}
