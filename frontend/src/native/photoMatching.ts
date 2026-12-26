import { getAppPlatform } from '../utils/nativeApp'
import { isRecordingAvailable } from './photlasRecording'

/**
 * Spec#165: 投稿する写真の選択と、撮影場所の推定（ネイティブ側の `native/photlas-recording`）でやり取りする形。
 *
 * 推定はネイティブ側だけで行う。画面側からは、ネイティブ側が出した番号だけを渡し、時刻やファイルの場所は渡さない。
 * 変えるときは、`PhotlasRecordingPlugin+Photos.swift` も直す。
 */

/** OS の画面で選んだ写真1枚。中身はネイティブ側の一時ファイルにあり、画面側は読むだけ */
export interface NativePhoto {
  id: string
  url: string
  name: string
  /** 例: `image/heic` */
  type: string
  size: number
}

export interface PickedPhotos {
  /** 時刻合わせ QR の写真は含まない */
  photos: NativePhoto[]
  /** 選んだのに受け取れなかった枚数 */
  unreadableCount: number
  /** 読み取れた時刻合わせ QR の枚数 */
  timeQrCount: number
  /** カメラの日付が大きくずれていて、使えない QR があったか */
  hasLargeClockGap: boolean
}

export type MatchConfidence = 'high' | 'medium' | 'low'

/** 写真1枚の、推定した撮影場所と、撮影した場所での日時 */
export interface PhotoMatch {
  photoId: string
  latitude: number
  longitude: number
  confidence: MatchConfidence
  /** 現地の日時（`YYYY-MM-DDTHH:mm:ss`） */
  takenAt: string
  offsetMinutes: number
  /** 実際の時刻を、写真に書かれた時差の記録（OffsetTimeOriginal）で決めたか */
  isOffsetFromPhoto: boolean
}

export interface ClockOption {
  id: string
  offsetMinutes: number
  /** 例:「日本時間」。画面の言語で入る。地域が分からなければない */
  placeName?: string
  /** 同じ地域の夏時間と冬時間が並ぶときだけ入る */
  season?: 'summer' | 'winter'
  /** この時刻とみなすと、位置の記録の時間に入る写真の枚数 */
  photoCount: number
  /** 今使っているもの（選び直すとき） */
  isSelected: boolean
}

/** カメラの時計をどの時刻に合わせていたか。質問と、選び直しに使う。写真は同じカメラ・同じ日のもの */
export interface ClockQuestion {
  id: string
  photoIds: string[]
  options: ClockOption[]
}

export interface MatchResult {
  status: 'done'
  matches: PhotoMatch[]
  /** 撮影場所を推定できなかった写真 */
  unmatchedIds: string[]
  /** 選び直せるもの */
  clockChoices: ClockQuestion[]
  usesTimeQr: boolean
}

/** 質問が出たら、答えるまで先に進まない */
export type MatchStep = { status: 'question'; question: ClockQuestion } | MatchResult

export interface PhotoMatchingPlugin {
  pickPhotos: (options: { limit: number }) => Promise<PickedPhotos>
  /** ids が空なら、足した QR で直せる写真だけを推定し直す */
  matchPhotos: (options: { ids: string[]; language: string }) => Promise<MatchStep>
  /** 答えずに閉じたときは、optionId を渡さない */
  answerClockQuestion: (options: { questionId: string; optionId?: string; language: string }) => Promise<MatchStep>
  reselectClock: (options: { choiceId: string; optionId: string; language: string }) => Promise<MatchStep>
  /** 一覧から外した写真を忘れ、一時ファイルも消す */
  removePhotos: (options: { ids: string[] }) => Promise<void>
  /** すべての写真を忘れ、一時ファイルも消す */
  closePhotos: () => Promise<void>
}

/** 位置の記録から撮影場所を推定できるか。Android 版は、まだ作っていない */
export function isPhotoMatchingAvailable(): boolean {
  return isRecordingAvailable() && getAppPlatform() === 'ios'
}
