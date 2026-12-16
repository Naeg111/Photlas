import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { analyzePhoto, type PhotoAnalyzeResponse } from '../utils/photoAnalyzeApi'
import { fetchTags } from '../utils/tagsApi'
import { KeywordSection, type KeywordTag } from './KeywordSection'
import { resizeImageToBlobForAnalyze } from '../utils/cropImageToBlob'
import { resizeImageFile } from '../utils/resizeImageFile'
import { CATEGORY_LABELS, CATEGORY_NAME_TO_ID, categoryNameI18nKey } from '../utils/codeConstants'
import {
  trackAiPrefillEvent,
  compareAiPrefill,
  trackParentFallbackEvents,
  trackExifRuleFiredEvents,
} from '../utils/aiPrefillAnalytics'

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { CategoryIcon } from './CategoryIcon'
import { Checkbox } from './ui/checkbox'
import { Upload, X, Camera, MapPin, CameraIcon } from 'lucide-react'
import Cropper from 'react-easy-crop'
import type { Area } from 'react-easy-crop'
import { Progress } from './ui/progress'
import { motion, AnimatePresence } from 'motion/react'
import { PHOTO_CATEGORIES, PHOTO_UPLOAD, UPLOAD_STATUS } from '../utils/constants'
import { ApiError } from '../utils/apiClient'
import { notifyIfRateLimited } from '../utils/notifyIfRateLimited'
import { WeatherIcons } from './FilterIcons'
import { InlineMapPicker } from './InlineMapPicker'
import { getLastPickedLocation, setLastPickedLocation } from '../utils/lastPickedLocation'
import {
  WEATHER_OPTIONS as CODE_WEATHER_OPTIONS,
  WEATHER_LABELS,
  WEATHER_I18N_KEYS,
  DEVICE_TYPE_LABELS,
  DEVICE_TYPE_SMARTPHONE,
  DEVICE_TYPE_MIRRORLESS,
  DEVICE_TYPE_SLR,
  DEVICE_TYPE_COMPACT,
  DEVICE_TYPE_FILM,
  DEVICE_TYPE_OTHER,
  SHOT_AT_OFFSET_SOURCE_EXIF,
} from '../utils/codeConstants'
import { extractExif, type ExifData, type PhotoRejectReason } from '../utils/extractExif'
import { trackPhotoSelectRejected } from '../utils/photoSelectAnalytics'
import { formatShotAt } from '../utils/formatShotAt'
import { geoDistance, MAX_GPS_DISTANCE_METERS } from '../utils/geoDistance'
import { SearchBoxCore, SessionToken } from '@mapbox/search-js-core'
import { MAPBOX_ACCESS_TOKEN } from '../config/mapbox'
import { sortSuggestionsByRelevance } from '../utils/sortSuggestions'
import { MAPBOX_LANGUAGE_MAP, type SupportedLanguage } from '../i18n'

/**
 * PhotoContributionDialog コンポーネント
 * Spec#27: パネル・ダイアログ群の移行
 * Spec#41: EXIF情報の自動抽出
 *
 * 写真投稿ダイアログ - design-assetsベースでS3 Presigned URL連携を統合
 *
 * ダイアログ構造: 固定ヘッダー + スクロール可能なフォーム部分
 * iOS Safariのfixed+transformスクロール問題を回避するため、
 * DialogContentのoverflow-y-autoではなく内部divでスクロールを管理する
 */

// Spec#87: 天気・機材種別の選択肢は codeConstants から取得
// Spec#67: 機材種別は投稿数の多い順に並び替え
const DEVICE_TYPE_OPTIONS = [
  { value: DEVICE_TYPE_SMARTPHONE, label: DEVICE_TYPE_LABELS[DEVICE_TYPE_SMARTPHONE] },
  { value: DEVICE_TYPE_MIRRORLESS, label: DEVICE_TYPE_LABELS[DEVICE_TYPE_MIRRORLESS] },
  { value: DEVICE_TYPE_SLR, label: DEVICE_TYPE_LABELS[DEVICE_TYPE_SLR] },
  { value: DEVICE_TYPE_COMPACT, label: DEVICE_TYPE_LABELS[DEVICE_TYPE_COMPACT] },
  { value: DEVICE_TYPE_FILM, label: DEVICE_TYPE_LABELS[DEVICE_TYPE_FILM] },
  { value: DEVICE_TYPE_OTHER, label: DEVICE_TYPE_LABELS[DEVICE_TYPE_OTHER] },
] as const

const DEVICE_TYPE_I18N_KEYS: Record<number, string> = {
  [DEVICE_TYPE_SMARTPHONE]: 'deviceType.smartphone',
  [DEVICE_TYPE_MIRRORLESS]: 'deviceType.mirrorless',
  [DEVICE_TYPE_SLR]: 'deviceType.slr',
  [DEVICE_TYPE_COMPACT]: 'deviceType.compact',
  [DEVICE_TYPE_FILM]: 'deviceType.film',
  [DEVICE_TYPE_OTHER]: 'deviceType.other',
}

/** Spec#161: 投稿に使えない写真を選んだときのメッセージ */
const PHOTO_REJECT_I18N_KEYS: Record<PhotoRejectReason, string> = {
  no_taken_at: 'photo.takenAtMissingError',
  invalid_taken_at: 'photo.takenAtInvalidError',
  read_failed: 'photo.exifReadFailedError',
  broken_file: 'photo.brokenFileError',
}

// 施設名・店名の検索候補型
interface PlaceNameSuggestion {
  name: string
  full_address?: string
  mapbox_id: string
}

// 施設名検索のデバウンス時間
const PLACE_NAME_DEBOUNCE_MS = 300

