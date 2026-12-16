/**
 * Spec#161: EXIF の撮影日時と UTC オフセットを読み取る関数
 *
 * 撮影日時は Date に直さず、文字列のまま組み立てる。Date を通すと、`0000:00:00` が1899年になったり、
 * 夏時間が始まる日の飛ばされる1時間に撮った写真の時刻がずれたりするため。
 */

/**
 * 標準の形は `2026:11:11 14:30:00`。加工ソフトなどが書き出した少し違う形（区切りが `-` や `/`、
 * 日付と時刻のあいだが `T`、末尾に ` UTC`・小数の秒・`+09:00` が付くなど）も受け付ける。
 */
const EXIF_DATE_TIME_PATTERN = /^\s*(\d{4})[:/-](\d{2})[:/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?!\d)/

const OFFSET_PATTERN = /^([+-])(\d{2}):(\d{2})$/

/** 世界で使われているオフセットの範囲（-12:00〜+14:00）。 */
const MIN_OFFSET_MINUTES = -720
const MAX_OFFSET_MINUTES = 840

/** 世界のオフセットは、ネパールの +05:45 なども含めて、すべて15分の倍数。 */
const OFFSET_STEP_MINUTES = 15

/** デジタルカメラの EXIF ができる前。これより前の日時は、カメラの時計の狂いとみなす。 */
const EARLIEST_TAKEN_AT = '1990-01-01T00:00:00'

/**
 * 未来の日時を許す日数。撮影日時はどの地域の時刻か分からず、正しい写真でも今の UTC より
 * 最大14時間先に見えることがあるため、余裕を持たせる。バックエンドの TakenAtFormat と同じ値にする。
 */
const FUTURE_MARGIN_MS = 2 * 24 * 60 * 60 * 1000

/** `YYYY-MM-DDTHH:mm:ss` の文字数（toISOString の結果から、小数の秒と Z を除く）。 */
const TAKEN_AT_LENGTH = 19

/**
 * EXIF の DateTimeOriginal の文字列を `YYYY-MM-DDTHH:mm:ss` に直す。
 * @returns 日時として読めない値や、実在しない日時なら undefined
 */
export function parseExifDateTime(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const match = EXIF_DATE_TIME_PATTERN.exec(value)
  if (!match) return undefined
  const [, year, month, day, hour, minute, second] = match
  const takenAt = `${year}-${month}-${day}T${hour}:${minute}:${second}`
  return isRealDateTime(takenAt) ? takenAt : undefined
}

/** 2月30日や25時のような実在しない日時は、Date を通すと別の日時になるか、読めなくなる。 */
function isRealDateTime(takenAt: string): boolean {
  const date = new Date(`${takenAt}Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(takenAt)
}

/**
 * EXIF の OffsetTimeOriginal（例: `+09:00`）を分（例: 540）に直す。
 * @returns 形式や範囲がおかしい値なら undefined（オフセットがない写真と同じ扱いにする）
 */
export function parseExifOffsetMinutes(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined
  const match = OFFSET_PATTERN.exec(value)
  if (!match) return undefined
  const [, sign, hours, minutes] = match
  if (Number(minutes) >= 60) return undefined
  const total = Number(hours) * 60 + Number(minutes)
  // 0 に -1 を掛けると -0 になるため、引き算で符号を付ける
  const offset = sign === '-' ? 0 - total : total
  const isUsable = offset >= MIN_OFFSET_MINUTES && offset <= MAX_OFFSET_MINUTES && offset % OFFSET_STEP_MINUTES === 0
  return isUsable ? offset : undefined
}

/**
 * 撮影日時としてありえる範囲（1990年1月1日 0:00 以降、今の UTC + 2日以前）に入っているか。
 * @param takenAt `YYYY-MM-DDTHH:mm:ss` の撮影日時
 */
export function isTakenAtInRange(takenAt: string, now: Date = new Date()): boolean {
  const latest = new Date(now.getTime() + FUTURE_MARGIN_MS).toISOString().slice(0, TAKEN_AT_LENGTH)
  // 桁数のそろった同じ形なので、文字列のまま比べれば日時の前後になる
  return takenAt >= EARLIEST_TAKEN_AT && takenAt <= latest
}
