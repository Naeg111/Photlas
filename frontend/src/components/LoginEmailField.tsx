import { useTranslation } from 'react-i18next'
import { Input } from './ui/input'
import { Label } from './ui/label'

interface LoginEmailFieldProps {
  loginEmail: string
}

/**
 * Spec#163（3.13）: パスワードと組み合わせて使うメールアドレスの欄（変更はできない）。
 * Apple の転送用アドレスは本人が覚えていないため、画面に出す。
 */
export function LoginEmailField({ loginEmail }: Readonly<LoginEmailFieldProps>) {
  const { t } = useTranslation()

  return (
    <div>
      <Label htmlFor="initial-password-email">{t('auth.oauth.loginEmail')}</Label>
      <Input
        id="initial-password-email"
        type="email"
        autoComplete="username"
        value={loginEmail}
        readOnly
        className="mt-2"
      />
    </div>
  )
}
