/**
 * Spec#87: 桁区切り数値コード定数
 *
 * バックエンドのCodeConstants.javaと同一の値を定義。
 * APIレスポンスの数値コードを表示文字列に変換するマッピングも提供する。
 *
 * 100番台: User.role
 * 200番台: Category.id
 * 300番台: Photo.time_of_day
 * 400番台: Photo.weather
 * 500番台: Photo.device_type
 * 600番台: UserSnsLink.platform
 * 700番台: AccountSanction.sanction_type
 * 800番台: Violation.violation_type / Report.reason
 * 900番台: ModerationDetail.source
 * 1000番台: Photo.moderation_status
 * 1100番台: Report.target_type
 * 1200番台: LocationSuggestion.status
 * 1300番台: Violation.action_taken
 * 1500番台: Photo.location_source
 * 1600番台: Photo.shot_at_offset_source
 * 1800番台: Photo.location_confidence
 */

// ========== 100番台: User.role ==========
export const ROLE_USER = 101
export const ROLE_ADMIN = 102
export const ROLE_SUSPENDED = 103

// ========== 200番台: Category.id ==========
export const CATEGORY_NATURE = 201
export const CATEGORY_CITYSCAPE = 202
export const CATEGORY_ARCHITECTURE = 203
export const CATEGORY_NIGHT_VIEW = 204
export const CATEGORY_GOURMET = 205
export const CATEGORY_PLANTS = 206
export const CATEGORY_ANIMALS = 207
export const CATEGORY_WILD_BIRDS = 208
export const CATEGORY_CARS = 209
export const CATEGORY_MOTORCYCLES = 210
export const CATEGORY_RAILWAYS = 211
export const CATEGORY_AIRCRAFT = 212
export const CATEGORY_STARRY_SKY = 213
export const CATEGORY_OTHER = 214
// Spec#159 ③-5: レジャー・施設（表示順は 214「その他」の前）
export const CATEGORY_LEISURE_FACILITY = 215

// ========== 300番台: Photo.time_of_day ==========
export const TIME_OF_DAY_MORNING = 301
export const TIME_OF_DAY_DAY = 302
export const TIME_OF_DAY_EVENING = 303
export const TIME_OF_DAY_NIGHT = 304

// ========== 400番台: Photo.weather ==========
export const WEATHER_SUNNY = 401
export const WEATHER_CLOUDY = 402
export const WEATHER_RAIN = 403
export const WEATHER_SNOW = 404

// ========== 500番台: Photo.device_type ==========
export const DEVICE_TYPE_SLR = 501
export const DEVICE_TYPE_MIRRORLESS = 502
export const DEVICE_TYPE_COMPACT = 503
export const DEVICE_TYPE_SMARTPHONE = 504
export const DEVICE_TYPE_FILM = 505
export const DEVICE_TYPE_OTHER = 506

// ========== 600番台: UserSnsLink.platform ==========
export const PLATFORM_TWITTER = 601
export const PLATFORM_INSTAGRAM = 602
/** Spec#102: ロゴ使用許可未取得のため一時停止中。定数は将来再開時のため残置。 */
export const PLATFORM_YOUTUBE = 603
/** Spec#102: ロゴ使用許可未取得のため一時停止中。定数は将来再開時のため残置。 */
export const PLATFORM_TIKTOK = 604
/** Spec#102: Threads(605) を新規追加 */
export const PLATFORM_THREADS = 605

// ========== 700番台: AccountSanction.sanction_type ==========
export const SANCTION_WARNING = 701
export const SANCTION_TEMPORARY_SUSPENSION = 702
export const SANCTION_PERMANENT_SUSPENSION = 703

// ========== 800番台: Report.reason / Violation.violation_type ==========
export const REASON_ADULT_CONTENT = 801
export const REASON_VIOLENCE = 802
export const REASON_COPYRIGHT_INFRINGEMENT = 803
export const REASON_PRIVACY_VIOLATION = 804
export const REASON_SPAM = 805
export const REASON_OTHER = 806

