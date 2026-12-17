import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react'
import { Routes, Route, useNavigate, useLocation, useParams } from 'react-router-dom'
import { AnimatePresence } from 'motion/react'
import { SplashScreen } from './components/SplashScreen'
import PasswordRecommendationBanner from './components/PasswordRecommendationBanner'
import { RouteFallback } from './components/RouteFallback'
import NotFoundPage from './pages/NotFoundPage'
import EmailVerificationPage from './pages/EmailVerificationPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import ConfirmEmailChangePage from './pages/ConfirmEmailChangePage'
import OAuthCallbackPage from './pages/OAuthCallbackPage'
import AboutPage from './pages/AboutPage'
import PrivacyPolicyStandalonePage from './pages/PrivacyPolicyStandalonePage'
import TermsOfServiceStandalonePage from './pages/TermsOfServiceStandalonePage'

// Spec#130: 管理者・指摘ページは通常ユーザーが到達しないため lazy 化して初回バンドルから除外
const AdminModerationPage = lazy(() => import('./pages/AdminModerationPage'))
const AdminDeletedUsersPage = lazy(() => import('./pages/AdminDeletedUsersPage'))
const AdminDeletedUserDetailPage = lazy(() => import('./pages/AdminDeletedUserDetailPage'))
const ReviewLocationPage = lazy(() => import('./pages/ReviewLocationPage'))
import { CookieConsentBanner } from './components/CookieConsentBanner'
import { RotateToPortraitOverlay } from './components/RotateToPortraitOverlay'
import { FilterPanel } from './components/FilterPanel'
import type { FilterConditions } from './components/FilterPanel'
import { PlaceSearchDialog } from './components/PlaceSearchDialog'
import { TopMenuPanel } from './components/TopMenuPanel'
import { LoginRequiredDialog } from './components/LoginRequiredDialog'
import { LoginDialog } from './components/LoginDialog'
import { SignUpDialog } from './components/SignUpDialog'
// Spec#104: SignUpMethodDialog / OAuthSignUpDialog を削除（新規登録フロー簡素化）
import LinkAccountConfirmDialog from './components/LinkAccountConfirmDialog'
import UsernameSetupDialog from './components/UsernameSetupDialog'
import TermsAgreementDialog from './components/TermsAgreementDialog'
import { TermsOfServicePage } from './components/TermsOfServicePage'
import { PrivacyPolicyPage } from './components/PrivacyPolicyPage'
import PasswordResetRequestModal from './components/PasswordResetRequestModal'
import ProfileDialog from './components/ProfileDialog'
import { lazyOrStatic } from './utils/lazyOrStatic'
// Spec#130: Vitest 環境では React.lazy + Suspense の解決サイクルが既存テストと相性が悪いため、
// テスト時は静的 import 側を、本番時は lazy() 側を使う（lazyOrStatic ヘルパーで切り替え）。
import { PhotoContributionDialog as PhotoContributionDialogStatic } from './components/PhotoContributionDialog'
import { AccountSettingsDialog as AccountSettingsDialogStatic } from './components/AccountSettingsDialog'
import PhotoDetailDialogStatic from './components/PhotoDetailDialog'

// Spec#130: 重いダイアログは open のときだけマウントすることで初回バンドルから除外
const PhotoContributionDialog = lazyOrStatic(
  () =>
    import('./components/PhotoContributionDialog').then((m) => ({
      default: m.PhotoContributionDialog,
    })),
  PhotoContributionDialogStatic
)
const AccountSettingsDialog = lazyOrStatic(
  () =>
    import('./components/AccountSettingsDialog').then((m) => ({
      default: m.AccountSettingsDialog,
    })),
  AccountSettingsDialogStatic
)
const PhotoDetailDialog = lazyOrStatic(
  () => import('./components/PhotoDetailDialog'),
  PhotoDetailDialogStatic
)
// import { WantToGoListDialog } from './components/WantToGoListDialog' // 行きたい場所リスト（一時非表示）
import { AboutDialog } from './components/AboutDialog'
import { HowToUseDialog } from './components/HowToUseDialog'
import { ContactDialog } from './components/ContactDialog'
import { RegistrationWallOverlay } from './components/RegistrationWallOverlay'
import { useRegistrationWall } from './hooks/useRegistrationWall'
import { PhotoLightbox } from './components/PhotoLightbox'
import MapView from './components/MapView'
import type { MapViewFilterParams, MapViewHandle } from './components/MapView'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { useDialogState } from './hooks/useDialogState'
import { useHeadingIndicator, isHeadingIndicatorAvailable } from './hooks/useHeadingIndicator'
import { transformMonths, transformTimesOfDay, transformWeathers, transformDeviceTypes, transformCategories, categoryNamesToIds } from './utils/filterTransform'
import { fetchCategories, getPhotoUploadUrl, uploadFileToS3, createPhoto, ApiError, getAuthHeaders } from './utils/apiClient'
import { EMAIL_JUST_VERIFIED_KEY } from './pages/EmailVerificationPage'
import { EMAIL_JUST_CHANGED_KEY } from './pages/ConfirmEmailChangePage'
import { MODERATION_STATUS_PUBLISHED, MODERATION_STATUS_QUARANTINED, ROLE_ADMIN } from './utils/codeConstants'
import { stripExif } from './utils/stripExif'
import { SPLASH_SCREEN_DURATION_MS, INITIAL_SPOTS_SPLASH_TIMEOUT_MS } from './config/app'
import { useOAuthLoginToast } from './hooks/useOAuthLoginToast'
import { useLatest } from './hooks/useLatest'
import { useCanonicalUrl } from './hooks/useCanonicalUrl'
import { SlidersHorizontal, Menu, Plus, Minus, LocateFixed, Search } from 'lucide-react'
import { CompassIcon } from './components/CompassIcon'
import { Button } from './components/ui/button'
import { Toaster } from './components/ui/sonner'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { API_V1_URL } from './config/api'

/**
 * App コンポーネント
 * Spec#28: App.tsx再構築と不要ファイル削除
 *
 * React Routerを削除し、モーダルベースのナビゲーションに移行。
 * 全てのダイアログ状態をuseDialogStateフックで集中管理。
 */

/** フローティングボタンの共通サイズ */
const FLOATING_BUTTON_SIZE = { width: '42px', height: '42px' } as const

/** フローティングボタンの共通スタイル */
const FLOATING_BUTTON_STYLES = {
  outline: 'bg-white shadow-lg gap-2',
  fab: 'w-14 h-14 rounded-full shadow-lg',
} as const

