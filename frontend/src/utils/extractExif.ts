/**
 * EXIF情報自動抽出ユーティリティ
 * Spec#41: EXIF情報の自動抽出（フロントエンド）
 *
 * exifrライブラリを使用して、画像ファイルからEXIF情報を抽出する。
 * JPEG/HEIC に加えて、EXIF が入っていれば PNG も読み取れる。
 *
 * Spec#130: exifr (≈数十KB) は写真投稿時にしか使われないため、initial bundle から
 * 除外するために動的 import に変更。
 */
import { isTakenAtInRange, parseExifDateTime, parseExifOffsetMinutes } from './takenAt'

/**
 * 抽出されたEXIF情報の型定義
 */
export interface ExifData {
  /** 撮影日時（カメラの時計の時刻。`YYYY-MM-DDTHH:mm:ss`）。撮影日時のない写真は投稿できないため、必ずある */
  takenAt: string
  /** Spec#161: takenAt の UTC オフセット（分）。カメラが記録していない写真にはない */
  takenAtOffsetMinutes?: number
  latitude?: number
  longitude?: number
  cameraBody?: string
  cameraLens?: string
  focalLength35mm?: number
  fValue?: string
  iso?: number
  shutterSpeed?: string
  /** Spec#142: 露光時間の生の秒数（解析API送信用。表示は shutterSpeed を使う）。 */
  exposureTimeSeconds?: number
  /** Spec#142: GPS 標高（メートル。解析API送信用。R5 山岳判定に使う）。 */
  gpsAltitude?: number
  imageWidth?: number
  imageHeight?: number
  isSmartphone?: boolean
}

/**
 * Spec#161: 写真を投稿に使えない理由（計測の `photo_select_rejected` の値としても送る）
 * - no_taken_at: 撮影日時がない・読めない
 * - invalid_taken_at: 撮影日時が未来、または1990年より前
 * - read_failed: 通信が切れたなどで、読み取り用の部品（exifr）を取れなかった
 * - broken_file: 写真ファイルが壊れている
 */
export type PhotoRejectReason = 'no_taken_at' | 'invalid_taken_at' | 'read_failed' | 'broken_file'

/** 写真の EXIF を読み取った結果 */
export type ExifReadResult =
  | { status: 'accepted'; exif: ExifData }
  | { status: 'rejected'; reason: PhotoRejectReason }

/**
 * Spec#46: スマートフォンメーカーの判定リスト
 * camera_body文字列に含まれるかで判定する（大文字小文字を区別しない）
 */
const SMARTPHONE_MAKERS = [
  'apple', 'iphone', 'samsung', 'google', 'pixel',
  'huawei', 'xiaomi', 'oppo', 'oneplus', 'sony xperia',
]

/**
 * カメラ機種名からスマートフォンかどうかを判定する
 */
function isSmartphoneCamera(cameraBody?: string): boolean {
  if (!cameraBody) return false
  const lower = cameraBody.toLowerCase()
  return SMARTPHONE_MAKERS.some((maker) => lower.includes(maker))
}

/**
 * カメラ機種名を組み立てる
 * ModelにMakeが含まれている場合はModelのみ使用する
 */
function buildCameraBody(make?: string, model?: string): string | undefined {
  if (!make && !model) return undefined
  if (!make) return model
  if (!model) return make
  if (model.includes(make)) return model
  return `${make} ${model}`
}

/**
 * シャッタースピードを分数表記に変換する
 * 1秒未満: "1/XXX" 形式、1秒以上: 'X"' 形式
 */
function formatShutterSpeed(exposureTime?: number): string | undefined {
  if (exposureTime == null) return undefined
  if (exposureTime >= 1) {
    return `${exposureTime}"`
  }
  const denominator = Math.round(1 / exposureTime)
  return `1/${denominator}`
}

/**
 * F値を "f/X.X" 形式に変換する
 */
function formatFValue(fNumber?: number): string | undefined {
  if (fNumber == null) return undefined
  return `f/${fNumber}`
}