// ========== 1000番台: Photo.moderation_status ==========
export const MODERATION_STATUS_PENDING_REVIEW = 1001
export const MODERATION_STATUS_PUBLISHED = 1002
export const MODERATION_STATUS_QUARANTINED = 1003
export const MODERATION_STATUS_REMOVED = 1004

// ========== 1100番台: Report.target_type ==========
export const TARGET_TYPE_PHOTO = 1101
export const TARGET_TYPE_PROFILE = 1102

// ========== 1300番台: Violation.action_taken ==========
export const ACTION_TAKEN_REMOVED = 1301

// ========== 1500番台: Photo.location_source（Spec#165） ==========
/** 写真の EXIF の GPS */
export const LOCATION_SOURCE_EXIF_GPS = 1501
/** 位置の記録から推定した（アプリだけ） */
export const LOCATION_SOURCE_RECORDING = 1502
/** 投稿者が地図で選んだ */
export const LOCATION_SOURCE_MANUAL = 1503

// ========== 1600番台: Photo.shot_at_offset_source（Spec#161） ==========
/** 写真の EXIF の OffsetTimeOriginal */
export const SHOT_AT_OFFSET_SOURCE_EXIF = 1601
/** 時刻合わせ QR・利用者の答え・カメラごとのいつもの時刻（Spec#165） */
export const SHOT_AT_OFFSET_SOURCE_CAMERA_CLOCK = 1602

// ========== 1800番台: Photo.location_confidence（Spec#165） ==========
export const LOCATION_CONFIDENCE_HIGH = 1801
export const LOCATION_CONFIDENCE_MEDIUM = 1802
export const LOCATION_CONFIDENCE_LOW = 1803

// ========== 表示文字列マッピング ==========

/** 天気コード → 日本語表示 */
export const WEATHER_LABELS: Record<number, string> = {
  [WEATHER_SUNNY]: '晴れ',
  [WEATHER_CLOUDY]: '曇り',
  [WEATHER_RAIN]: '雨',
  [WEATHER_SNOW]: '雪',
}

/** 天気の選択肢（select用） */
export const WEATHER_OPTIONS = [
  { value: WEATHER_SUNNY, label: '晴れ' },
  { value: WEATHER_CLOUDY, label: '曇り' },
  { value: WEATHER_RAIN, label: '雨' },
  { value: WEATHER_SNOW, label: '雪' },
] as const

/**
 * 天気コード → i18n 翻訳キー（weather.*）。
 * 表示名は言語に依存するため、WEATHER_LABELS（日本語固定）ではなくこのキー経由で t() を引く。
 */
export const WEATHER_I18N_KEYS: Record<number, string> = {
  [WEATHER_SUNNY]: 'weather.sunny',
  [WEATHER_CLOUDY]: 'weather.cloudy',
  [WEATHER_RAIN]: 'weather.rainy',
  [WEATHER_SNOW]: 'weather.snowy',
}

/** 時間帯コード → 日本語表示 */
export const TIME_OF_DAY_LABELS: Record<number, string> = {
  [TIME_OF_DAY_MORNING]: '朝',
  [TIME_OF_DAY_DAY]: '昼',
  [TIME_OF_DAY_EVENING]: '夕方',
  [TIME_OF_DAY_NIGHT]: '夜',
}

/** 機材種別コード → 日本語表示 */
export const DEVICE_TYPE_LABELS: Record<number, string> = {
  [DEVICE_TYPE_SLR]: '一眼レフ',
  [DEVICE_TYPE_MIRRORLESS]: 'ミラーレス',
  [DEVICE_TYPE_COMPACT]: 'コンパクト',
  [DEVICE_TYPE_SMARTPHONE]: 'スマートフォン',
  [DEVICE_TYPE_FILM]: 'フィルム',
  [DEVICE_TYPE_OTHER]: 'その他',
}

