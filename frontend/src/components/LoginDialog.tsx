import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Checkbox } from './ui/checkbox'
import { Eye, EyeOff } from 'lucide-react'
import { API_V1_URL } from '../config/api'
import { AppNetworkError } from '../native/appAuth'
import { loginWithProviderInApp, type SocialLoginProvider } from '../native/appSocialLogin'
import { useAuth } from '../contexts/AuthContext'
import { toast } from 'sonner'
import { ApiError } from '../utils/apiClient'
import { fetchJson } from '../utils/fetchJson'
import { isNativeApp } from '../utils/nativeApp'
import { getRateLimitInlineMessage } from '../utils/notifyIfRateLimited'
import { requestLogin } from '../utils/requestLogin'
import { getSocialLoginErrorMessage } from '../utils/socialLoginErrorMessage'
import { useCompleteLogin } from '../hooks/useCompleteLogin'
import { useRateLimitCooldown } from '../hooks/useRateLimitCooldown'
import OAuthButtons from './OAuthButtons'
import { trackRegistrationWallEvent } from '../utils/registrationWallAnalytics'

/**
 * LoginDialog コンポーネント
 * Spec#26: 認証機能のモーダルベース移行
 *
 * マップ画面を離れることなくログインを行えるダイアログ
 */

interface LoginDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowSignUp: () => void
  onShowPasswordReset: () => void
  /**
   * Spec#118: 登録壁から開かれた場合 true。
   * ログイン成功時に registration_wall_login_success イベントを送信する目印。
   */
  triggeredFromWall?: boolean
  /** Spec#163: アプリの SNS ログインで、すでにあるアカウントとの連携の確認が必要なとき */
  onLinkRequired?: (request: { token: string; provider: string }) => void
}