interface MainContentProps {
  onMapReady?: () => void
  /** Spec#156: 初回ピン取得の試行完了時に呼ばれる（スプラッシュ解除ゲート用） */
  onInitialSpotsLoaded?: () => void
  /** Spec#106: スプラッシュ画面が閉じたタイミングで autoCenter をトリガーするためのフラグ */
  isSplashClosed?: boolean
}

/**
 * MainContent コンポーネント
 * useAuthを使用するためAuthProvider内で使用
 */
function MainContent({ onMapReady, onInitialSpotsLoaded, isSplashClosed }: Readonly<MainContentProps>) {
  const { user, login, logout, isAuthenticated, getAuthToken } = useAuth()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const dialog = useDialogState()
  // Spec#115: 方角インジケーター（メニューのスイッチと MapView のマーカーで共有）
  const headingIndicator = useHeadingIndicator()
  // Spec#115 §4: デスクトップPC等のセンサー非対応端末ではスイッチを非活性にする
  const [headingIndicatorAvailable] = useState(isHeadingIndicatorAvailable)
  const mapRef = useRef<MapViewHandle>(null)
  // Spec#106: autoCenter を一度だけ呼び出すためのガード
  const autoCenterCalledRef = useRef(false)
  // Spec#111: マップ読み込み完了の追跡（granted/denied 時にスプラッシュ解除前に autoCenter を呼ぶため）
  const [isMapReady, setIsMapReady] = useState(false)
  // Spec#111: 位置情報の許可状態。Permissions API 非対応ブラウザは 'unknown'。
  const [permissionState, setPermissionState] = useState<'granted' | 'denied' | 'prompt' | 'unknown' | null>(null)

  // Spec#118: 登録壁の表示判定 + 写真閲覧カウントを集約フックで管理
  const registrationWall = useRegistrationWall(isAuthenticated)

  // Spec#118: 登録壁経由で開かれた SignUp / Login ダイアログの目印。
  // 成功イベント (registration_wall_*_success) の送信判定に使用する。
  // ダイアログを閉じた時点で個別にリセットする。
  const [signUpFromWall, setSignUpFromWall] = useState(false)
  const [loginFromWall, setLoginFromWall] = useState(false)

  // Spec#118: 登録壁が他の関連ダイアログ（about / login / signUp）と重なるのを避ける
  const isRelatedDialogOpen =
    dialog.isOpen('about') || dialog.isOpen('login') || dialog.isOpen('signUp')

  // Spec#111: マウント時に Permissions API で位置情報の許可状態を事前判定
  useEffect(() => {
    let cancelled = false
    const queryPermission = async () => {
      try {
        if (!navigator.permissions || !navigator.permissions.query) {
          if (!cancelled) setPermissionState('unknown')
          return
        }
        const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName })
        if (!cancelled) setPermissionState(status.state as 'granted' | 'denied' | 'prompt')
      } catch {
        if (!cancelled) setPermissionState('unknown')
      }
    }
    queryPermission()
    return () => { cancelled = true }
  }, [])

  // Spec#111: MapView の onMapReady をラップして isMapReady 状態も更新する
  const handleMapReadyInternal = useCallback(() => {
    setIsMapReady(true)
    onMapReady?.()
  }, [onMapReady])

  // Spec#106 + Spec#111: 許可状態に応じて autoCenter のタイミングを変える
  // - granted/denied: スプラッシュ解除前にバックグラウンドで実行（最低表示時間スキップ）
  // - prompt/unknown: 従来通りスプラッシュ解除後に実行 + 即時に地球儀回転を開始
  useEffect(() => {
    if (autoCenterCalledRef.current) return
    if (!isMapReady || !mapRef.current) return
    if (permissionState === null) return // 許可状態未確定

    if (permissionState === 'granted' || permissionState === 'denied') {
      autoCenterCalledRef.current = true
      mapRef.current.autoCenter({ skipMinView: true }).catch((err) => {
        console.error('autoCenter failed:', err)
      })
    } else if (isSplashClosed) {
      // prompt または unknown（Safari 等）: スプラッシュ解除後に通常通り autoCenter を実行
      autoCenterCalledRef.current = true
      mapRef.current.autoCenter().catch((err) => {
        console.error('autoCenter failed:', err)
      })
      // Spec#111: 許可ポップアップ待ちの間、地球儀をゆっくり回転させて視覚的な楽しさを提供する
      mapRef.current.startGlobeRotationImmediately()
    }
  }, [isMapReady, permissionState, isSplashClosed])

  // Spec#99: アカウントリンク確認フロー用の state
  // OAuthCallbackPage が `/` に linkConfirmationToken / provider 付き state で
  // 遷移してきた場合に LinkAccountConfirmDialog を開く。
  const [linkConfirmation, setLinkConfirmation] = useState<{
    token: string
    provider: string
  } | null>(null)

  // Spec#99: OAuth 新規登録時の仮表示名設定ダイアログ表示制御。
  // Spec#104: マウント時 /users/me チェックで usernameTemporary=true なら表示。
  const [showUsernameDialog, setShowUsernameDialog] = useState(false)

  // Spec#104: 利用規約同意ダイアログ表示制御（マウント時 /users/me チェックで requiresTermsAgreement=true なら表示）
  const [showTermsDialog, setShowTermsDialog] = useState(false)

  // Spec#144: OAuth ログイン操作完了時の「ログインしました」トースト発火を司るフック。
  // isSplashClosed は optional（未指定はスプラッシュ未解除扱い）のため boolean に確定させる。
  const { beginIfOauthLogin, cancelPendingLoginToast } = useOAuthLoginToast({
    showTermsDialog,
    showUsernameDialog,
    isSplashClosed: isSplashClosed ?? false,
  })

  // フィルター関連の状態
  const [mapFilterParams, setMapFilterParams] = useState<MapViewFilterParams | undefined>(undefined)
  const [categoryMap, setCategoryMap] = useState<Map<string, number>>(new Map())

  // 写真詳細・ライトボックス関連の状態
  const [selectedSpotIds, setSelectedSpotIds] = useState<number[] | null>(null)
  const [selectedImageUrl, setSelectedImageUrl] = useState<string>('')

  // プロフィールダイアログの初期タブ
  const [profileInitialTab, setProfileInitialTab] = useState<'posts' | 'favorites'>('posts')

  // 他ユーザーのプロフィール表示用の状態
  const [viewingUser, setViewingUser] = useState<{ userId: number; username: string } | null>(null)

  // Spec#57: プロフィール投稿一覧からPhotoDetailDialogを開いたかのフラグ
  const [isPhotoFromProfile, setIsPhotoFromProfile] = useState(false)
  // 写真削除後のプロフィール写真一覧再取得トリガー
  const [refreshPhotosKey, setRefreshPhotosKey] = useState(0)
  // Radixフォーカス管理のタイミング問題回避用ref（stateより先に参照可能）
  const isPhotoFromProfileRef = useRef(false)

  // プロフィールから開いた写真のID（deepLinkPhotoIdとは別管理でnavigate不要）
  const [profilePhotoId, setProfilePhotoId] = useState<number | undefined>(undefined)

  // Spec#58: ディープリンク用の写真ID
  const { photoId: deepLinkPhotoIdParam } = useParams<{ photoId?: string }>()
  const [deepLinkPhotoId, setDeepLinkPhotoId] = useState<number | undefined>(
    deepLinkPhotoIdParam ? Number(deepLinkPhotoIdParam) : undefined
  )

  // プロフィールダイアログのスライドダウン状態
  const [profileSlideDown, setProfileSlideDown] = useState(false)
  const profileSlideDownRef = useRef(false)
  profileSlideDownRef.current = profileSlideDown

  // 撮影地点プレビュー状態
  const [shootingLocationPreview, setShootingLocationPreview] = useState<{ lat: number; lng: number } | null>(null)
  const shootingLocationPreviewRef = useRef(shootingLocationPreview)
  shootingLocationPreviewRef.current = shootingLocationPreview
  // Spec#50: プレビューモード中フラグ（Radix flushSync対策）
  // Radix DismissableLayerのdispatchDiscreteCustomEventはflushSyncを使用し、
  // state更新を強制コミットする。このためモバイルタッチ時にisSlideDownがfalseに
  // なった状態でonPointerDownOutsideが評価され、ダイアログが閉じてしまう。
  // refはReactのレンダリングサイクルとは独立しているため、flushSyncの影響を受けず、
  // プレビュー期間中ずっとonCloseを確実にガードできる。
  const isInPreviewRef = useRef(false)

  // Spec#54: モデレーションステータスポーリング
  const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // 実行中の setInterval が古い t を閉じ込めないよう、お知らせの文言は ref 経由で今の言語の t を使う
  // （ポーリング中に言語を切り替えても、切り替え後の言語で出す）
  const tRef = useLatest(t)

  const startModerationPolling = useCallback((photoId: number) => {
    // 既存のポーリングをクリア
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current)
    }

    const POLLING_INTERVAL_MS = 2000
    const MAX_POLLING_COUNT = 15 // 最大30秒間

    let pollCount = 0

    pollingIntervalRef.current = setInterval(async () => {
      pollCount++

      if (pollCount > MAX_POLLING_COUNT) {
        if (pollingIntervalRef.current) {
          clearInterval(pollingIntervalRef.current)
          pollingIntervalRef.current = null
        }
        toast.info(tRef.current('photo.moderationStillPending'))
        return
      }

      try {
        const response = await fetch(`${API_V1_URL}/photos/${photoId}/status`, {
          headers: getAuthHeaders(),
        })

        if (!response.ok) return

        const data = await response.json()
        const status = data.moderation_status

        if (status === MODERATION_STATUS_PUBLISHED) {
          toast.success(tRef.current('photo.moderationPublished'))
          if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current)
            pollingIntervalRef.current = null
          }
          mapRef.current?.refreshSpots({ bypassCache: true })
        } else if (status === MODERATION_STATUS_QUARANTINED) {
          toast.error(tRef.current('photo.moderationQuarantined'))
          if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current)
            pollingIntervalRef.current = null
          }
        }
      } catch {
        // ネットワークエラーは無視（次回ポーリングで再試行）
      }
    }, POLLING_INTERVAL_MS)
  }, [])

  // コンポーネントアンマウント時にポーリングをクリア
  useEffect(() => {
    return () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current)
      }
    }
  }, [])

  // Spec#56: パスワードリセット完了後のLoginDialog自動表示
  useEffect(() => {
    if (location.state?.openLogin) {
      dialog.open('login')
      globalThis.history.replaceState({}, '')
    }
  }, [location.state])

  // Spec#110: 別タブのメール認証ページ / メアド変更確認ページが localStorage に
  // マーカーを書き込んだとき、storage イベントを介してこのタブの認証状態を更新する。
  //
  // - email_just_verified: 新規登録のメール認証完了。未ログインならログインダイアログを開く。
  //                        既ログイン中なら何もしない（別ユーザーが認証しているケースを想定）。
  // - email_just_changed:  メアド変更確認の完了。古いセッションを破棄しログインダイアログを開く
  //                        （新メアドで再ログインを強制。ログイン中であることが前提）。
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === EMAIL_JUST_VERIFIED_KEY) {
        if (isAuthenticated) return
        dialog.open('login')
        localStorage.removeItem(EMAIL_JUST_VERIFIED_KEY)
      } else if (e.key === EMAIL_JUST_CHANGED_KEY) {
        logout()
        dialog.open('login')
        localStorage.removeItem(EMAIL_JUST_CHANGED_KEY)
      }
    }
    window.addEventListener('storage', handler)
    return () => window.removeEventListener('storage', handler)
  }, [isAuthenticated, logout, dialog])

  // Spec#99: OAuthCallbackPage 経由で linkConfirmationToken が渡された場合に
  // リンク確認ダイアログを開く。再オープン防止のため state は読み取り後にクリアする。
  useEffect(() => {
    const token = location.state?.linkConfirmationToken
    const provider = location.state?.provider
    if (typeof token === 'string' && token.length > 0 && typeof provider === 'string') {
      setLinkConfirmation({ token, provider })
      // 履歴 state をクリア（リロード・戻る等で再オープンされないように）
      globalThis.history.replaceState({}, '')
    }
  }, [location.state])

  // Spec#104: マウント時 /users/me チェック（メインメカニズム、§4.14）
  // ログイン済みユーザーに対して /users/me を 1 回呼び、以下を判定：
  // - requiresTermsAgreement=true → 利用規約同意ダイアログを表示（§4.14）+ ホームに強制リダイレクト（§4.16）
  // - usernameTemporary=true → 仮表示名設定ダイアログを表示（§4.18）
  // 失敗時の挙動は §4.17 を参照（401: 自動ログアウト、5xx/ネットワーク: エラートースト+再試行）
  // 重複実行防止のため、useRef で 1 度だけ実行する。
  const usersMeCheckedRef = useRef(false)
  useEffect(() => {
    if (!isAuthenticated) return
    if (usersMeCheckedRef.current) return
    usersMeCheckedRef.current = true
    const token = getAuthToken()
    if (!token) return

    const checkUserStatus = async () => {
      try {
        const response = await fetch(`${API_V1_URL}/users/me`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!response.ok) {
          if (response.status === 401) {
            // §4.17: 401 はセッション切れ → 自動ログアウト
            // Spec#144: ログインは成立していないので保留トースト・OAuth フラグを破棄
            cancelPendingLoginToast()
            toast(t('auth.sessionExpired'))
            logout()
            return
          }
          // §4.17: 5xx 等は再試行可能（Spec#144: OAuth フラグは消さず残し、再試行成功時に発火）
          toast.error(t('errors.userInfoFetchFailed'), {
            action: {
              label: t('common.retry'),
              onClick: () => checkUserStatus(),
            },
          })
          return
        }
        const userData = await response.json()
        // Spec#144: OAuth ログイン操作直後ならトーストを保留する（実際の発火は
        // オンボーディングのダイアログが全て閉じ、かつスプラッシュ解除後）。
        beginIfOauthLogin()
        if (userData.requiresTermsAgreement) {
          setShowTermsDialog(true)
          // §4.16: 同意ダイアログ表示時はホームに強制リダイレクト
          navigate('/', { replace: true })
        }
        if (userData.usernameTemporary) {
          setShowUsernameDialog(true)
        }
      } catch {
        // ネットワークエラー: 再試行可能
        toast.error(t('errors.userInfoFetchFailed'), {
          action: {
            label: t('common.retry'),
            onClick: () => checkUserStatus(),
          },
        })
      }
    }

    checkUserStatus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated])  // 認証状態が確定したら 1 度だけ実行（usersMeCheckedRef で多重実行防止）

  // Spec#99: リンク確認成功時のハンドラ。
  // ダイアログから受け取った token + email で /users/me を取得し、auth.login で認証状態を反映する。
  const handleLinked = useCallback(async (token: string, email: string) => {
    try {
      const response = await fetch(`${API_V1_URL}/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!response.ok) {
        throw new Error(`failed to fetch user profile: ${response.status}`)
      }
      const userData = await response.json()
      login({
        userId: userData.userId,
        username: userData.username,
        email: userData.email ?? email,
        role: userData.role,
        language: userData.language,
      }, token, true)
      // Spec#144: 連携フローは「ログインしました」を別途出さず、この1トーストに集約する
      toast.success(t('auth.linkedAndLoggedIn'))
    } catch {
      toast.error(t('auth.linkedUserFetchFailed'))
    } finally {
      setLinkConfirmation(null)
    }
  }, [login, t])

  // Spec#58: ディープリンクでPhotoDetailDialogを自動表示
  useEffect(() => {
    if (deepLinkPhotoId) {
      dialog.open('photoDetail')
    }
  }, [deepLinkPhotoId])

  // カテゴリマップの取得
  useEffect(() => {
    const loadCategories = async () => {
      try {
        const categories = await fetchCategories()
        const map = new Map<string, number>()
        categories.forEach(category => {
          map.set(category.name, category.categoryId)
        })
        setCategoryMap(map)
      } catch {
        // カテゴリー読み込みに失敗してもアプリは継続
      }
    }

    loadCategories()
  }, [])

  // フィルター適用ハンドラー
  const handleApplyFilter = (conditions: FilterConditions) => {
    const transformedCategories = transformCategories(conditions.categories)
    const categoryIds = categoryNamesToIds(transformedCategories, categoryMap)

    const apiParams: MapViewFilterParams = {
      subject_categories: categoryIds.length > 0 ? categoryIds : undefined,
      months: conditions.months.length > 0 ? transformMonths(conditions.months) : undefined,
      times_of_day: conditions.timesOfDay.length > 0 ? transformTimesOfDay(conditions.timesOfDay) : undefined,
      weathers: conditions.weathers.length > 0 ? transformWeathers(conditions.weathers) : undefined,
      device_types: conditions.deviceTypes && conditions.deviceTypes.length > 0 ? transformDeviceTypes(conditions.deviceTypes) : undefined,
      max_age_days: conditions.maxAgeDays,
      aspect_ratios: conditions.aspectRatios && conditions.aspectRatios.length > 0 ? conditions.aspectRatios : undefined,
      focal_length_ranges: conditions.focalLengthRanges && conditions.focalLengthRanges.length > 0 ? conditions.focalLengthRanges : undefined,
      max_iso: conditions.maxIso,
      // Spec#141 Phase 5 (Q-new-1): キーワードフィルタをバックエンドに転送
      tag_ids: conditions.tagIds && conditions.tagIds.length > 0 ? conditions.tagIds : undefined,
    }

    setMapFilterParams(apiParams)
  }

  // 投稿ボタンクリックハンドラー
  const handlePostClick = () => {
    if (user) {
      dialog.open('photoContribution')
    } else {
      dialog.open('loginRequired')
    }
  }

  /**
   * 写真投稿ハンドラー
   * Spec#9: 写真アップロード処理
   *
   * バックエンドの createPhoto は S3 上に対象ファイルが存在することを前提
   * （existsInS3 チェック + status タグ更新）にしているため、
   * S3 アップロードを先に完了させた後で createPhoto を呼ぶ必要がある。
   *
   * 1. Presigned URL取得
   * 2. EXIF削除（再エンコード）
   * 3. S3 アップロード（status=pending タグ付き）
   * 4. メタデータ保存（DB）
   * 5. マップ更新
   */
  const handlePhotoSubmit = async (data: {
    file: File
    placeName?: string
    categories: string[]
    position: { lat: number; lng: number }
    weather?: number
    takenAt: string
    takenAtOffsetMinutes?: number
    takenAtOffsetSource?: number
    deviceType: number
    cropCenterX?: number
    cropCenterY?: number
    cropZoom?: number
    locationFromExif?: boolean
    // Spec#135/#136: 詳細カテゴリー（キーワード）と AI 解析トークン。
    // これらを createPhoto へ転送しないと photo_tags / photo_ai_predictions に保存されない。
    tagIds?: number[]
    aiOriginatedTagIds?: number[]
    analyzeToken?: string
    exif?: {
      cameraBody?: string
      cameraLens?: string
      focalLength35mm?: number
      fValue?: string
      iso?: number
      shutterSpeed?: string
      imageWidth?: number
      imageHeight?: number
    }
  }) => {
    try {
      // 1. EXIF情報を削除して画像を再エンコード（HEIC等は JPEG に変換される）
      //    stripExif は内部で createImageBitmap → canvas.toBlob を使うため、
      //    HEIC のような Web で出力できない形式は image/jpeg に強制変換される。
      //    presigned URL の Content-Type 署名と実際の PUT の Content-Type を
      //    一致させるため、URL 取得は変換後の blob.type で行う必要がある。
      const strippedBlob = await stripExif(data.file)

      // 2. 変換後の Content-Type に合わせて拡張子を決定
      const contentType = strippedBlob.type
      const extension = contentType === 'image/png' ? 'png' : 'jpg'

      // 3. Presigned URL取得（変換後の content-type で署名する）
      // Spec#131: crop 情報を一緒にバックエンドへ送り、S3 metadata の署名対象に含める。
      // フロントは続く S3 PUT で同じ crop をヘッダ送信し、Lambda が指定範囲でクロップする。
      const cropForUpload =
        data.cropCenterX !== undefined &&
        data.cropCenterY !== undefined &&
        data.cropZoom !== undefined
          ? {
              cropCenterX: data.cropCenterX,
              cropCenterY: data.cropCenterY,
              cropZoom: data.cropZoom,
            }
          : undefined

      const { uploadUrl, objectKey } = await getPhotoUploadUrl({
        extension,
        contentType,
        cropCenterX: cropForUpload?.cropCenterX,
        cropCenterY: cropForUpload?.cropCenterY,
        cropZoom: cropForUpload?.cropZoom,
      })

      // 4. EXIF削除済み画像をS3へアップロード
      await uploadFileToS3(uploadUrl, strippedBlob, cropForUpload)

      // 5. メタデータ保存（EXIF情報を含む）
      const photoResponse = await createPhoto({
        placeName: data.placeName,
        s3ObjectKey: objectKey,
        takenAt: data.takenAt,
        takenAtOffsetMinutes: data.takenAtOffsetMinutes,
        takenAtOffsetSource: data.takenAtOffsetSource,
        latitude: data.position.lat,
        longitude: data.position.lng,
        categories: data.categories,
        weather: data.weather,
        deviceType: data.deviceType,
        cameraBody: data.exif?.cameraBody,
        cameraLens: data.exif?.cameraLens,
        focalLength35mm: data.exif?.focalLength35mm,
        fValue: data.exif?.fValue,
        shutterSpeed: data.exif?.shutterSpeed,
        iso: data.exif?.iso,
        imageWidth: data.exif?.imageWidth,
        imageHeight: data.exif?.imageHeight,
        cropCenterX: data.cropCenterX,
        cropCenterY: data.cropCenterY,
        cropZoom: data.cropZoom,
        locationFromExif: data.locationFromExif,
        // Spec#135/#136: 選択タグと AI トークンを backend へ転送（未転送だと photo_tags が空のままになる）
        tagIds: data.tagIds,
        aiOriginatedTagIds: data.aiOriginatedTagIds,
        analyzeToken: data.analyzeToken,
      })

      // 5. マップ更新
      mapRef.current?.refreshSpots({ bypassCache: true })

      // 6. Spec#54: モデレーションステータスのポーリング開始
      if (photoResponse?.photo?.photo_id) {
        startModerationPolling(photoResponse.photo.photo_id)
      }
    } catch (error) {
      // 認証エラーの場合はログアウトしてログインダイアログを表示
      if (error instanceof ApiError && error.isUnauthorized) {
        logout()
        dialog.close('photoContribution')
        dialog.open('loginRequired')
      }
      throw error
    }
  }

  // ログアウトハンドラー
  const handleLogout = () => {
    logout()
    dialog.close('topMenu')
    toast(t('auth.logoutSuccess'))
  }

  /**
   * Spec#104: 新規登録ボタン共通ハンドラ。
   *
   * SignUpMethodDialog / OAuthSignUpDialog を削除し、SignUpDialog を直接開く。
   * OAuth 経由の新規登録は LoginDialog の OAuth ボタンから行う。
   */
  const handleSignUpClick = () => {
    dialog.open('signUp')
  }

  // マイページハンドラー
  const handleShowProfile = () => {
    setViewingUser(null)
    setProfileInitialTab('posts')
    dialog.open('profile')
  }

  // 行きたい場所リストハンドラー（一時非表示）
  // const handleShowWantToGoList = () => {
  //   dialog.open('wantToGoList')
  // }

  // 写真詳細のユーザークリックハンドラー
  const handleUserClick = (clickedUser: { userId: number; username: string }) => {
    setViewingUser(clickedUser)
    setProfileInitialTab('posts')
    dialog.open('profile')
  }

  // スポットクリックハンドラー（MapViewから呼び出される）
  const handleSpotClick = (spotId: number) => {
    if (shootingLocationPreview) {
      handleReturnFromPreview()
      return
    }
    setIsPhotoFromProfile(false)
    setSelectedSpotIds([spotId])
    dialog.open('photoDetail')
  }

  // Spec#77: プロフィール投稿一覧からの写真クリックハンドラー（photoId方式）
  const handleProfilePhotoClick = (photoId: number) => {
    isPhotoFromProfileRef.current = true
    setIsPhotoFromProfile(true)
    setProfilePhotoId(photoId)
    dialog.open('photoDetail')
  }

  // クラスタクリックハンドラー（MapViewから呼び出される）
  const handleClusterClick = (spotIds: number[]) => {
    if (shootingLocationPreview) {
      handleReturnFromPreview()
      return
    }
    setSelectedSpotIds(spotIds)
    dialog.open('photoDetail')
  }

  // ミニマップクリックハンドラー（撮影地点プレビュー開始）
  const handleMinimapClick = (location: { lat: number; lng: number }) => {
    isInPreviewRef.current = true
    setShootingLocationPreview(location)
    mapRef.current?.showShootingLocationPin(location.lat, location.lng)
    if (isPhotoFromProfileRef.current) {
      setProfileSlideDown(true)
    }
  }

  // プレビューからの復帰ハンドラー（refでガード、依存配列を空に保つ）
  const handleReturnFromPreview = useCallback(() => {
    if (!shootingLocationPreviewRef.current) return
    if (profileSlideDownRef.current) {
      setProfileSlideDown(false)
      setShootingLocationPreview(null)
      mapRef.current?.clearShootingLocationPin()
      setTimeout(() => {
        if (!shootingLocationPreviewRef.current) {
          isInPreviewRef.current = false
        }
      }, 500)
    } else {
      setShootingLocationPreview(null)
      mapRef.current?.clearShootingLocationPin()
      setTimeout(() => {
        if (!shootingLocationPreviewRef.current) {
          isInPreviewRef.current = false
        }
      }, 500)
    }
  }, [])

  // ライトボックス表示ハンドラー
  const handleShowLightbox = (imageUrl: string) => {
    setSelectedImageUrl(imageUrl)
    dialog.open('lightbox')
  }

  return (
    <div className="relative w-full h-full overflow-hidden">
      {/* MapView - メインコンテンツ（z-0で最下層に配置、画面全体を覆う） */}
      <div className="absolute inset-0 z-0">
        <MapView
          ref={mapRef}
          filterParams={mapFilterParams}
          onSpotClick={handleSpotClick}
          onClusterClick={handleClusterClick}
          onMapClick={handleReturnFromPreview}
          onMapReady={handleMapReadyInternal}
          onInitialSpotsLoaded={onInitialSpotsLoaded}
          // Spec#111-followup §8: 投稿詳細ダイアログ表示中は地球儀回転を停止する
          isPhotoDialogOpen={dialog.isOpen('photoDetail')}
          // Spec#115: 方角インジケーター
          headingIndicatorEnabled={headingIndicator.enabled}
          heading={headingIndicator.heading}
        />
      </div>

      {/* フローティングUI - 左上: フィルターボタン、右上: メニューボタン（プレビュー中は非表示） */}
      {!shootingLocationPreview && <div className="absolute top-[calc(1rem+env(safe-area-inset-top,0px))] left-6 right-6 z-10 flex items-start justify-between gap-3">
        <Button
          variant="secondary"
          size="icon"
          className="shadow-lg w-18 h-10 hover:bg-secondary"
          onClick={() => dialog.open('filterPanel')}
          aria-label={t('map.filter')}
        >
          <SlidersHorizontal className="w-5 h-5" />
        </Button>

        <Button
          variant="secondary"
          size="icon"
          className="shadow-lg w-18 h-10 hover:bg-secondary"
          onClick={() => dialog.open('topMenu')}
          aria-label={t('menu.title')}
        >
          <Menu className="w-5 h-5" />
        </Button>
      </div>}

      {/* フローティングUI - 右下: 現在位置ボタン + ズームボタン + 投稿ボタン */}
      <div
        className="absolute right-6 z-10 flex flex-col items-center gap-3"
        style={{ bottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))' }}
      >
        {/* Spec#69: 場所検索ボタン（PC表示: ズームボタンの上） */}
        <Button
          variant="secondary"
          className="hidden md:flex rounded-full shadow-lg hover:bg-secondary"
          style={FLOATING_BUTTON_SIZE}
          onClick={() => dialog.open('placeSearch')}
          aria-label={t('map.placeSearch')}
        >
          <Search className="w-5 h-5" />
        </Button>

        {/* ズームボタン（PC表示のみ） */}
        <div className="hidden md:flex flex-col items-center gap-1.5">
          <Button
            variant="secondary"
            className="rounded-full shadow-lg hover:bg-secondary"
            style={FLOATING_BUTTON_SIZE}
            onClick={() => mapRef.current?.zoomIn()}
            aria-label={t('map.zoomIn')}
          >
            <Plus className="w-5 h-5" />
          </Button>
          <Button
            variant="secondary"
            className="rounded-full shadow-lg hover:bg-secondary"
            style={FLOATING_BUTTON_SIZE}
            onClick={() => mapRef.current?.zoomOut()}
            aria-label={t('map.zoomOut')}
          >
            <Minus className="w-5 h-5" />
          </Button>
        </div>

        {/* Spec#69: 場所検索ボタン（モバイル表示: ノースヘディングの上） */}
        <Button
          variant="secondary"
          className="md:hidden rounded-full shadow-lg hover:bg-secondary"
          style={FLOATING_BUTTON_SIZE}
          onClick={() => dialog.open('placeSearch')}
          aria-label={t('map.placeSearch')}
        >
          <Search className="w-5 h-5" />
        </Button>

        {/* ノースヘディングボタン */}
        <Button
          variant="secondary"
          className="rounded-full shadow-lg hover:bg-secondary"
          style={FLOATING_BUTTON_SIZE}
          onClick={() => mapRef.current?.resetNorthHeading()}
          aria-label={t('map.northHeading')}
        >
          <CompassIcon className="w-5 h-5" />
        </Button>

        {/* 現在位置ボタン */}
        <Button
          variant="secondary"
          className="rounded-full shadow-lg hover:bg-secondary"
          style={FLOATING_BUTTON_SIZE}
          onClick={() => mapRef.current?.centerOnUserLocation()}
          aria-label={t('map.currentLocation')}
        >
          <LocateFixed className="w-5 h-5" />
        </Button>

        {/* 投稿ボタン（プレビュー中は非表示） */}
        {!shootingLocationPreview && (
          <Button
            className={`${FLOATING_BUTTON_STYLES.fab} hover:bg-primary`}
            onClick={handlePostClick}
            aria-label={t('map.post')}
          >
            <Plus className="w-6 h-6" />
          </Button>
        )}
      </div>

      {/* Spec#69: 場所検索ダイアログ */}
      <PlaceSearchDialog
        {...dialog.getProps('placeSearch')}
        onPlaceSelect={(lng, lat, zoom) => {
          mapRef.current?.flyToPlace(lng, lat, zoom)
        }}
      />

      {/* パネル・ダイアログ群 */}
      <FilterPanel
        {...dialog.getProps('filterPanel')}
        onApply={handleApplyFilter}
      />

      <TopMenuPanel
        {...dialog.getProps('topMenu')}
        isLoggedIn={!!user}
        isAdmin={user?.role === ROLE_ADMIN}
        onMyPageClick={handleShowProfile}
        // onFavoritesClick={handleShowWantToGoList} // 行きたい場所リスト（一時非表示）
        onAccountSettingsClick={() => dialog.open('accountSettings')}
        onModerationClick={() => navigate('/manage/moderation')}
        onDeletedUsersClick={() => navigate('/manage/deleted-users')}
        onAboutClick={() => dialog.open('about')}
        onHowToUseClick={() => dialog.open('howToUse')}
        onContactClick={() => dialog.open('contact')}
        headingIndicatorEnabled={headingIndicator.enabled}
        headingIndicatorAvailable={headingIndicatorAvailable}
        onHeadingIndicatorChange={async (next) => {
          // Spec#115: ON 化時の OS 許可拒否はトーストで通知（フックがスイッチ自体は OFF に戻す）
          const result = await headingIndicator.setEnabled(next)
          if (next && !result.granted) {
            toast.error(t('errors.HEADING_PERMISSION_DENIED'))
          }
        }}
        onTermsClick={() => dialog.open('terms')}
        onPrivacyClick={() => dialog.open('privacy')}
        onLoginClick={() => dialog.open('login')}
        onLogout={handleLogout}
      />

      <AboutDialog {...dialog.getProps('about')} />

      <HowToUseDialog {...dialog.getProps('howToUse')} />

      <ContactDialog {...dialog.getProps('contact')} />

      <LoginRequiredDialog
        {...dialog.getProps('loginRequired')}
        onShowLogin={() => dialog.open('login')}
        onShowSignUp={handleSignUpClick}
      />

      <LoginDialog
        open={dialog.isOpen('login')}
        onOpenChange={(open) => {
          dialog.getProps('login').onOpenChange(open)
          // Spec#118: 閉じる時に登録壁の起点フラグをクリア（成功時は閉じる前に送信済み）
          if (!open) setLoginFromWall(false)
        }}
        onShowSignUp={handleSignUpClick}
        onShowPasswordReset={() => dialog.open('passwordReset')}
        triggeredFromWall={loginFromWall}
      />

      {/* Spec#104: SignUpMethodDialog / OAuthSignUpDialog を削除（新規登録フロー簡素化） */}
      <SignUpDialog
        open={dialog.isOpen('signUp')}
        onOpenChange={(open) => {
          dialog.getProps('signUp').onOpenChange(open)
          // Spec#118: 閉じる時に登録壁の起点フラグをクリア
          if (!open) setSignUpFromWall(false)
        }}
        onShowTerms={() => dialog.open('terms')}
        onShowPrivacyPolicy={() => dialog.open('privacy')}
        onShowLogin={() => dialog.open('login')}
        onBack={
          // Spec#104: SignUpMethodDialog 削除に伴い、戻る先を LoginDialog に変更
          () => {
            dialog.close('signUp')
            dialog.open('login')
          }
        }
        triggeredFromWall={signUpFromWall}
      />

      {/* Spec#99: 既存メールアカウントとの OAuth リンク確認ダイアログ */}
      {linkConfirmation && (
        <LinkAccountConfirmDialog
          open={true}
          linkConfirmationToken={linkConfirmation.token}
          provider={linkConfirmation.provider}
          onClose={() => setLinkConfirmation(null)}
          onLinked={handleLinked}
        />
      )}

      {/* Spec#99 / Spec#104: OAuth 新規登録直後の仮表示名設定ダイアログ */}
      {/* Spec#104 §4.9: 利用規約同意ダイアログ表示中は UsernameSetupDialog を抑制（同意完了後に開く） */}
      {user && !showTermsDialog && (
        <UsernameSetupDialog
          open={showUsernameDialog}
          initialUsername={user.username}
          onClose={() => setShowUsernameDialog(false)}
        />
      )}

      {/* Spec#104: 利用規約同意ダイアログ */}
      <TermsAgreementDialog
        open={showTermsDialog}
        onAgreed={() => setShowTermsDialog(false)}
        onCancelled={() => {
          // Spec#144: 規約キャンセル（アカウント削除＋ログアウト）はログイン不成立。
          // 保留トーストと OAuth フラグを破棄し、未確定のユーザー名ダイアログも閉じる。
          setShowTermsDialog(false)
          setShowUsernameDialog(false)
          cancelPendingLoginToast()
        }}
        onShowTerms={() => dialog.open('terms')}
        onShowPrivacyPolicy={() => dialog.open('privacy')}
      />


      <TermsOfServicePage {...dialog.getProps('terms')} />

      <PrivacyPolicyPage {...dialog.getProps('privacy')} />

      <CookieConsentBanner onPrivacyPolicyClick={() => dialog.open('privacy')} />

      <PasswordResetRequestModal
        open={dialog.isOpen('passwordReset')}
        onClose={() => dialog.close('passwordReset')}
        onShowLogin={() => dialog.open('login')}
      />

      {/* Spec#130: 開いた瞬間にロード（lazy chunk + react-easy-crop + heic2any/exifr の重い依存を含む） */}
      {dialog.isOpen('photoContribution') && (
        <Suspense fallback={null}>
          <PhotoContributionDialog
            {...dialog.getProps('photoContribution')}
            onSubmit={handlePhotoSubmit}
            onOpenChange={(open) => {
              dialog.getProps('photoContribution').onOpenChange(open)
              if (!open) mapRef.current?.refreshSpots({ bypassCache: true })
            }}
          />
        </Suspense>
      )}

      {/* 行きたい場所リスト（一時非表示）
      <WantToGoListDialog {...dialog.getProps('wantToGoList')} />
      */}

      {/* Spec#130: ログイン中かつダイアログ open のときだけマウント */}
      {user && dialog.isOpen('accountSettings') && (
        <Suspense fallback={null}>
          <AccountSettingsDialog
            {...dialog.getProps('accountSettings')}
            currentEmail={user.email}
          />
        </Suspense>
      )}

      {/* ProfileDialog - ユーザープロフィール表示 */}
      {(user || viewingUser) && (
        <ProfileDialog
          open={dialog.isOpen('profile')}
          onClose={() => {
            if (isPhotoFromProfileRef.current) return
            dialog.close('profile')
            setViewingUser(null)
          }}
          userProfile={viewingUser ? {
            userId: viewingUser.userId,
            username: viewingUser.username,
            profileImageUrl: null,
            snsLinks: [],
          } : {
            userId: user?.userId ?? 0,
            username: user?.username || '',
            email: user?.email,
            profileImageUrl: null,
            snsLinks: [],
          }}
          isOwnProfile={!viewingUser}
          onPhotoClick={handleProfilePhotoClick}
          initialTab={profileInitialTab}
          isBackgrounded={isPhotoFromProfile}
          isSlideDown={profileSlideDown}
          refreshPhotosKey={refreshPhotosKey}
        />
      )}

      {/* PhotoDetailDialog - 写真詳細表示 */}
      {/* Spec#130: 元々条件付きマウントだったため、Suspense でラップするだけで lazy 化対応 */}
      {(selectedSpotIds !== null || deepLinkPhotoId || profilePhotoId) && (
        <Suspense fallback={null}>
          <PhotoDetailDialog
            open={dialog.isOpen('photoDetail')}
            spotIds={selectedSpotIds ?? []}
            singlePhotoId={deepLinkPhotoId || profilePhotoId}
            onClose={() => {
              // プレビューモード中はダイアログを閉じない（Radix flushSync対策）
              if (isInPreviewRef.current) return
              dialog.close('photoDetail')
              setSelectedSpotIds(null)
              setShootingLocationPreview(null)
              mapRef.current?.clearShootingLocationPin()
              setProfilePhotoId(undefined)
              setProfileSlideDown(false)
              setIsPhotoFromProfile(false)
              // Radix DismissableLayerのフォーカス復帰処理完了後にrefクリア
              setTimeout(() => { isPhotoFromProfileRef.current = false }, 300)
              // Spec#58: ディープリンクから閉じた場合はトップページに遷移
              if (deepLinkPhotoId) {
                setDeepLinkPhotoId(undefined)
                navigate('/', { replace: true })
              }
            }}
            onUserClick={handleUserClick}
            onImageClick={handleShowLightbox}
            isLightboxOpen={dialog.isOpen('lightbox')}
            onMinimapClick={handleMinimapClick}
            isSlideDown={!!shootingLocationPreview}
            isDeletable={isPhotoFromProfile}
            onPhotoDeleted={() => {
              setRefreshPhotosKey(prev => prev + 1)
              mapRef.current?.refreshSpots({ bypassCache: true })
            }}
            filterMaxAgeDays={mapFilterParams?.max_age_days}
            filterParams={mapFilterParams}
            onPhotoViewed={registrationWall.recordPhotoView}
          />
        </Suspense>
      )}

      {/* PhotoLightbox - 写真拡大表示 */}
      <PhotoLightbox
        open={dialog.isOpen('lightbox')}
        onOpenChange={(open) => {
          if (!open) {
            dialog.close('lightbox')
            setSelectedImageUrl('')
          }
        }}
        imageUrl={selectedImageUrl}
      />

      {/*
        Spec#118: 登録壁オーバーレイ
        about / login / signUp のいずれかが開いている間は壁を一時的に隠す。
        - 上記ダイアログは shadcn Dialog (z-50) で壁 (z-70) より下に出るため、
          視覚的衝突を避けるために suppression する
        - ダイアログを閉じれば壁が自動復帰し、ログイン成功時は isAuthenticated=true で
          showRegistrationWall も false になる
      */}
      <RegistrationWallOverlay
        isOpen={registrationWall.isShown && !isRelatedDialogOpen}
        onClickSignUp={() => {
          setSignUpFromWall(true)
          dialog.open('signUp')
        }}
        onClickLogin={() => {
          setLoginFromWall(true)
          dialog.open('login')
        }}
        onClickAbout={() => dialog.open('about')}
      />

    </div>
  )
}

/**
 * メインアプリコンテント（スプラッシュスクリーン付き）
 *
 * MainContentをスプラッシュの裏で最初からレンダリングし、
 * マップの読み込みを早期に開始する。スプラッシュの解除は
 * 「最低表示時間の経過」かつ「マップの読み込み完了」の両方を満たした時点で行う。
 */
function MainApp() {
  // SEO: トップページの canonical URL を https://photlas.jp/ として明示する
  useCanonicalUrl('/')

  const [isLoading, setIsLoading] = useState(true)
  const isMapReadyRef = useRef(false)
  const isMinDurationPassedRef = useRef(false)
  // Spec#156: 初回ピン取得の試行完了フラグ。スプラッシュ解除の第3条件。
  const arePinsFetchedRef = useRef(false)

  const tryDismissSplash = useCallback(() => {
    // Spec#156: 地図ロード完了・最低表示時間・初回ピン取得完了の3条件が揃ったら解除。
    if (isMapReadyRef.current && isMinDurationPassedRef.current && arePinsFetchedRef.current) {
      setIsLoading(false)
    }
  }, [])

  const handleMapReady = useCallback(() => {
    isMapReadyRef.current = true
    tryDismissSplash()
  }, [tryDismissSplash])

  // Spec#156: 初回ピン取得（成功/失敗問わず試行完了）でゲートの1条件を満たす。
  const handleInitialSpotsLoaded = useCallback(() => {
    arePinsFetchedRef.current = true
    tryDismissSplash()
  }, [tryDismissSplash])

  useEffect(() => {
    const timer = setTimeout(() => {
      isMinDurationPassedRef.current = true
      tryDismissSplash()
    }, SPLASH_SCREEN_DURATION_MS)
    return () => clearTimeout(timer)
  }, [tryDismissSplash])

  // Spec#156: ピン取得が遅い/固まった場合の待ち上限。ここで強制するのは arePinsFetchedRef のみで、
  // 地図ロード完了(isMapReadyRef)は必須のまま残す（未ロードの真っ白な地図を見せない安全側）。
  // よって地図ロードが極端に遅い場合はスプラッシュがこの上限を超えることがある。
  useEffect(() => {
    const timer = setTimeout(() => {
      arePinsFetchedRef.current = true
      tryDismissSplash()
    }, INITIAL_SPOTS_SPLASH_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [tryDismissSplash])

  return (
    <>
      <AnimatePresence>
        {isLoading && <SplashScreen />}
      </AnimatePresence>
      {/* Spec#81 Phase 5e: OAuth のみユーザー向けパスワード設定推奨バナー */}
      <PasswordRecommendationBanner />
      <MainContent
        onMapReady={handleMapReady}
        onInitialSpotsLoaded={handleInitialSpotsLoaded}
        isSplashClosed={!isLoading}
      />
    </>
  )
}

/**
 * App コンポーネント
 * ルーティングとAuthProviderを管理
 */
function App() {
  return (
    <AuthProvider>
      {/* スマホ横向き時は全ページ共通で縦向きを促す（レイアウトが崩れるため） */}
      <RotateToPortraitOverlay />
      {/* Spec#130: lazy 化したページの読み込み中は RouteFallback を表示 */}
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<MainApp />} />
          <Route path="/verify-email" element={<EmailVerificationPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/review-location" element={<ReviewLocationPage />} />
          <Route path="/confirm-email-change" element={<ConfirmEmailChangePage />} />
          <Route path="/oauth/callback" element={<OAuthCallbackPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyStandalonePage />} />
          <Route path="/terms-of-service" element={<TermsOfServiceStandalonePage />} />
          <Route path="/photo-viewer/:photoId" element={<MainApp />} />
          <Route path="/manage/moderation" element={<AdminModerationPage />} />
          <Route path="/manage/deleted-users" element={<AdminDeletedUsersPage />} />
          <Route path="/manage/deleted-users/:userId" element={<AdminDeletedUserDetailPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
      {/* お知らせの表示部品は全ページ共通でここに 1 つだけ置く。ページ側にも置くと、同じお知らせが二重に出る */}
      <Toaster />
    </AuthProvider>
  )
}

export default App