/** 機材種別コードに対応する i18n キー。表示名は言語に依存するため、このキー経由で t() を引く。 */
export const DEVICE_TYPE_I18N_KEYS: Record<number, string> = {
  [DEVICE_TYPE_SLR]: 'deviceType.slr',
  [DEVICE_TYPE_MIRRORLESS]: 'deviceType.mirrorless',
  [DEVICE_TYPE_COMPACT]: 'deviceType.compact',
  [DEVICE_TYPE_SMARTPHONE]: 'deviceType.smartphone',
  [DEVICE_TYPE_FILM]: 'deviceType.film',
  [DEVICE_TYPE_OTHER]: 'deviceType.other',
}

/** 機材種別の選択肢（select用） */
export const DEVICE_TYPE_OPTIONS = [
  { value: DEVICE_TYPE_SLR, label: '一眼レフ' },
  { value: DEVICE_TYPE_MIRRORLESS, label: 'ミラーレス' },
  { value: DEVICE_TYPE_COMPACT, label: 'コンパクト' },
  { value: DEVICE_TYPE_SMARTPHONE, label: 'スマートフォン' },
  { value: DEVICE_TYPE_FILM, label: 'フィルム' },
  { value: DEVICE_TYPE_OTHER, label: 'その他' },
] as const

/** カテゴリID → 日本語表示 */
export const CATEGORY_LABELS: Record<number, string> = {
  [CATEGORY_NATURE]: '自然風景',
  [CATEGORY_CITYSCAPE]: '街並み',
  [CATEGORY_ARCHITECTURE]: '建造物',
  [CATEGORY_NIGHT_VIEW]: '夜景',
  [CATEGORY_GOURMET]: 'グルメ',
  [CATEGORY_PLANTS]: '植物',
  [CATEGORY_ANIMALS]: '動物',
  [CATEGORY_WILD_BIRDS]: '野鳥',
  [CATEGORY_CARS]: '自動車',
  [CATEGORY_MOTORCYCLES]: 'バイク',
  [CATEGORY_RAILWAYS]: '鉄道',
  [CATEGORY_AIRCRAFT]: '飛行機',
  [CATEGORY_STARRY_SKY]: '星',
  [CATEGORY_LEISURE_FACILITY]: 'レジャー・施設',
  [CATEGORY_OTHER]: 'その他',
}

/**
 * カテゴリID → i18n 翻訳キー（categories.*）。
 * 表示名は言語に依存するため、CATEGORY_LABELS（日本語固定）ではなくこのキー経由で t() を引く。
 */
export const CATEGORY_I18N_KEYS: Record<number, string> = {
  [CATEGORY_NATURE]: 'categories.nature',
  [CATEGORY_CITYSCAPE]: 'categories.cityscape',
  [CATEGORY_ARCHITECTURE]: 'categories.architecture',
  [CATEGORY_NIGHT_VIEW]: 'categories.nightscape',
  [CATEGORY_GOURMET]: 'categories.gourmet',
  [CATEGORY_PLANTS]: 'categories.plants',
  [CATEGORY_ANIMALS]: 'categories.animals',
  [CATEGORY_WILD_BIRDS]: 'categories.birds',
  [CATEGORY_CARS]: 'categories.cars',
  [CATEGORY_MOTORCYCLES]: 'categories.motorcycles',
  [CATEGORY_RAILWAYS]: 'categories.railways',
  [CATEGORY_AIRCRAFT]: 'categories.aircraft',
  [CATEGORY_STARRY_SKY]: 'categories.starrysky',
  [CATEGORY_LEISURE_FACILITY]: 'categories.leisure',
  [CATEGORY_OTHER]: 'categories.other',
}

/** カテゴリ名（CATEGORY_LABELS の日本語名）→ カテゴリID の逆引き */
export const CATEGORY_NAME_TO_ID: Record<string, number> = Object.fromEntries(
  Object.entries(CATEGORY_LABELS).map(([id, name]) => [name, Number(id)])
)

/**
 * カテゴリ名（日本語名）→ i18n 翻訳キー（categories.*）。
 * 選択状態などで日本語名を持つ画面が、表示名を t() で引くために使う。知らない名前はそのまま返す。
 */
export function categoryNameI18nKey(name: string): string {
  return CATEGORY_I18N_KEYS[CATEGORY_NAME_TO_ID[name]] ?? name
}

