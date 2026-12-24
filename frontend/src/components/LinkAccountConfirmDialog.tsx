import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Button } from './ui/button'
import { API_V1_URL } from '../config/api'
import { AppNetworkError } from '../native/appAuth'
import { confirmLinkInApp } from '../native/appSocialLogin'
import { ApiError } from '../utils/apiClient'
import { fetchJson } from '../utils/fetchJson'
import { isNativeApp } from '../utils/nativeApp'
import { translateErrorCode } from '../utils/apiErrorMessage'

interface LinkAccountConfirmDialogProps {
  open: boolean
  /** OAuthCallbackPage 経由で渡される短命トークン（hex 64 文字） */
  linkConfirmationToken: string
  /** プロバイダ表示用（"GOOGLE" | "LINE" | "APPLE"） */
  provider: string
  onClose: () => void
  /** リンク成功時に JWT を親に渡す */
  onLinked: (token: string) => void
}

/**
 * Spec#81 Phase 5d - 既存アカウントとの OAuth 連携確認ダイアログ。
 *
 * OAuth ログイン時に email が既存のパスワードアカウントに一致した場合、
 * バックエンドが短命トークンを発行して `/oauth/callback#link_confirmation_token=...`
 * にリダイレクトする。本ダイアログでユーザーに確認を取り、「連携する」を選ぶと
 * `POST /api/v1/auth/oauth2/confirm-link` に token を送信して UserOAuthConnection を
 * 作成する。
 */
export default function LinkAccountConfirmDialog({
  open,
  linkConfirmationToken,
  provider,
  onClose,
  onLinked,
}: LinkAccountConfirmDialogProps) {
  const { t } = useTranslation()
  const [isLoading, setIsLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const handleLink = async () => {
    setErrorMessage('')
    setIsLoading(true)
    try {
      // Spec#163: アプリでは、更新用トークンを画面側に渡さないよう、ネイティブ側が通信する
      onLinked(await (isNativeApp() ? confirmLinkInApp : confirmLinkOnWeb)(linkConfirmationToken))
      onClose()
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(translateErrorCode(err.code, t, 'auth.errorOccurred'))
      } else {
        setErrorMessage(t(err instanceof AppNetworkError ? 'app.networkError' : 'auth.errorOccurred'))
      }
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-h-[90vh]"
        style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', maxHeight: '90dvh' }}
      >
        {/* Fixed header */}
        <div className="px-6 pt-6 pb-2 shrink-0">
          <DialogHeader>
            <DialogTitle>{t('auth.oauth.linkConfirm.title')}</DialogTitle>
            <DialogDescription className="sr-only">
              {t('auth.oauth.linkConfirm.description', { provider: formatProvider(provider) })}
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* Scrollable content */}
        <div className="overflow-y-auto flex-1 px-6 pb-6">
          <div className="mt-2">
            <p className="mb-6 text-black">
              {t('auth.oauth.linkConfirm.description', { provider: formatProvider(provider) })}
            </p>
            {errorMessage && (
              <p role="alert" className="text-sm text-red-600 mb-4">
                {errorMessage}
              </p>
            )}
            <DialogFooter className="flex gap-2 justify-end">
              <Button type="button" variant="outline" onClick={onClose} disabled={isLoading}>
                {t('auth.oauth.linkConfirm.cancel')}
              </Button>
              <Button type="button" onClick={handleLink} disabled={isLoading}>
                {t('auth.oauth.linkConfirm.link')}
              </Button>
            </DialogFooter>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

async function confirmLinkOnWeb(linkConfirmationToken: string): Promise<string> {
  const { token } = await fetchJson<{ token: string }>(`${API_V1_URL}/auth/oauth2/confirm-link`, {
    method: 'POST',
    body: { token: linkConfirmationToken },
  })
  return token
}

function formatProvider(code: string): string {
  switch (code) {
    case 'GOOGLE':
      return 'Google'
    case 'LINE':
      return 'LINE'
    case 'APPLE':
      return 'Apple'
    default:
      return code
  }
}