interface PhotoContributionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit?: (data: {
    file: File
    placeName?: string
    categories: string[]
    position: { lat: number; lng: number }
    weather?: number
    takenAt: string
    /** Spec#161: takenAt の UTC オフセット（分）。読み取れなかった写真では、出どころと一緒に undefined になる */
    takenAtOffsetMinutes?: number
    /** Spec#161: オフセットの出どころのコード */
    takenAtOffsetSource?: number
    deviceType: number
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
    cropCenterX?: number
    cropCenterY?: number
    cropZoom?: number
    /** Spec#146: 撮影場所が EXIF GPS 由来か（EXIF に GPS があり初期配置に使った場合 true） */
    locationFromExif?: boolean
    /** Spec#119: AI 解析で発行された analyzeToken（任意）。バックエンドが photo_ai_predictions に紐づける */
    analyzeToken?: string
    /** Spec#135: 最終的にユーザーが選んだキーワード ID 全件（AI + 手動の両方） */
    tagIds?: number[]
    /** Spec#135: tagIds のうち元々 AI 提案だった subset。assigned_by 判定に使う */
    aiOriginatedTagIds?: number[]
  }) => Promise<void>
}

type UploadStatus = 'idle' | 'uploading' | 'success' | 'error' | 'auth_error'

/** アップロードステータスに対応する背景色クラスを返す */
function getUploadStatusBgColor(status: UploadStatus): string {
  if (status === 'error' || status === 'auth_error') return 'bg-red-500'
  if (status === 'success') return 'bg-gray-900'
  return 'bg-white'
}

