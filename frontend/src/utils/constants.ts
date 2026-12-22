/**
 * 共通定数ファイル
 * Spec#27: パネル・ダイアログ群の移行 - Refactor段階
 *
 * アプリケーション全体で使用される定数を集約
 */

/**
 * 写真ジャンル一覧
 * Spec#63: 被写体種別→ジャンルに名称変更、14種類に拡充
 * FilterPanel, PhotoContributionDialog で使用
 */
export const PHOTO_CATEGORIES = [
  '自然風景',
  '街並み',
  '建造物',
  '夜景',
  'グルメ',
  '植物',
  '動物',
  '野鳥',
  '自動車',
  'バイク',
  '鉄道',
  '飛行機',
  '星',
  'レジャー・施設',
  'その他',
] as const

export type PhotoCategory = (typeof PHOTO_CATEGORIES)[number]

/**
 * 写真アップロード関連の定数
 */
export const PHOTO_UPLOAD = {
  /** 受け入れる最大ファイルサイズ（バイト） - 100MB（中判デジタル等の高解像度を想定） */
  MAX_FILE_SIZE: 100 * 1024 * 1024,
  /** 最大ファイルサイズ（表示用） */
  MAX_FILE_SIZE_DISPLAY: '100MB',
  /** 投稿時にここを超えると長辺 4000px へ自動リサイズする閾値（multipart 上限 50MB の保険） */
  AUTO_RESIZE_THRESHOLD: 50 * 1024 * 1024,
  /** 自動リサイズ時の長辺ピクセル数 */
  AUTO_RESIZE_MAX_DIMENSION: 4000,
  /** 許可されるファイルタイプ */
  ALLOWED_FILE_TYPES: ['image/jpeg', 'image/png', 'image/heic'] as const,
  /** 施設名・店名の最大文字数 */
  PLACE_NAME_MAX_LENGTH: 100,
} as const

/**
 * Spec#162: 複数枚の投稿の定数
 */
export const PHOTO_BATCH = {
  /** 1回の投稿で扱える写真の枚数 */
  MAX_PHOTOS: 20,
  /** 写真1枚に付けられる詳細カテゴリーの数（表示名が同じものは、まとめて1つと数える） */
  MAX_KEYWORDS: 3,
  /** 選んだ写真を同時に読み取る枚数。元の画像を一度に広げすぎると、スマホのメモリが足りなくなる */
  READ_CONCURRENCY: 2,
  /** AI 解析を同時に行う枚数 */
  ANALYZE_CONCURRENCY: 4,
  /** 同時に送る枚数 */
  SEND_CONCURRENCY: 2,
  /** 一覧に出す縮小画像の長辺（px） */
  THUMBNAIL_MAX_DIMENSION: 640,
  /** 残り枚数 API から上限を取れなかったときに、メッセージに出す枚数（サーバーの設定の既定の値） */
  DEFAULT_POST_LIMIT: 100,
} as const

/**
 * ライトボックス（写真拡大表示）関連の定数
 */
export const LIGHTBOX = {
  /** 最小ズーム倍率 */
  MIN_SCALE: 0.5,
  /** 最大ズーム倍率 */
  MAX_SCALE: 3,
  /** ズーム変化量 */
  ZOOM_DELTA: 0.1,
  /** 初期ズーム倍率 */
  INITIAL_SCALE: 1,
} as const

/**
 * アップロードステータス関連の定数
 */
export const UPLOAD_STATUS = {
  /** 成功後のダイアログ閉じる遅延（ミリ秒） */
  SUCCESS_CLOSE_DELAY: 1500,
} as const