/** SNSプラットフォームコード → 表示名 */
export const PLATFORM_LABELS: Record<number, string> = {
  [PLATFORM_TWITTER]: 'X',
  [PLATFORM_INSTAGRAM]: 'Instagram',
  [PLATFORM_YOUTUBE]: 'YouTube',
  [PLATFORM_TIKTOK]: 'TikTok',
  [PLATFORM_THREADS]: 'Threads',
}

/**
 * SNSプラットフォームの選択肢
 * Spec#102: Threads 追加。YouTube/TikTok は一時停止中だが将来再開時のため残置。
 */
export const PLATFORM_OPTIONS = [
  { value: PLATFORM_TWITTER, label: 'X' },
  { value: PLATFORM_INSTAGRAM, label: 'Instagram' },
  { value: PLATFORM_THREADS, label: 'Threads' },
  { value: PLATFORM_YOUTUBE, label: 'YouTube' },
  { value: PLATFORM_TIKTOK, label: 'TikTok' },
] as const

/**
 * 通報理由コード（違反の種類にも使う） → i18n 翻訳キー（reportReasons.*）。
 * 表示名は言語に依存するため、このキー経由で t() を引く。
 */
export const REPORT_REASON_I18N_KEYS: Record<number, string> = {
  [REASON_ADULT_CONTENT]: 'reportReasons.adult',
  [REASON_VIOLENCE]: 'reportReasons.violence',
  [REASON_COPYRIGHT_INFRINGEMENT]: 'reportReasons.copyright',
  [REASON_PRIVACY_VIOLATION]: 'reportReasons.privacy',
  [REASON_SPAM]: 'reportReasons.spam',
  [REASON_OTHER]: 'reportReasons.other',
}

/**
 * Spec#93 追加対応: 制裁の種類コード → i18n 翻訳キー（管理者ページの履歴表示用）。
 * バックエンドの CodeConstants（700番台）に制裁を足したら、ここと i18n（admin.sanctionTypes.*、5言語）にも足す。
 * 足し忘れると、管理者ページでは数値のまま表示される。
 */
export const SANCTION_TYPE_I18N_KEYS: Record<number, string> = {
  [SANCTION_WARNING]: 'admin.sanctionTypes.warning',
  [SANCTION_TEMPORARY_SUSPENSION]: 'admin.sanctionTypes.temporarySuspension',
  [SANCTION_PERMANENT_SUSPENSION]: 'admin.sanctionTypes.permanentSuspension',
}

/**
 * Spec#93 追加対応: 違反への処置コード → i18n 翻訳キー（管理者ページの履歴表示用）。
 * バックエンドの CodeConstants（1300番台）に処置を足したら、ここと i18n（admin.actionTaken.*、5言語）にも足す。
 * 足し忘れると、管理者ページでは数値のまま表示される。
 */
export const ACTION_TAKEN_I18N_KEYS: Record<number, string> = {
  [ACTION_TAKEN_REMOVED]: 'admin.actionTaken.removed',
}

/** 通報理由の選択肢 */
export const REPORT_REASON_OPTIONS = [
  { value: REASON_ADULT_CONTENT, label: '成人向けコンテンツ' },
  { value: REASON_VIOLENCE, label: '暴力的なコンテンツ' },
  { value: REASON_COPYRIGHT_INFRINGEMENT, label: '著作権侵害' },
  { value: REASON_PRIVACY_VIOLATION, label: 'プライバシー侵害' },
  { value: REASON_SPAM, label: 'スパム' },
  { value: REASON_OTHER, label: 'その他' },
] as const

/** モデレーションステータスコード → 日本語表示 */
export const MODERATION_STATUS_LABELS: Record<number, string> = {
  [MODERATION_STATUS_PENDING_REVIEW]: '審査中',
  [MODERATION_STATUS_PUBLISHED]: '公開',
  [MODERATION_STATUS_QUARANTINED]: '隔離',
  [MODERATION_STATUS_REMOVED]: '削除済み',
}