export function LoginDialog({
  open,
  onOpenChange,
  onShowSignUp,
  onShowPasswordReset,
  triggeredFromWall = false,
  onLinkRequired,
}: Readonly<LoginDialogProps>) {
  const { t, i18n } = useTranslation()
  const { login } = useAuth()
  const completeLogin = useCompleteLogin()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [isEmailNotVerified, setIsEmailNotVerified] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isResending, setIsResending] = useState(false)
  const [loginRateLimitError, setLoginRateLimitError] = useState<ApiError | null>(null)
  const [resendRateLimitError, setResendRateLimitError] = useState<ApiError | null>(null)
  const loginCooldown = useRateLimitCooldown(loginRateLimitError)
  const resendCooldown = useRateLimitCooldown(resendRateLimitError)
  const isSubmitBlocked = isLoading || loginCooldown.isOnCooldown

  // ダイアログを閉じたら入力内容と一時的な UI 状態をリセットする。
  // 「ログイン → ログアウト → 再度ログイン画面を開く」シナリオで前回の入力が残らないようにする。
  useEffect(() => {
    if (!open) {
      setEmail('')
      setPassword('')
      // Spec#5: 「ログイン状態を保持する」は開くたびに外れた状態から始める
      setRememberMe(false)
      setShowPassword(false)
      setError('')
      setIsEmailNotVerified(false)
      setIsLoading(false)
      setIsResending(false)
      setLoginRateLimitError(null)
      setResendRateLimitError(null)
    }
  }, [open])

  const handleSubmit = async () => {
    // Spec#163: 入力欄の Enter キーはボタンを通らないので、ここでも止める。重ねて送ると、最後に届いた答えでログインしてしまう
    if (isSubmitBlocked) return

    setError('')
    setIsEmailNotVerified(false)

    if (!email.trim() || !password.trim()) {
      setError(t('auth.enterBothFields'))
      return
    }

    setIsLoading(true)
    try {
      const data = await requestLogin({ email, password })
      login(
        {
          userId: data.user.id,
          email: data.user.email,
          username: data.user.username,
          role: (data.user.role || 'user') as unknown as number,
          // Spec#93: DB の言語設定で表示言語を上書きする（AuthContext.login が反映）
          language: data.user.language,
        },
        data.token,
        rememberMe
      )
      // Spec#118: 登録壁経由のログイン成功は別イベントとして計測
      if (triggeredFromWall) {
        trackRegistrationWallEvent('registration_wall_login_success')
      }
      toast(t('auth.loginSuccess'))
      onOpenChange(false)
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isRateLimited) {
          setLoginRateLimitError(err)
          setError(getRateLimitInlineMessage(err, t))
        } else if (err.status === 403) {
          const code = (err.responseData as { code?: string } | undefined)?.code
          if (code === 'EMAIL_NOT_VERIFIED') {
            setIsEmailNotVerified(true)
            setError(t('errors.EMAIL_NOT_VERIFIED'))
          } else if (code === 'ACCOUNT_SUSPENDED') {
            // Spec#54: 永久停止アカウント
            setError(t('auth.accountSuspended'))
          } else if (code === 'ADMIN_APP_LOGIN_NOT_ALLOWED') {
            // Spec#163: 管理者の権限を持つ更新用トークンをスマホに残さないため、アプリではログインできない
            setError(t('app.adminLoginNotAllowed'))
          } else {
            setError(t('auth.loginFailed'))
          }
        } else if (err.status === 401) {
          // Spec#72: 退会済みアカウントの場合はバックエンドのメッセージを表示
          const code = (err.responseData as { code?: string } | undefined)?.code
          setError(code ? t('errors.' + code) : t('errors.INVALID_CREDENTIALS'))
        } else {
          setError(t('errors.INVALID_CREDENTIALS'))
        }
      } else {
        setError(t(err instanceof AppNetworkError ? 'app.networkError' : 'auth.loginFailed'))
      }
    } finally {
      setIsLoading(false)
    }
  }

  /** Spec#163: アプリでの Google・LINE・Apple のログイン。途中で閉じたときは、何も出さない */
  const handleSocialLogin = async (provider: SocialLoginProvider) => {
    setError('')
    setIsEmailNotVerified(false)
    setIsLoading(true)
    try {
      const result = await loginWithProviderInApp(provider, i18n.language)
      if (result.status === 'cancelled') return
      if (result.status === 'loggedIn') {
        await completeLogin(result.accessToken, { showsLoginToast: true })
      } else {
        onLinkRequired?.({ token: result.linkConfirmationToken, provider: result.provider })
      }
      onOpenChange(false)
    } catch (err) {
      setError(getSocialLoginErrorMessage(err, t))
    } finally {
      setIsLoading(false)
    }
  }

  /**
   * 認証メール再送ハンドラー
   */
  const handleResendVerification = async () => {
    setIsResending(true)
    try {
      await fetchJson(`${API_V1_URL}/auth/resend-verification`, {
        method: 'POST',
        body: { email },
      })
      toast(t('auth.resendSuccess'))
    } catch (err) {
      if (err instanceof ApiError && err.isRateLimited) {
        setResendRateLimitError(err)
        toast(t('errors.RATE_LIMIT_EXCEEDED_SHORT', { seconds: err.retryAfterSeconds ?? 60 }))
      } else {
        toast(t('auth.resendFailed'))
      }
    } finally {
      setIsResending(false)
    }
  }

  const handleSignUpClick = () => {
    onOpenChange(false)
    onShowSignUp()
  }

  const handlePasswordResetClick = () => {
    onOpenChange(false)
    onShowPasswordReset()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh]" style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', maxHeight: '90dvh' }}>
        {/* Fixed header */}
        <div className="px-6 pt-6 pb-2 shrink-0">
          <DialogHeader>
            <DialogTitle>{t('auth.loginTitle')}</DialogTitle>
            <DialogDescription className="sr-only">
              {t('auth.loginDescription')}
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* Scrollable content */}
        <div className="overflow-y-auto flex-1 px-6 pb-6">
        <div className="space-y-5 mt-4">
          {/* Spec#81 Phase 8d: SNS ログインボタンを最上部に配置、次に <hr> 区切り線 */}
          {/* Spec#104: variant プロパティを削除（ラベル「〇〇で続ける」に統一） */}
          <OAuthButtons hideDivider={true} disabled={isLoading} onSelectInApp={handleSocialLogin} />
          {/* Spec#104: OAuth ボタン下に注記テキストを表示（同意の sign-in-wrap パターン） */}
          <p className="text-xs text-gray-500 text-center mt-2">
            {t('auth.oauth.consentNotice')}
          </p>
          <hr className="border-t border-gray-200 my-4" />

          {error && (
            <div role="alert" className="bg-red-50 border border-red-200 rounded-md p-3">
              <p className="text-sm text-red-600">{error}</p>
              {isEmailNotVerified && (
                <Button
                  variant="link"
                  className="p-0 h-auto text-sm mt-1"
                  onClick={handleResendVerification}
                  disabled={isResending || resendCooldown.isOnCooldown}
                  aria-live="polite"
                >
                  {resendCooldown.isOnCooldown
                    ? t('common.submitWithCooldown', { seconds: resendCooldown.remainingSeconds })
                    : isResending
                      ? t('auth.resendLoading')
                      : t('auth.resendVerification')}
                </Button>
              )}
            </div>
          )}

          {/* メールアドレス */}
          <div className="space-y-2">
            <Label htmlFor="login-email">{t('auth.email')}</Label>
            <Input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('auth.emailPlaceholder')}
              onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
            />
          </div>

          {/* パスワード */}
          <div className="space-y-2">
            <Label htmlFor="login-password">{t('auth.password')}</Label>
            <div className="relative">
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.passwordPlaceholder')}
                maxLength={20}
                onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
              />
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-0 top-0 h-full"
                onClick={() => setShowPassword(!showPassword)}
                type="button"
                aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </Button>
            </div>
          </div>

          {/* ログイン状態を保持（Spec#163: アプリはいつも保つので出さない） */}
          {!isNativeApp() && (
            <div className="flex items-center space-x-2">
              <Checkbox
                id="remember"
                checked={rememberMe}
                onCheckedChange={(checked) => setRememberMe(checked as boolean)}
              />
              <Label htmlFor="remember" className="cursor-pointer">
                {t('auth.keepLoggedIn')}
              </Label>
            </div>
          )}

          {/* パスワードを忘れた */}
          <div className="text-center">
            <Button
              variant="link"
              className="p-0 h-auto"
              onClick={handlePasswordResetClick}
            >
              {t('auth.forgotPassword')}
            </Button>
          </div>

          {/* ボタン */}
          <div className="pt-2.5">
            <Button
              className="w-full"
              onClick={handleSubmit}
              disabled={isSubmitBlocked}
              aria-live="polite"
            >
              {loginCooldown.isOnCooldown
                ? t('common.submitWithCooldown', { seconds: loginCooldown.remainingSeconds })
                : t('common.login')}
            </Button>
          </div>

          {/* アカウント作成へ */}
          <div className="text-center text-sm text-gray-600">
            {t('auth.noAccount')}
            <Button
              variant="link"
              className="p-0 h-auto ml-1"
              onClick={handleSignUpClick}
            >
              {t('common.signup')}
            </Button>
          </div>
        </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