export function PhotoContributionDialog({
  open,
  onOpenChange,
  onSubmit,
}: Readonly<PhotoContributionDialogProps>) {
  const { t, i18n } = useTranslation()
  const mapboxLang = MAPBOX_LANGUAGE_MAP[i18n.language as SupportedLanguage] || 'en'
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string>('')
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  // Spec#158: ダイアログは開くたびに再マウントされるため、初期ピンに「前回選択位置」を seed する。
  // 記憶が無ければ null（＝InlineMapPicker 側の現在位置→東京駅フォールバックに委ねる）。
  // GPS 付き写真を選ぶと後段（handlePhotoSelect）で GPS 地点に上書きされる。
  const [pinPosition, setPinPosition] = useState<{ lat: number; lng: number } | null>(() => getLastPickedLocation())
  // Spec#158: ユーザーが能動的に選んだ最新位置（検索・ドラッグ・現在地）。閉じる時にこれを記憶する。
  // 自動現在地寄せや seed 由来の位置は入らない（onUserPositionChange が能動選択のみ発火するため）。
  const lastUserPickedRef = useRef<{ lat: number; lng: number } | null>(null)
  const [selectedWeather, setSelectedWeather] = useState<number | ''>('')
  const [selectedDeviceType, setSelectedDeviceType] = useState<number | ''>('')
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>('idle')
  const [uploadProgress, setUploadProgress] = useState(0)
  const [exifData, setExifData] = useState<ExifData | null>(null)
  const [placeName, setPlaceName] = useState('')
  const [placeNameSuggestions, setPlaceNameSuggestions] = useState<PlaceNameSuggestion[]>([])
  const [isPlaceNameDropdownOpen, setIsPlaceNameDropdownOpen] = useState(false)
  const [crop, setCrop] = useState({ x: 0, y: 0 })
  const [cropZoom, setCropZoom] = useState(1)
  const [croppedArea, setCroppedArea] = useState<Area | null>(null)
  // Spec#131（モバイル枠表示修正）: react-easy-crop の auto-computed cropSize は
  // 短辺の浮動小数（端数あり）となりやすく、retina + iOS Safari でアンチエイリアスに
  // より枠線が視認できない事象が発生する。onMediaLoaded から取得した短辺を整数値に
  // 切り捨てて cropSize プロパティへ明示指定することで、サブピクセル要因を排除する。
  const [croppedAreaSize, setCroppedAreaSize] = useState<{ width: number; height: number } | null>(null)
  // Spec#119: AI プリフィル関連
  const [analyzeToken, setAnalyzeToken] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [aiPrefillApplied, setAiPrefillApplied] = useState(false)
  // Spec#119: GA4 accepted/modified 判定用に AI 元結果を保持
  const aiOriginalResponseRef = useRef<PhotoAnalyzeResponse | null>(null)
  // Spec#135: キーワード関連
  const [allTags, setAllTags] = useState<KeywordTag[]>([])
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([])
  // AI 提案として元々付いていた tag_id（後で assigned_by 判定に使う）
  const aiSuggestedTagIdsRef = useRef<Set<number>>(new Set())
  // Spec#142: 解析(runAnalyze)は previewUrl 変化で発火し、extractExif の完了と順序保証が無い。
  // EXIF を state 経由で渡すと未設定のまま解析が走る恐れがあるため、ref 経由で直接渡す（競合回避）。
  const exifForAnalyzeRef = useRef<ExifData | null>(null)
  // Spec#142: applyAiPrefill の sortOrder タイブレーク用に最新の allTags を ref で参照する。
  const allTagsRef = useRef<KeywordTag[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Spec#161: 読み取り中に別の写真を選んだり画面を閉じたりしたら、前の写真の結果を捨てるための通し番号
  const fileSelectionIdRef = useRef(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Spec#119: AI analyze の AbortController
  const analyzeAbortRef = useRef<AbortController | null>(null)

  // スクロール時の選択取り消し機構（モバイルタッチ対応）
  const lastToggleRef = useRef<(() => void) | null>(null)
  const handleScrollDuringToggle = useCallback(() => {
    if (lastToggleRef.current) {
      lastToggleRef.current()
      lastToggleRef.current = null
    }
  }, [])
  const handlePointerUp = useCallback(() => {
    lastToggleRef.current = null
  }, [])

  // 施設名検索用SearchBoxCore
  const placeNameSearchBox = useMemo(() => {
    if (MAPBOX_ACCESS_TOKEN) {
      return new SearchBoxCore({ accessToken: MAPBOX_ACCESS_TOKEN })
    }
    return null
  }, [])
  const placeNameSessionTokenRef = useRef(new SessionToken())
  const placeNameDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Spec#161: アンマウント後に届いた読み取り結果で、メッセージや計測を出さない
  useEffect(() => {
    return () => {
      fileSelectionIdRef.current += 1
    }
  }, [])

  // アンマウント時にステータスタイマーをクリア
  useEffect(() => {
    return () => {
      if (statusTimerRef.current) {
        clearTimeout(statusTimerRef.current)
      }
    }
  }, [])

  // Spec#158: 閉じる（＝アンマウント）時に、ユーザーが能動的に選んだ最後の位置を記憶する。
  // 投稿成功の close（resetForm→onOpenChange）・キャンセル close の両方で必ず走るため取りこぼさない。
  useEffect(() => {
    return () => {
      if (lastUserPickedRef.current) {
        setLastPickedLocation(lastUserPickedRef.current)
      }
    }
  }, [])

  // ダイアログが閉じたら入力内容を全てリセット
  useEffect(() => {
    if (!open) {
      fileSelectionIdRef.current += 1
      setSelectedFile(null)
      setPreviewUrl('')
      setSelectedCategories([])
      setPinPosition(null)
      setSelectedWeather('')
      setSelectedDeviceType('')
      setUploadStatus('idle')
      setUploadProgress(0)
      setExifData(null)
      setPlaceName('')
      setPlaceNameSuggestions([])
      setIsPlaceNameDropdownOpen(false)
      setCrop({ x: 0, y: 0 })
      setCropZoom(1)
      setCroppedArea(null)
      setCroppedAreaSize(null)
      // Spec#119: AI プリフィル関連の state と AbortController をリセット
      setAnalyzeToken(null)
      setIsAnalyzing(false)
      setAiPrefillApplied(false)
      if (analyzeAbortRef.current) {
        analyzeAbortRef.current.abort()
        analyzeAbortRef.current = null
      }
    }
  }, [open])

  // Spec#135: ダイアログを開いたタイミングで全アクティブタグを取得（KeywordSection 用）
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    fetchTags(i18n.language, { signal: controller.signal })
      .then((res) => setAllTags(res.tags))
      .catch(() => {
        // 取得失敗は静かに無視（キーワードセクションは AI 提案だけでも動作する）
      })
    return () => controller.abort()
  }, [open, i18n.language])

  // Spec#142: applyAiPrefill が常に最新の allTags を参照できるよう ref に同期する。
  useEffect(() => {
    allTagsRef.current = allTags
  }, [allTags])

  // Spec#119（仕様変更）: AI 解析対象を「トリミング前の画像全体」に変更したため、
  // トリミング操作（cropComplete）では解析を発火させず、ファイル選択直後の 1 回だけ実行する。
  useEffect(() => {
    if (!previewUrl) return
    runAnalyze(previewUrl)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewUrl])

  /**
   * AI 解析を実行する。進行中の analyze は AbortController でキャンセル。
   * 失敗時は黙って続行（Phase 9 でトースト追加予定）。
   *
   * Spec#119（仕様変更）: 解析対象はトリミング前の全体画像。area 引数は廃止。
   */
  const runAnalyze = useCallback(async (imageSrc: string) => {
    // 進行中の analyze をキャンセル
    if (analyzeAbortRef.current) {
      analyzeAbortRef.current.abort()
    }
    const controller = new AbortController()
    analyzeAbortRef.current = controller

    setIsAnalyzing(true)
    try {
      const blob = await resizeImageToBlobForAnalyze(imageSrc)
      if (controller.signal.aborted) return

      // Spec#142: ref 経由で保持した EXIF をフォーム値として送る（dateTimeOriginal は takenAt）
      const exif = exifForAnalyzeRef.current
      const response = await analyzePhoto(blob, {
        signal: controller.signal,
        exif: exif
          ? {
              focalLength35mm: exif.focalLength35mm,
              iso: exif.iso,
              exposureTimeSeconds: exif.exposureTimeSeconds,
              dateTimeOriginal: exif.takenAt,
              gpsAltitude: exif.gpsAltitude,
            }
          : undefined,
      })
      if (controller.signal.aborted) return

      applyAiPrefill(response)
    } catch (error) {
      // AbortError は意図的なキャンセルなので無視。
      // 他のエラー（ネットワーク・5xx 等）はトースト通知でユーザーに案内する
      // （Spec#119 4.6: フォームは空欄のまま手動入力でフォロー）。
      if (!isAbortError(error)) {
        toast.error(t('aiPrefill.error'))
        trackAiPrefillEvent('ai_prefill_failed', {
          error_type: error instanceof Error ? error.name : 'unknown',
        })
      }
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null
        setIsAnalyzing(false)
      }
    }
  }, [])

  /**
   * AI レスポンスを state に反映する。空結果の場合はバナーを表示しない。
   */
  const applyAiPrefill = useCallback((response: PhotoAnalyzeResponse) => {
    if (response.analyzeToken) {
      setAnalyzeToken(response.analyzeToken)
    }
    // accepted/modified 判定用に AI 元結果を保持
    aiOriginalResponseRef.current = response

    const prefillCategoryNames = response.categories
      .map((id) => CATEGORY_LABELS[id])
      .filter((name): name is string => Boolean(name))

    if (prefillCategoryNames.length > 0) {
      // Spec#159 ②: AI は最高信頼度の1件のみ返す。単一選択なので置き換える。
      setSelectedCategories([prefillCategoryNames[0]])
    }

    if (response.weather) {
      setSelectedWeather(response.weather)
    }

    // バナーは「実際にプリフィルが発生した」場合のみ表示
    if (prefillCategoryNames.length > 0 || response.weather) {
      setAiPrefillApplied(true)
      trackAiPrefillEvent('ai_prefill_shown', {
        categories_count: prefillCategoryNames.length,
        weather_filled: response.weather !== null,
      })
    }

    // Spec#132: 観測イベント（親フォールバック / EXIF ルール発火）を GA4 へ送信
    trackParentFallbackEvents(response.parentFallbacks)
    trackExifRuleFiredEvents(response.exifRulesFired)

    // AI 提案キーワードをデフォルトで「選択中の詳細カテゴリー」に追加する
    // (旧: AI 提案エリアに別表示していたが、エリアを廃止して選択中に統合)
    const suggested = response.suggestedTags ?? []
    if (suggested.length > 0) {
      // Spec#142: AI 提案を confidence 降順 → sortOrder 昇順 → slug 昇順でソートし、上位 3 件のみ採用
      const tagMetaById = new Map(allTagsRef.current.map((tg) => [tg.tagId, tg]))
      const sorted = [...suggested].sort((a, b) => {
        if (a.confidence !== b.confidence) return b.confidence - a.confidence
        const aOrder = tagMetaById.get(a.tagId)?.sortOrder ?? 9999
        const bOrder = tagMetaById.get(b.tagId)?.sortOrder ?? 9999
        if (aOrder !== bOrder) return aOrder - bOrder
        return a.slug.localeCompare(b.slug)
      })
      const top3Ids = sorted.slice(0, 3).map((s) => s.tagId)
      // assigned_by 判定 (Spec#132 telemetry) に AI 提案 ID を記録
      aiSuggestedTagIdsRef.current = new Set(top3Ids)
      setSelectedTagIds((prev) => Array.from(new Set([...prev, ...top3Ids])).slice(0, 3))
    }
  }, [])

  // ダイアログ表示時にスクロール位置を先頭にリセット
  useEffect(() => {
    if (!open) return
    const scrollToTop = () => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0
      }
    }
    // ダイアログのアニメーション完了後にリセット（複数回試行）
    scrollToTop()
    const t1 = setTimeout(scrollToTop, 50)
    const t2 = setTimeout(scrollToTop, 150)
    const t3 = setTimeout(scrollToTop, 300)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      clearTimeout(t3)
    }
  }, [open])

  const handleCropComplete = useCallback((croppedArea: Area, _croppedAreaPixels: Area) => {
    setCroppedArea(croppedArea)
  }, [])

  /** 選んだ写真を使えないときに、メッセージを出して選択を取り消す。 */
  const rejectFile = (message: string) => {
    toast.error(message)
    // 空に戻さないと、同じ写真を選び直したときに change イベントが起きず、何も反応しない
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  /** 大きさと形式を確かめる。問題があればメッセージを、なければ null を返す。 */
  const findFileError = (file: File): string | null => {
    if (file.size > PHOTO_UPLOAD.MAX_FILE_SIZE) {
      return t('photo.fileSizeError', { maxSize: PHOTO_UPLOAD.MAX_FILE_SIZE_DISPLAY })
    }
    if (!PHOTO_UPLOAD.ALLOWED_FILE_TYPES.includes(file.type as typeof PHOTO_UPLOAD.ALLOWED_FILE_TYPES[number])) {
      return t('photo.fileFormatError')
    }
    return null
  }

  /** 投稿に使える写真を画面に入れる。 */
  const applySelectedPhoto = (file: File, exif: ExifData) => {
    setSelectedFile(file)
    setExifData(exif)
    // Spec#142: 解析に EXIF を渡すため、preview を出す前に ref に保持する。
    // （runAnalyze は previewUrl 変化で発火するため、state 経由だと未設定のまま走る恐れがある）
    exifForAnalyzeRef.current = exif

    // Spec#46: スマートフォン判定時に機材種別を自動選択
    if (exif.isSmartphone) {
      setSelectedDeviceType(DEVICE_TYPE_SMARTPHONE)
    }

    // GPS座標がEXIFに含まれる場合はピンを自動配置
    if (exif.latitude != null && exif.longitude != null) {
      setPinPosition({ lat: exif.latitude, lng: exif.longitude })
    } else if (!pinPosition) {
      setPinPosition({ lat: 35.6812, lng: 139.7671 })
    }

    // 最後に preview を設定 → runAnalyze が発火し exifForAnalyzeRef を読む
    setPreviewUrl(URL.createObjectURL(file))
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    fileSelectionIdRef.current += 1
    const selectionId = fileSelectionIdRef.current

    const fileError = findFileError(file)
    if (fileError) {
      rejectFile(fileError)
      return
    }

    const result = await extractExif(file)
    if (selectionId !== fileSelectionIdRef.current) return

    if (result.status === 'rejected') {
      rejectFile(t(PHOTO_REJECT_I18N_KEYS[result.reason]))
      trackPhotoSelectRejected(result.reason, file.type)
      return
    }
    applySelectedPhoto(file, result.exif)
  }

  // Spec#159 ②: カテゴリーは単一選択（ラジオ相当）。選んだ1つに置き換える。
  const handleCategoryToggle = (category: string) => {
    setSelectedCategories((prev) => {
      lastToggleRef.current = () => setSelectedCategories(prev)
      return [category]
    })
  }

  // 施設名・店名の検索ハンドラー（デバウンス付き）
  const handlePlaceNameSearch = useCallback((value: string) => {
    setPlaceName(value)

    if (placeNameDebounceRef.current) {
      clearTimeout(placeNameDebounceRef.current)
    }

    if (!value.trim() || !placeNameSearchBox) {
      setPlaceNameSuggestions([])
      setIsPlaceNameDropdownOpen(false)
      return
    }

    placeNameDebounceRef.current = setTimeout(async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const options: any = {
          sessionToken: placeNameSessionTokenRef.current,
          language: mapboxLang,
          types: 'poi',
        }

        if (pinPosition) {
          options.proximity = [pinPosition.lng, pinPosition.lat]
        }

        const result = await placeNameSearchBox.suggest(value, options)
        const items = sortSuggestionsByRelevance((result.suggestions || []) as PlaceNameSuggestion[], value)
        setPlaceNameSuggestions(items)
        setIsPlaceNameDropdownOpen(items.length > 0)
      } catch {
        setPlaceNameSuggestions([])
        setIsPlaceNameDropdownOpen(false)
      }
    }, PLACE_NAME_DEBOUNCE_MS)
  }, [placeNameSearchBox, pinPosition])

  // 施設名候補の選択ハンドラー
  const handleSelectPlaceNameSuggestion = useCallback((suggestion: PlaceNameSuggestion) => {
    setPlaceName(suggestion.name)
    setPlaceNameSuggestions([])
    setIsPlaceNameDropdownOpen(false)
    placeNameSessionTokenRef.current = new SessionToken()
  }, [])

  // 施設名ドロップダウンの外側クリックで閉じる
  useEffect(() => {
    if (!isPlaceNameDropdownOpen) return
    const handleClick = () => setIsPlaceNameDropdownOpen(false)
    document.addEventListener('click', handleClick)
    return () => document.removeEventListener('click', handleClick)
  }, [isPlaceNameDropdownOpen])

  const handleSubmit = async () => {
    // バリデーション
    if (!selectedFile || !exifData) {
      toast.error(t('photo.photoRequiredError'))
      return
    }
    if (!pinPosition) {
      toast.error(t('photo.locationError'))
      return
    }

    // アップロード処理
    setUploadStatus('uploading')
    setUploadProgress(0)

    // プログレスバーのアニメーション
    const interval = setInterval(() => {
      setUploadProgress((prev) => {
        if (prev >= 100) {
          clearInterval(interval)
          return 100
        }
        return prev + UPLOAD_STATUS.PROGRESS_INCREMENT
      })
    }, UPLOAD_STATUS.PROGRESS_INTERVAL)

    try {
      // Spec#119: AI 採用/修正イベントを onSubmit 直前に送信
      const aiOriginal = aiOriginalResponseRef.current
      if (aiOriginal && analyzeToken) {
        const userCategoryIds = selectedCategories
          .map((name) => CATEGORY_NAME_TO_ID[name])
          .filter((id): id is number => typeof id === 'number')
        const comparison = compareAiPrefill({
          aiCategories: aiOriginal.categories,
          aiWeather: aiOriginal.weather,
          userCategories: userCategoryIds,
          userWeather: selectedWeather === '' ? null : selectedWeather,
        })
        if (comparison.isModified) {
          trackAiPrefillEvent('ai_prefill_modified', {
            modification_type: comparison.modificationType,
            user_diff_flag: comparison.userDiffFlag,
          })
        } else {
          trackAiPrefillEvent('ai_prefill_accepted')
        }
      }

      // 50MB 超は長辺 4000px にリサイズして送信（multipart 上限 50MB の保険）
      const fileToSend = selectedFile.size > PHOTO_UPLOAD.AUTO_RESIZE_THRESHOLD
        ? await resizeImageFile(selectedFile, PHOTO_UPLOAD.AUTO_RESIZE_MAX_DIMENSION)
        : selectedFile

      if (onSubmit) {
        await onSubmit({
          file: fileToSend,
          placeName: placeName || undefined,
          categories: selectedCategories,
          position: pinPosition,
          weather: selectedWeather || undefined,
          takenAt: exifData.takenAt,
          takenAtOffsetMinutes: exifData.takenAtOffsetMinutes,
          takenAtOffsetSource: exifData.takenAtOffsetMinutes === undefined ? undefined : SHOT_AT_OFFSET_SOURCE_EXIF,
          deviceType: selectedDeviceType as number,
          exif: {
            cameraBody: exifData.cameraBody,
            cameraLens: exifData.cameraLens,
            focalLength35mm: exifData.focalLength35mm,
            fValue: exifData.fValue,
            iso: exifData.iso,
            shutterSpeed: exifData.shutterSpeed,
            imageWidth: exifData.imageWidth,
            imageHeight: exifData.imageHeight,
          },
          cropCenterX: croppedArea ? (croppedArea.x + croppedArea.width / 2) / 100 : 0.5,
          cropCenterY: croppedArea ? (croppedArea.y + croppedArea.height / 2) / 100 : 0.5,
          cropZoom,
          locationFromExif,
          analyzeToken: analyzeToken ?? undefined,
          tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
          aiOriginatedTagIds: selectedTagIds.length > 0
            ? selectedTagIds.filter((id) => aiSuggestedTagIdsRef.current.has(id))
            : undefined,
        })
      }

      clearInterval(interval)
      setUploadProgress(100)
      setUploadStatus('success')

      // 成功後にダイアログを閉じてリセット
      statusTimerRef.current = setTimeout(() => {
        resetForm()
        onOpenChange(false)
      }, UPLOAD_STATUS.SUCCESS_CLOSE_DELAY)
    } catch (error) {
      clearInterval(interval)

      // 認証エラーの場合はダイアログを閉じる（App側でログイン画面へ遷移）
      if (error instanceof ApiError && error.isUnauthorized) {
        setUploadStatus('auth_error')
        statusTimerRef.current = setTimeout(() => {
          resetForm()
        }, UPLOAD_STATUS.ERROR_RESET_DELAY)
        return
      }

      notifyIfRateLimited(error, t)
      setUploadStatus('error')

      // エラー後にリセット
      statusTimerRef.current = setTimeout(() => {
        setUploadStatus('idle')
        setUploadProgress(0)
      }, UPLOAD_STATUS.ERROR_RESET_DELAY)
    }
  }

  const resetForm = () => {
    setSelectedFile(null)
    setPreviewUrl('')
    setPlaceName('')
    setPlaceNameSuggestions([])
    setIsPlaceNameDropdownOpen(false)
    setSelectedCategories([])
    setPinPosition(null)
    setSelectedWeather('')
    setSelectedDeviceType('')
    setUploadStatus('idle')
    setUploadProgress(0)
    setExifData(null)
    setCrop({ x: 0, y: 0 })
    setCropZoom(1)
    setCroppedArea(null)
  }

  const handleRemovePhoto = () => {
    setSelectedFile(null)
    setPreviewUrl('')
    setPlaceName('')
    setPlaceNameSuggestions([])
    setIsPlaceNameDropdownOpen(false)
    setSelectedCategories([])
    setPinPosition(null)
    setSelectedWeather('')
    setSelectedDeviceType('')
    setExifData(null)
    setCrop({ x: 0, y: 0 })
    setCropZoom(1)
    setCroppedArea(null)
    setAnalyzeToken(null)
    setIsAnalyzing(false)
    setAiPrefillApplied(false)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  // Spec#146: 撮影場所が EXIF GPS 由来か（EXIF に GPS があり初期配置に使った場合）
  const locationFromExif = exifData?.latitude != null && exifData?.longitude != null
  // GPS 写真はピンを GPS 地点から 1km 以内に制限する（検索・現在地ボタンでのすり抜けも弾く）
  const distanceFromGps = locationFromExif && pinPosition
    ? geoDistance(exifData!.latitude!, exifData!.longitude!, pinPosition.lat, pinPosition.lng)
    : null
  const tooFarFromGps = distanceFromGps !== null && distanceFromGps > MAX_GPS_DISTANCE_METERS

  const canSubmit = selectedFile && pinPosition && selectedCategories.length > 0
    && selectedDeviceType !== '' && !tooFarFromGps

  return (
    <Dialog open={open} onOpenChange={uploadStatus === 'uploading' ? undefined : onOpenChange}>
      <DialogContent
        className="max-h-[90vh]"
        style={{ display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', maxHeight: '90dvh' }}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {/* 固定ヘッダー（常時表示・スクロールしない） */}
        <div className="px-6 pt-6 pb-2 shrink-0">
          <DialogHeader>
            <DialogTitle>{t('photo.contributeTitle')}</DialogTitle>
            <DialogDescription className="sr-only">
              {t('photo.contributeDescription')}
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* スクロール可能なフォーム部分 */}
        <div
          ref={scrollRef}
          className="overflow-y-auto flex-1 px-6 pb-6"
          onScroll={handleScrollDuringToggle}
          onTouchMove={handleScrollDuringToggle}
          onPointerUp={handlePointerUp}
          style={{ WebkitOverflowScrolling: 'touch', overscrollBehaviorY: 'contain' }}
        >
          {/* Spec#119: AI プリフィル成功時の控えめなバナー（タイトル領域ではなくコンテンツの一部として表示）*/}
          {aiPrefillApplied && (
            <p
              data-testid="ai-prefill-banner"
              className="text-sm text-gray-500 mt-4"
            >
              {t('aiPrefill.banner')}
            </p>
          )}
          <div className="space-y-6 mt-4">
            {/* 写真選択 */}
            <div className="space-y-3">
              <Label className="text-base">{t('photo.photoRequired')}</Label>
              <div
                className={`border-2 border-dashed rounded-lg p-6 ${
                  !previewUrl ? 'cursor-pointer hover:border-gray-400 transition-colors' : ''
                }`}
                role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") fileInputRef.current?.click() }} onClick={() => {
                  if (!previewUrl) {
                    fileInputRef.current?.click()
                  }
                }}
              >
                {previewUrl ? (
                  <div className="relative">
                    <div data-testid="photo-crop-area" className="relative h-80 bg-gray-900">
                      <Cropper
                        image={previewUrl}
                        crop={crop}
                        zoom={cropZoom}
                        aspect={1}
                        // Spec#131 Cycle4: cover を撤回し既定の contain に戻す。
                        // コンテナ内に画像全体がスクロールなしで収まり、
                        // クロップ枠は画像の中に収まる形で表示される。
                        showGrid
                        // Spec#131（モバイル枠表示修正）: onMediaLoaded で得た mediaSize の
                        // 短辺を整数値に切り捨てて cropSize へ明示指定する（後述 onMediaLoaded 参照）。
                        cropSize={croppedAreaSize ?? undefined}
                        onMediaLoaded={(mediaSize) => {
                          const shortSide = Math.floor(Math.min(mediaSize.width, mediaSize.height))
                          setCroppedAreaSize({ width: shortSide, height: shortSide })
                        }}
                        onCropChange={setCrop}
                        onZoomChange={setCropZoom}
                        onCropComplete={handleCropComplete}
                        style={{
                          cropAreaStyle: {
                            border: '3px solid rgba(255, 255, 255, 0.5)',
                            // Spec#131: 二重防御の片方。下記 mediaStyle で画像の GPU 昇格を
                            // 抑止するのが本命だが、ブラウザの将来挙動変化に備えて z-index も明示。
                            zIndex: 1,
                          },
                          // Spec#131（モバイル枠表示修正・本命）: react-easy-crop の
                          // 既定 CSS `.reactEasyCrop_Image { will-change: transform; }` を
                          // インラインスタイル `willChange: 'auto'` で打ち消す。
                          // iOS Safari は will-change: transform で画像を GPU 合成レイヤーへ
                          // 昇格させ、z-index を無視して枠の上に描画してしまうことがある。
                          // GPU 昇格自体を抑止すれば DOM 順通り（画像 → 枠）の合成順となり、
                          // 枠が確実に画像の上に来る。
                          mediaStyle: {
                            willChange: 'auto',
                          },
                        }}
                      />
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-sm text-gray-500">{t('photo.zoom')}</span>
                      <input
                        type="range"
                        data-testid="crop-zoom-slider"
                        min={1}
                        max={3}
                        step={0.1}
                        value={cropZoom}
                        onChange={(e) => setCropZoom(Number(e.target.value))}
                        className="flex-1"
                      />
                    </div>
                    <Button
                      variant="destructive"
                      size="icon"
                      className="absolute top-2 right-2 z-20"
                      onClick={handleRemovePhoto}
                      aria-label={t('common.delete')}
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12">
                    <Upload className="w-12 h-12 text-gray-400 mb-4" />
                    <Button
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation()
                        fileInputRef.current?.click()
                      }}
                    >
                      {t('photo.selectPhoto')}
                    </Button>
                    <p className="text-sm text-gray-500 mt-2">
                      {t('photo.photoFormat', { maxSize: PHOTO_UPLOAD.MAX_FILE_SIZE_DISPLAY })}
                    </p>
                  </div>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/heic"
                  onChange={handleFileSelect}
                  className="hidden"
                />
              </div>
            </div>

            {/* EXIF情報表示 */}
            {exifData && (
              <div className="space-y-3">
                <Label className="text-base flex items-center gap-2">
                  <Camera className="w-4 h-4" />
                  {t('photo.cameraInfo')}
                </Label>
                <div className="bg-gray-50 rounded-lg p-4">
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
                    {/* Spec#161: 撮影日時はあとから直せないため、カメラの時計の狂いに投稿の前に気づけるようにする */}
                    <div>
                      <span className="text-gray-500">{t('photo.takenAt')}</span>
                      <p className="font-medium">{formatShotAt(exifData.takenAt, i18n.language)}</p>
                    </div>
                    {exifData.cameraBody && (
                      <div>
                        <span className="text-gray-500">{t('photo.camera')}</span>
                        <p className="font-medium">{exifData.cameraBody}</p>
                      </div>
                    )}
                    {exifData.cameraLens && (
                      <div>
                        <span className="text-gray-500">{t('photo.lens')}</span>
                        <p className="font-medium">{exifData.cameraLens}</p>
                      </div>
                    )}
                    {exifData.focalLength35mm != null && (
                      <div>
                        <span className="text-gray-500">{t('photo.focalLength')}</span>
                        <p className="font-medium">{exifData.focalLength35mm}mm</p>
                      </div>
                    )}
                    {exifData.fValue && (
                      <div>
                        <span className="text-gray-500">{t('photo.aperture')}</span>
                        <p className="font-medium">{exifData.fValue}</p>
                      </div>
                    )}
                    {exifData.shutterSpeed && (
                      <div>
                        <span className="text-gray-500">{t('photo.shutterSpeed')}</span>
                        <p className="font-medium">{exifData.shutterSpeed}</p>
                      </div>
                    )}
                    {exifData.iso != null && (
                      <div>
                        <span className="text-gray-500">{t('photo.iso')}</span>
                        <p className="font-medium">ISO {exifData.iso}</p>
                      </div>
                    )}
                    {exifData.imageWidth != null && exifData.imageHeight != null && (
                      <div>
                        <span className="text-gray-500">{t('photo.resolution')}</span>
                        <p className="font-medium">{exifData.imageWidth} x {exifData.imageHeight}</p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 位置情報 */}
            <div className="space-y-3">
              <Label className="text-base">{t('photo.locationRequired')}</Label>
              <div className="space-y-1">
                <p className="text-sm text-gray-500">
                  {t('photo.locationInstruction')}
                </p>
                <p className="text-sm text-gray-500">
                  {t('photo.locationAutoHint')}
                </p>
                {/* Spec#146: GPS 写真は GPS 地点から 1km 以内で微調整できる旨を案内 */}
                {locationFromExif && (
                  <p className="text-sm text-gray-500">
                    {t('photo.gpsLocationHint')}
                  </p>
                )}
              </div>
              <div className="border rounded-lg overflow-hidden h-[333px]">
                <InlineMapPicker
                  position={pinPosition}
                  onPositionChange={setPinPosition}
                  onUserPositionChange={(pos) => { lastUserPickedRef.current = pos }}
                />
              </div>
              {/* Spec#146: GPS 地点から 1km を超えると投稿不可（エラー表示） */}
              {tooFarFromGps && (
                <p className="text-sm text-red-600" data-testid="gps-too-far-error">
                  {t('photo.gpsTooFarError')}
                </p>
              )}
            </div>

            {/* 施設名・店名 */}
            <div className="space-y-3">
              <Label htmlFor="placeName" className="text-base flex items-center gap-2">
                <MapPin className="w-4 h-4" />
                {t('photo.locationName')}
              </Label>
              <div className="relative">
                <Input
                  id="placeName"
                  value={placeName}
                  onChange={(e) => handlePlaceNameSearch(e.target.value)}
                  placeholder={t('photo.locationNamePlaceholder')}
                  maxLength={PHOTO_UPLOAD.PLACE_NAME_MAX_LENGTH}
                />
                {isPlaceNameDropdownOpen && placeNameSuggestions.length > 0 && (
                  <ul className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {placeNameSuggestions.map((suggestion) => (
                      <li
                        key={suggestion.mapbox_id}
                        onMouseDown={(e) => e.preventDefault()}
                        role="option" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") handleSelectPlaceNameSuggestion(suggestion) }} onClick={() => handleSelectPlaceNameSuggestion(suggestion)}
                        className="px-3 py-2 text-sm cursor-pointer hover:bg-gray-50 border-b border-gray-100 last:border-b-0"
                      >
                        <div className="font-medium">{suggestion.name}</div>
                        {suggestion.full_address && (
                          <div className="text-xs text-gray-500">{suggestion.full_address}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <p className="text-sm text-gray-500">{placeName.length}/{PHOTO_UPLOAD.PLACE_NAME_MAX_LENGTH}{t('common.characters')}</p>
            </div>

            {/* カテゴリ選択 */}
            <div className="space-y-3 relative">
              <Label className="text-base">{t('photo.categoryRequired')}</Label>
              {/* Spec#119: AI 解析中はカテゴリ選択を無効化（スピナーで覆う） */}
              {isAnalyzing && (
                <div
                  data-testid="ai-analyzing-categories"
                  className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 rounded"
                >
                  <span className="text-sm text-gray-600">{t('aiPrefill.analyzing')}</span>
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {PHOTO_CATEGORIES.map((category) => (
                  <div
                    key={category}
                    className={`flex items-center space-x-3 border rounded-lg p-3 cursor-pointer transition-colors touch-manipulation select-none ${
                      selectedCategories.includes(category)
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                    role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") handleCategoryToggle(category) }} onPointerDown={(e) => { e.preventDefault(); handleCategoryToggle(category) }}
                  >
                    <Checkbox
                      checked={selectedCategories.includes(category)}
                      aria-label={t(categoryNameI18nKey(category))}
                      tabIndex={-1}
                      style={{ pointerEvents: 'none' }}
                    />
                    <CategoryIcon category={category} className="w-5 h-5" />
                    <Label className="cursor-pointer flex-1">
                      {t(categoryNameI18nKey(category))}
                    </Label>
                  </div>
                ))}
              </div>
            </div>

            {/* Spec#135: キーワード選択（カテゴリと機材種別の間に配置） */}
            <div className="space-y-3">
              <Label className="text-base">
                {t('keyword.sectionLabel', { defaultValue: '詳細カテゴリー（任意）' })}
              </Label>
              {/* Spec#141 Q2: 投稿フォームでは autoSelectByCategoryMode を渡さない (default false) */}
              <KeywordSection
                allTags={allTags}
                selectedCategoryCodes={selectedCategories
                  .map((name) => CATEGORY_NAME_TO_ID[name])
                  .filter((id): id is number => typeof id === 'number')}
                selectedTagIds={selectedTagIds}
                onSelectionChange={setSelectedTagIds}
                maxSelections={3}
                isSearchBoxVisible={false}
              />
            </div>

            {/* 機材種別選択 */}
            <div className="space-y-3">
              <Label className="text-base flex items-center gap-2">
                <CameraIcon className="w-4 h-4" />
                {t('photo.deviceTypeRequired')}
              </Label>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {DEVICE_TYPE_OPTIONS.map((option) => (
                  <div
                    key={option.value}
                    className={`flex items-center justify-center border rounded-lg p-3 cursor-pointer transition-colors touch-manipulation select-none ${
                      selectedDeviceType === option.value
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                    role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setSelectedDeviceType(option.value) }} onPointerDown={(e) => { e.preventDefault(); const prev = selectedDeviceType; setSelectedDeviceType(option.value); lastToggleRef.current = () => setSelectedDeviceType(prev) }}
                  >
                    <Label className="cursor-pointer">
                      {t(DEVICE_TYPE_I18N_KEYS[option.value] ?? option.label)}
                    </Label>
                  </div>
                ))}
              </div>
            </div>

            {/* 天気選択 */}
            <div className="space-y-3 relative">
              <Label className="text-base">{t('photo.weatherLabel')}</Label>
              {/* Spec#119: AI 解析中は天気選択を無効化（スピナーで覆う） */}
              {isAnalyzing && (
                <div
                  data-testid="ai-analyzing-weather"
                  className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 rounded"
                >
                  <span className="text-sm text-gray-600">{t('aiPrefill.analyzing')}</span>
                </div>
              )}
              <div className="grid grid-cols-4 gap-3">
                {CODE_WEATHER_OPTIONS.map((option) => {
                  const label = WEATHER_LABELS[option.value] ?? ''
                  const Icon = WeatherIcons[label]
                  return (
                    <div
                      key={option.value}
                      className={`flex items-center justify-center gap-2 border rounded-lg p-3 cursor-pointer transition-colors touch-manipulation select-none ${
                        selectedWeather === option.value
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                      role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setSelectedWeather(prev => prev === option.value ? '' : option.value) }} onPointerDown={(e) => { e.preventDefault(); const prev = selectedWeather; setSelectedWeather(p => p === option.value ? '' : option.value); lastToggleRef.current = () => setSelectedWeather(prev) }}
                    >
                      {Icon && <Icon className="w-5 h-5 shrink-0" />}
                      <Label className="cursor-pointer">
                        {t(WEATHER_I18N_KEYS[option.value] ?? label)}
                      </Label>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* 投稿ボタン */}
            <div className="flex gap-3 pt-6">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => onOpenChange(false)}
                disabled={uploadStatus === 'uploading'}
              >
                {t('common.cancel')}
              </Button>
              <Button
                className="flex-1"
                onClick={handleSubmit}
                disabled={!canSubmit || uploadStatus === 'uploading'}
              >
                {t('photo.post')}
              </Button>
            </div>
          </div>
        </div>

        {/* アップロード状態オーバーレイ */}
        <AnimatePresence>
          {uploadStatus !== 'idle' && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className="fixed inset-x-0 bottom-0 z-50 p-6"
            >
              <div
                className={`max-w-md mx-auto rounded-lg shadow-2xl px-6 py-4 ${getUploadStatusBgColor(uploadStatus)}`}
              >
                <div className="space-y-3">
                  <p
                    className={`text-center ${
                      uploadStatus === 'error' || uploadStatus === 'success' || uploadStatus === 'auth_error'
                        ? 'text-white'
                        : 'text-gray-900'
                    }`}
                  >
                    {uploadStatus === 'uploading' && t('photo.uploading')}
                    {uploadStatus === 'success' && t('photo.uploadComplete')}
                    {uploadStatus === 'auth_error' && t('photo.sessionExpired')}
                    {uploadStatus === 'error' && t('photo.uploadError')}
                  </p>
                  {uploadStatus === 'uploading' && (
                    <Progress value={uploadProgress} className="h-2" />
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  )
}
