import { useTranslation } from 'react-i18next'
import { Button } from './ui/button'
import { API_BASE_URL } from '../config/api'
import i18n from '../i18n'
import { isNativeApp } from '../utils/nativeApp'
import { GoogleIcon } from './icons/GoogleIcon'
import { LineIcon } from './icons/LineIcon'

/**
 * Spec#81 Phase 5b - Google / LINE 認証ボタン。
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
}

export default function OAuthButtons({
  enabled,
  disabled = false,
  hideDivider = false,
  className,
}: OAuthButtonsProps) {
  const { t } = useTranslation()
  const oauthEnabled = enabled ?? isOAuthEnabled()
  const effectiveDisabled = disabled || !oauthEnabled

  const handleClick = (provider: 'google' | 'line') => {
    if (effectiveDisabled) return
    const lang = i18n.language || 'ja'
    const base = API_BASE_URL || ''
    window.location.href = `${base}/api/v1/auth/oauth2/authorization/${provider}?lang=${encodeURIComponent(lang)}`
  }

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

function isOAuthEnabled(): boolean {
  // Spec#163: アプリ用の SNS ログイン（OS のログイン画面）は PR 5 で作る。それまでは押せないようにする
  if (isNativeApp()) return false
  // Vite の型定義に合わせて import.meta.env を any 扱いにはしないが、
  // テストでは enabled prop で上書きすることを想定
  const value = (import.meta.env as Record<string, unknown>).VITE_OAUTH_ENABLED
  return value === 'true' || value === true
}
