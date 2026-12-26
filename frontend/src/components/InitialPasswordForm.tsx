import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { LoginEmailField } from './LoginEmailField'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { useInitialPassword } from '../hooks/useInitialPassword'
import { useRecordingLossConfirm } from '../hooks/useRecordingLossConfirm'
import { PASSWORD_MAX_LENGTH, PASSWORD_REGEX } from '../utils/validation'

const CODE_REGEX = /^[0-9]{6}$/

interface InitialPasswordFormProps {
  loginEmail: string
  isAppleOnly: boolean
  onPasswordSet: () => void
}

/**
 * Spec#163（3.13）: メールに届いた確認コードと、新しいパスワードを入力するフォーム。
 */
export function InitialPasswordForm({
  loginEmail,
  isAppleOnly,
  onPasswordSet,
}: Readonly<InitialPasswordFormProps>) {
  const { t } = useTranslation()
  const { isSending, isSubmitting, sendCode, setInitialPassword } = useInitialPassword()
  const { confirmRecordingLoss, recordingLossDialog } = useRecordingLossConfirm()
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const codeInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    codeInputRef.current?.focus()
  }, [])

  const handleResend = async () => {
    if (!(await sendCode())) return
    // 送り直すと前のコードは使えなくなるため、入力済みの分を消す
    setCode('')
    codeInputRef.current?.focus()
    toast.success(t('settings.passwordCodeResent'))
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    // 全角の数字や、貼り付けたときの空白が混ざっていても受け付ける
    const normalizedCode = code.normalize('NFKC').trim()
    const inputErrorKey = findInputErrorKey(normalizedCode, password, confirmPassword)
    if (inputErrorKey) {
      toast.error(t(inputErrorKey))
      return
    }
    if (!(await confirmRecordingLoss())) return
    if (await setInitialPassword({ password, code: normalizedCode })) onPasswordSet()
  }

  const isBusy = isSending || isSubmitting

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <LoginEmailField loginEmail={loginEmail} />
      <div id="password-code-hint" className="space-y-2 text-sm text-gray-500">
        <p>{t('settings.passwordCodeSent')}</p>
        {isAppleOnly && <p>{t('settings.passwordCodeAppleRelay')}</p>}
      </div>
      <div>
        <Label htmlFor="password-code">{t('settings.passwordCode')}</Label>
        <Input
          ref={codeInputRef}
          id="password-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-describedby="password-code-hint"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          className="mt-2"
        />
      </div>
      <Button type="button" variant="outline" className="w-full" onClick={handleResend} disabled={isBusy}>
        {t(isSending ? 'settings.sendingPasswordCode' : 'settings.resendPasswordCode')}
      </Button>
      <div>
        <Label htmlFor="initial-password">{t('settings.newPassword')}</Label>
        <Input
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
      <Button type="submit" className="w-full" disabled={isBusy || !code || !password || !confirmPassword}>
        {t(isSubmitting ? 'settings.settingPassword' : 'settings.setPasswordButton')}
      </Button>
      {recordingLossDialog}
    </form>
  )
}

/** 入力の誤りを、表示する文言のキーで返す。誤りがなければ null。 */
function findInputErrorKey(code: string, password: string, confirmPassword: string): string | null {
  // 数字6桁でなければ必ず誤りなので、間違えた回数に数えられないよう、送る前に知らせる
  if (!CODE_REGEX.test(code)) return 'errors.PASSWORD_CODE_INVALID'
  if (password !== confirmPassword) return 'settings.passwordMismatch'
  if (!PASSWORD_REGEX.test(password)) return 'settings.passwordFormatError'
  return null
}
