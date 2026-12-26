import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { APP_STORE_URL, GOOGLE_PLAY_URL } from '../config/app'
import { useStartupCheck } from '../hooks/useStartupCheck'
import { getAppPlatform, isNativeApp } from '../utils/nativeApp'
import { AppNotice } from './AppNotice'
import { Button } from './ui/button'

interface AppStartupGateProps {
  children: ReactNode
}

/**
 * Spec#163: アプリの起動時に使ってよいかを確かめ、使えないときは理由の画面を出す。Web では何もしない。
 *
 * 確かめている間も中身を裏で用意する（起動を遅くしないため）。使い始めたあとにメンテナンスが始まったときは、
 * 入力した内容が消えないよう、中身を残して上に重ねる。
 */
export function AppStartupGate({ children }: Readonly<AppStartupGateProps>) {
  return isNativeApp() ? <NativeStartupGate>{children}</NativeStartupGate> : children
}

function NativeStartupGate({ children }: Readonly<AppStartupGateProps>) {
  const { t } = useTranslation()
  const { notice, hasStarted, isChecking, hasRetryFailed, handleRetry } = useStartupCheck()

  return (
    <>
      {(!notice || hasStarted) && children}
      {notice === 'updateRequired' && <UpdateRequiredNotice />}
      {notice === 'maintenance' && (
        <AppNotice title={t('app.maintenance.title')} description={t('app.maintenance.description')} shouldBlockBack>
          <Button variant="secondary" disabled={isChecking} onClick={handleRetry}>{t('app.retry')}</Button>
          {hasRetryFailed && <p role="alert" className="text-sm text-gray-300">{t('app.networkError')}</p>}
        </AppNotice>
      )}
      {notice === 'offline' && (
        <AppNotice title={t('app.networkError')}>
          <Button variant="secondary" disabled={isChecking} onClick={handleRetry}>{t('app.retry')}</Button>
        </AppNotice>
      )}
    </>
  )
}

function UpdateRequiredNotice() {
  const { t } = useTranslation()
  const store = getAppPlatform() === 'android'
    ? { url: GOOGLE_PLAY_URL, description: t('app.updateRequired.descriptionGooglePlay'), open: t('app.updateRequired.openGooglePlay') }
    : { url: APP_STORE_URL, description: t('app.updateRequired.description'), open: t('app.updateRequired.openStore') }

  return (
    <AppNotice title={t('app.updateRequired.title')} description={store.description} shouldBlockBack>
      {store.url && (
        <Button variant="secondary" asChild>
          <a href={store.url} target="_blank" rel="noopener noreferrer">{store.open}</a>
        </Button>
      )}
    </AppNotice>
  )
}
