import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { InitialPasswordForm } from './InitialPasswordForm'
import { LoginEmailField } from './LoginEmailField'
import { Button } from './ui/button'
import { useInitialPassword } from '../hooks/useInitialPassword'

interface InitialPasswordSectionProps {
  loginEmail: string
  isAppleOnly: boolean
  /** 開いたときに、この欄まで動かして最初のボタンを選んだ状態にするか */
  shouldFocus: boolean
  onPasswordSet: () => void
}

/**
 * Spec#163（3.13）: Google・LINE・Apple だけで登録した人が、初めてパスワードを設定する欄。
 * 本人か確かめるため、先に確認コードをメールで送り、そのあとでパスワードを入力してもらう。
 */
export function InitialPasswordSection({
  loginEmail,
  isAppleOnly,
  shouldFocus,
  onPasswordSet,
}: Readonly<InitialPasswordSectionProps>) {
  const { t } = useTranslation()
  const { isSending, sendCode } = useInitialPassword()
  const [isCodeSent, setIsCodeSent] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const sendButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!shouldFocus) return
    sectionRef.current?.scrollIntoView({ block: 'start' })
    sendButtonRef.current?.focus({ preventScroll: true })
  }, [shouldFocus])

  const handleSendCode = async () => {
    if (await sendCode()) setIsCodeSent(true)
  }

  return (
    <section ref={sectionRef} className="space-y-4">
      <h3 className="font-medium">{t('settings.setPassword')}</h3>
      <p className="text-sm text-gray-500">{t('settings.setPasswordDescription')}</p>
      {isAppleOnly && (
        <p className="text-sm text-gray-500">{t('auth.oauth.appleOnlyPasswordNote')}</p>
      )}
      {isCodeSent ? (
        <InitialPasswordForm
          loginEmail={loginEmail}
          isAppleOnly={isAppleOnly}
          onPasswordSet={onPasswordSet}
        />
      ) : (
        <>
          <LoginEmailField loginEmail={loginEmail} />
          <p className="text-sm text-gray-500">{t('settings.passwordCodeNotice')}</p>
          <Button ref={sendButtonRef} type="button" className="w-full" onClick={handleSendCode} disabled={isSending}>
            {t(isSending ? 'settings.sendingPasswordCode' : 'settings.sendPasswordCode')}
          </Button>
        </>
      )}
    </section>
  )
}