/**
 * exifrの生データからExifDataに変換する
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapRawToExif(raw: any, takenAt: string): ExifData {
  const result: ExifData = { takenAt }

  const takenAtOffsetMinutes = parseExifOffsetMinutes(raw.OffsetTimeOriginal)
  if (takenAtOffsetMinutes !== undefined) result.takenAtOffsetMinutes = takenAtOffsetMinutes

  // GPS座標
  if (raw.latitude != null) result.latitude = raw.latitude
  if (raw.longitude != null) result.longitude = raw.longitude

  // カメラ機種名
  const cameraBody = buildCameraBody(raw.Make, raw.Model)
  if (cameraBody) {
    result.cameraBody = cameraBody
    result.isSmartphone = isSmartphoneCamera(cameraBody)
  }

  // レンズ名
  if (raw.LensModel) result.cameraLens = raw.LensModel

  // 焦点距離・F値・ISO・シャッタースピード
  // Spec#161: exifr での項目名は、EXIF の規格の名前（FocalLengthIn35mmFilm）と違う。0 は「不明」を表す
  if (raw.FocalLengthIn35mmFormat) result.focalLength35mm = raw.FocalLengthIn35mmFormat
  const fValue = formatFValue(raw.FNumber)
  if (fValue) result.fValue = fValue
  if (raw.ISO != null) result.iso = raw.ISO
  const shutterSpeed = formatShutterSpeed(raw.ExposureTime)
  if (shutterSpeed) result.shutterSpeed = shutterSpeed
  // Spec#142: 解析API（EXIFルール R1/R2）用に露光時間の生の秒数を保持
  if (raw.ExposureTime != null) result.exposureTimeSeconds = raw.ExposureTime
  // Spec#142: 解析API（R5 山岳判定）用に GPS 標高を保持
  if (raw.GPSAltitude != null) result.gpsAltitude = raw.GPSAltitude

  // 画像サイズ
  if (raw.ImageWidth != null) result.imageWidth = raw.ImageWidth
  if (raw.ImageHeight != null) result.imageHeight = raw.ImageHeight

  return result
}

const EXIF_TAGS = [
  'DateTimeOriginal', 'OffsetTimeOriginal',
  'GPSLatitude', 'GPSLongitude', 'latitude', 'longitude',
  'Make', 'Model', 'LensModel',
  'FocalLengthIn35mmFormat', 'FNumber', 'ISO',
  'ExposureTime', 'GPSAltitude', 'ImageWidth', 'ImageHeight',
]

/** 読み取り用の部品（exifr）を取ってくる。取れなければ undefined */
async function loadExifr() {
  try {
    // Spec#130: exifr は写真投稿時のみ必要なため動的 import で initial bundle から除外
    const { default: exifr } = await import('exifr')
    return exifr
  } catch {
    return undefined
  }
}

/**
 * exifr の読み取り結果を、投稿に使えるかどうかに直す。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toExifReadResult(raw: any): ExifReadResult {
  const takenAt = parseExifDateTime(raw?.DateTimeOriginal)
  if (!takenAt) {
    // exifr は EXIF の一部が壊れていても例外にせず、errors に入れて返す
    return { status: 'rejected', reason: raw?.errors && !raw.DateTimeOriginal ? 'broken_file' : 'no_taken_at' }
  }
  if (!isTakenAtInRange(takenAt)) return { status: 'rejected', reason: 'invalid_taken_at' }
  return { status: 'accepted', exif: mapRawToExif(raw, takenAt) }
}

/**
 * 画像ファイルからEXIF情報を抽出する
 * @param file 画像ファイル
 * @returns EXIF情報。撮影日時がないなど、投稿に使えない写真ならその理由（Spec#161）
 */
export async function extractExif(file: File): Promise<ExifReadResult> {
  const exifr = await loadExifr()
  if (!exifr) return { status: 'rejected', reason: 'read_failed' }
  try {
    // reviveValues: 撮影日時を Date に変換させず、EXIF の文字列のまま受け取る（理由は takenAt.ts）
    const raw = await exifr.parse(file, { pick: EXIF_TAGS, reviveValues: false })
    return toExifReadResult(raw)
  } catch {
    return { status: 'rejected', reason: 'broken_file' }
  }
}
