import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { API_V1_URL } from '../config/api'
import { ApiError } from '../utils/apiClient'
import { translateErrorCode } from '../utils/apiErrorMessage'
import { fetchJson } from '../utils/fetchJson'
import { notifyIfRateLimited } from '../utils/notifyIfRateLimited'
import { PASSWORD_MAX_LENGTH, PASSWORD_REGEX } from '../utils/validation'

interface InitialPasswordSectionProps {
  /** パスワードと組み合わせて使うメールアドレス。Apple の転送用アドレスは本人が覚えていないため、画面に出す */
  loginEmail: string
  isAppleOnly: boolean
  /** 開いたときに、この欄まで動かして入力欄を選んだ状態にするか */
  shouldFocus: boolean
  onPasswordSet: () => void
}

/**
 * Spec#163（3.13）: Google・LINE・Apple だけで登録した人が、初めてパスワードを設定する欄。
 */
export function InitialPasswordSection({
  loginEmail,
  isAppleOnly,
  shouldFocus,
  onPasswordSet,
}: Readonly<InitialPasswordSectionProps>) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const sectionRef = useRef<HTMLFormElement>(null)
  const passwordInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!shouldFocus) return
    sectionRef.current?.scrollIntoView({ block: 'start' })
    passwordInputRef.current?.focus({ preventScroll: true })
  }, [shouldFocus])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const inputErrorKey = findInputErrorKey(password, confirmPassword)
    if (inputErrorKey) {
      toast.error(t(inputErrorKey))
      return
    }

    setIsSubmitting(true)
    try {
      await fetchJson(`${API_V1_URL}/auth/oauth2/set-password`, {
        method: 'POST',
        requireAuth: true,
        body: { password },
      })
      onPasswordSet()
    } catch (error) {
      if (notifyIfRateLimited(error, t)) return
      const code = error instanceof ApiError ? error.code : undefined
      toast.error(translateErrorCode(code, t, 'settings.setPasswordFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form ref={sectionRef} className="space-y-4" onSubmit={handleSubmit}>
      <h3 className="font-medium">{t('settings.setPassword')}</h3>
      <p className="text-sm text-gray-500">{t('settings.setPasswordDescription')}</p>
      {isAppleOnly && (
        <p className="text-sm text-gray-500">{t('auth.oauth.appleOnlyPasswordNote')}</p>
      )}
      <div>
        <Label htmlFor="login-email">{t('auth.oauth.loginEmail')}</Label>
        <Input
          id="login-email"
          type="email"
          autoComplete="username"
          value={loginEmail}
          readOnly
          className="mt-2"
        />
      </div>
      <div>
        <Label htmlFor="initial-password">{t('settings.newPassword')}</Label>
        <Input
          ref={passwordInputRef}
          id="initial-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          maxLength={PASSWORD_MAX_LENGTH}
          className="mt-2"
        />
      </div>
      <div>
        <Label htmlFor="initial-password-confirm">{t('settings.newPasswordConfirm')}</Label>
        <Input
          id="initial-password-confirm"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          maxLength={PASSWORD_MAX_LENGTH}
          className="mt-2"
        />
      </div>
      <p className="text-sm text-gray-500">{t('settings.setPasswordNotice')}</p>
      <Button type="submit" className="w-full" disabled={isSubmitting || !password || !confirmPassword}>
        {t(isSubmitting ? 'settings.settingPassword' : 'settings.setPasswordButton')}
      </Button>
    </form>
  )
}

/** 入力の誤りを、表示する文言のキーで返す。誤りがなければ null。 */
function findInputErrorKey(password: string, confirmPassword: string): string | null {
  if (password !== confirmPassword) return 'settings.passwordMismatch'
  if (!PASSWORD_REGEX.test(password)) return 'settings.passwordFormatError'
  return null
}
