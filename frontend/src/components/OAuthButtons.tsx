import { useTranslation } from 'react-i18next'
import { Button } from './ui/button'
import { API_BASE_URL } from '../config/api'
import i18n from '../i18n'
import type { SocialLoginProvider } from '../native/appSocialLogin'
import { getAppPlatform, isNativeApp } from '../utils/nativeApp'
import { isOAuthEnabled } from '../utils/oauthEnabled'
import { AppleIcon } from './icons/AppleIcon'
import { GoogleIcon } from './icons/GoogleIcon'
import { LineIcon } from './icons/LineIcon'

/**
 * Spec#81 Phase 5b - Google / LINE 認証ボタン。
 * Spec#163: iOS アプリでは Apple も出す。アプリではページを移らず、選んだ相手を {@code onSelectInApp} で知らせる。
 * Spec#104 で variant プロパティを削除し、ラベルを「〇〇で続ける」に統一。
 *
 * <p>Phase 8a (Q4) 以降の仕様（継続）:
 * - {@code enabled=false}（OAuth 環境無効）でもボタンは表示し、{@code disabled} 状態にする。
 * - {@code disabled=true} でも両ボタンを非活性にし、クリック時の遷移を抑止する。
 * - {@code hideDivider=true} で「または」区切り線を描画しない（LoginDialog 等、
 *   外側で {@code <hr>} 等を使う場合用）。
 *
 * <p>最終的な非活性判定: {@code disabled || !(enabled ?? isOAuthEnabled())}。
 */
interface OAuthButtonsProps {
  /** テスト・上書き用。省略時は {@code import.meta.env.VITE_OAUTH_ENABLED} を参照 */
  enabled?: boolean
  /** クリック不可にするが表示は維持（利用規約未チェック等）。 */
  disabled?: boolean
  /** true で「または」区切り線を描画しない。LoginDialog は外側で {@code <hr>} を使う。 */
  hideDivider?: boolean
  /** 外側コンテナに追加するクラス（呼び出し側で下マージン等を調整する用） */
  className?: string
  /** アプリで、ログインの相手を選んだとき */
  onSelectInApp?: (provider: SocialLoginProvider) => void
}

export default function OAuthButtons({
  enabled,
  disabled = false,
  hideDivider = false,
  className,
  onSelectInApp,
}: OAuthButtonsProps) {
  const { t } = useTranslation()
  const oauthEnabled = enabled ?? isOAuthEnabled()
  const effectiveDisabled = disabled || !oauthEnabled

  const handleClick = (provider: SocialLoginProvider) => {
    if (effectiveDisabled) return
    if (isNativeApp()) {
      onSelectInApp?.(provider)
      return
    }
    const lang = i18n.language || 'ja'
    const base = API_BASE_URL || ''
    window.location.href = `${base}/api/v1/auth/oauth2/authorization/${provider}?lang=${encodeURIComponent(lang)}`
  }

  const appleLabel = t('auth.oauth.continueWithApple')
  const googleLabel = t('auth.oauth.continueWithGoogle')
  const lineLabel = t('auth.oauth.continueWithLine')

  return (
    <div className={className ? `space-y-2 ${className}` : 'space-y-2'}>
      {!hideDivider && (
        <div className="flex items-center gap-3 my-2">
          <div className="flex-1 h-px bg-gray-200" />
          <span className="text-xs text-gray-500">{t('auth.oauth.dividerOr')}</span>
          <div className="flex-1 h-px bg-gray-200" />
        </div>
      )}
      {isNativeApp() && getAppPlatform() === 'ios' && (
        <Button
          type="button"
          variant="outline"
          className="w-full h-11 gap-3 bg-black hover:bg-black/90 text-white hover:text-white border-transparent disabled:bg-gray-200 disabled:text-gray-500"
          onClick={() => handleClick('apple')}
          disabled={effectiveDisabled}
          aria-label={appleLabel}
        >
          <AppleIcon className="size-5 shrink-0" />
          {appleLabel}
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        className="w-full h-11 gap-3"
        onClick={() => handleClick('google')}
        disabled={effectiveDisabled}
        aria-label={googleLabel}
      >
        <GoogleIcon className="size-5 shrink-0" />
        {googleLabel}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="w-full h-11 gap-3 bg-[#06C755] hover:bg-[#05b34b] text-white border-transparent disabled:bg-gray-200 disabled:text-gray-500"
        onClick={() => handleClick('line')}
        disabled={effectiveDisabled}
        aria-label={lineLabel}
      >
        <LineIcon className="size-5 shrink-0" />
        {lineLabel}
      </Button>
    </div>
  )
}
