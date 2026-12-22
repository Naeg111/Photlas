/**
 * Spec#119: AI プリフィルの GA4 イベント送信ユーティリティ。
 *
 * GA4 + Consent Mode（CookieConsentBanner.tsx 参照）が既に組み込まれている前提で、
 * AI プリフィルの表示・採用・修正・失敗を計測する。
 *
 * gtag 未定義時もクラッシュしないようガードしている（registrationWallAnalytics と同じパターン）。
 */

export type AiPrefillEvent =
  | 'ai_prefill_shown'
  | 'ai_prefill_accepted'
  | 'ai_prefill_modified'
  | 'ai_prefill_failed'
  // Spec#132: AI 解析の観測イベント
  | 'ai_parent_fallback_used'
  | 'ai_exif_rule_fired'

/** 直した項目の組み合わせ。both は「カテゴリーと天気」（Spec#119 からの値）、keyword は詳細カテゴリー（Spec#162） */
export type AiPrefillModificationType =
  | 'category'
  | 'weather'
  | 'both'
  | 'keyword'
  | 'category_keyword'
  | 'weather_keyword'
  | 'all'

/**
 * AI 結果と最終ユーザー選択の比較入力。
 * Spec#162: AI が埋めなかった項目（空・null）は比べない。
 */
export interface AiPrefillComparisonInput {
  /** AI が埋めたカテゴリコード（200番台） */
  aiCategories: number[]
  /** AI が埋めた天候コード（400番台、埋めていなければ null） */
  aiWeather: number | null
  /** AI が埋めた詳細カテゴリーの ID */
  aiTagIds?: number[]
  /** 投稿時のユーザー選択カテゴリコード（200番台） */
  userCategories: number[]
  /** 投稿時のユーザー選択天候コード（400番台、未選択は null） */
  userWeather: number | null
  /** 投稿時の詳細カテゴリーの ID */
  userTagIds?: number[]
}

export interface AiPrefillComparisonResult {
  /** ユーザーが AI 提案を修正したか */
  isModified: boolean
  /** 修正の種類。{@code isModified=false} なら null */
  modificationType: AiPrefillModificationType | null
  /**
   * Spec#119 3.3: ユーザー選択カテゴリと AI 予測カテゴリの「重複ゼロ」フラグ。
   * バックエンドの user_diff_flag と同じロジック:
   * - AI 予測が空 → false（比較対象なし）
   * - AI とユーザーの集合に1つでも重複 → false
   * - 重複ゼロ → true
   */
  userDiffFlag: boolean
}

/**
 * AI プリフィルの GA4 イベントを送信する。
 *
 * @param eventName イベント名
 * @param params    イベントパラメータ（任意）
 */
export function trackAiPrefillEvent(
  eventName: AiPrefillEvent,
  params?: Record<string, unknown>
): void {
  if (typeof gtag === 'function') {
    gtag('event', eventName, params)
  }
}

function isSameSet(a: readonly number[], b: readonly number[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  return setA.size === setB.size && [...setA].every((value) => setB.has(value))
}

/** 直した項目（順に、カテゴリー・天気・詳細カテゴリー）の組み合わせを、計測の値にする */
function toModificationType(
  isCategoryModified: boolean,
  isWeatherModified: boolean,
  isKeywordModified: boolean
): AiPrefillModificationType | null {
  if (isCategoryModified && isWeatherModified) return isKeywordModified ? 'all' : 'both'
  if (isCategoryModified) return isKeywordModified ? 'category_keyword' : 'category'
  if (isWeatherModified) return isKeywordModified ? 'weather_keyword' : 'weather'
  return isKeywordModified ? 'keyword' : null
}

/**
 * AI が埋めた値と、投稿する値を比べて、accepted / modified の判定に使う情報を返す。
 */
export function compareAiPrefill(input: AiPrefillComparisonInput): AiPrefillComparisonResult {
  const { aiCategories, aiWeather, aiTagIds = [], userCategories, userWeather, userTagIds = [] } = input
  const modificationType = toModificationType(
    aiCategories.length > 0 && !isSameSet(aiCategories, userCategories),
    aiWeather !== null && aiWeather !== userWeather,
    aiTagIds.length > 0 && !isSameSet(aiTagIds, userTagIds)
  )
  if (modificationType === null) return { isModified: false, modificationType, userDiffFlag: false }

  const hasCommonCategory = aiCategories.some((code) => userCategories.includes(code))
  return {
    isModified: true,
    modificationType,
    userDiffFlag: aiCategories.length > 0 && !hasCommonCategory,
  }
}

// ========== Spec#132: AI 解析の観測イベント ==========

/**
 * Spec#132: 親ラベル経由でカテゴリマッピングが成立した発火イベント。
 * バックエンドの ParentFallback DTO と1対1対応。
 */
export interface ParentFallback {
  /** 辞書未マッチだった子ラベル名（例: "Husky"） */
  childLabel: string
  /** 親フォールバックで採用された親ラベル名（例: "Dog"） */
  parentLabel: string
  /** マッピング先 Photlas カテゴリコード（例: 207） */
  categoryCode: number
}

/**
 * Spec#132: EXIF ベースのスコア補正ルール (R1〜R5) 発火イベント。
 * バックエンドの ExifRuleFire DTO と1対1対応。
 */
export interface ExifRuleFire {
  /** "R1" 〜 "R5" のいずれか */
  rule: string
  /** 加算対象カテゴリコード */
  categoryCode: number
  /** 加算値（例: R1=30, R3=10） */
  boostValue: number
  /** Rekognition 未検出カテゴリに新規候補として追加した場合 true */
  createdNewCandidate: boolean
}

/**
 * バックエンドが返した parentFallbacks 配列を走査し、各イベントを GA4 へ送信する。
 * 空配列の場合は何もしない。
 */
export function trackParentFallbackEvents(parentFallbacks: ParentFallback[]): void {
  for (const fb of parentFallbacks) {
    trackAiPrefillEvent('ai_parent_fallback_used', {
      child_label: fb.childLabel,
      parent_label: fb.parentLabel,
      category_code: fb.categoryCode,
    })
  }
}

/**
 * バックエンドが返した exifRulesFired 配列を走査し、各イベントを GA4 へ送信する。
 * 空配列の場合は何もしない。
 */
export function trackExifRuleFiredEvents(exifRulesFired: ExifRuleFire[]): void {
  for (const fire of exifRulesFired) {
    trackAiPrefillEvent('ai_exif_rule_fired', {
      rule: fire.rule,
      category_code: fire.categoryCode,
      boost_value: fire.boostValue,
      created_new_candidate: fire.createdNewCandidate,
    })
  }
}
