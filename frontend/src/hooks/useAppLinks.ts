import { App as CapacitorApp } from '@capacitor/app'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '../contexts/AuthContext'
import { finishLoginInApp } from '../native/appSocialLogin'
import { parseAppLink } from '../utils/appLink'
import { isNativeApp } from '../utils/nativeApp'
import { getSocialLoginErrorMessage } from '../utils/socialLoginErrorMessage'
import { useCompleteLogin } from './useCompleteLogin'
import { useLatest } from './useLatest'
import { leaveScreen } from './useLeaveGuard'

/**
 * Spec#163: 共有リンク・メールのリンクなどからアプリが開かれたときに、アプリの中の同じ画面を開く。
 *
 * アプリが閉じていたときのリンクも、受け取り始めたあとに届く（Capacitor が取っておく）。
 * 起動した直後は、前のログインを確かめ終わってから受け取る。先に開くと、ログインが要る画面が使えないため。
 */
export function useAppLinks(): void {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isRestoring } = useAuth()
  const completeLogin = useCompleteLogin()

  const finishLogin = async (url: string) => {
    try {
      const result = await finishLoginInApp(url)
      if (result?.status === 'loggedIn') await completeLogin(result.accessToken, { showsLoginToast: true })
      if (result?.status === 'linkRequired') {
        const { linkConfirmationToken, provider } = result
        navigate('/', { replace: true, state: { linkConfirmationToken, provider } })
      }
    } catch (error) {
      toast.error(getSocialLoginErrorMessage(error, t))
    }
  }

  const latestOpenUrl = useLatest((url: string) => {
    const link = parseAppLink(url)
    if (link?.kind === 'loginCallback') void finishLogin(link.url)
    if (link?.kind === 'page') leaveScreen(() => navigate(link.path))
  })

  useEffect(() => {
    if (!isNativeApp() || isRestoring) return
    const listener = CapacitorApp.addListener('appUrlOpen', ({ url }) => latestOpenUrl.current(url))
    return () => { void listener.then(({ remove }) => remove()) }
  }, [isRestoring, latestOpenUrl])
}
