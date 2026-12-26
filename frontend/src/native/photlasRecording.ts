import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { PhotoMatchingPlugin } from './photoMatching'

/**
 * Spec#164: ネイティブ側の位置の記録（`native/photlas-recording`）。
 * 記録・保存・削除はネイティブ側だけで行い、位置はここに渡ってこない。
 * 投稿する写真の撮影場所を推定する部分（Spec#165）は `photoMatching.ts` にある。
 */

/** 記録を始められない理由 */
export type RecordingRefusal =
  | 'alreadyRecording'
  | 'notLoggedIn'
  /** 説明画面をまだ出していない */
  | 'notExplained'
  | 'locationDenied'
  | 'preciseLocationOff'
  /** Android だけ。端末の位置情報そのものがオフ */
  | 'locationOff'
  /** Android だけ。通知から止められるようにするため、通知の許可がないと始められない */
  | 'notificationsOff'
  | 'batteryLow'
  | 'storageLow'
  | 'cannotSave'

/** 記録が終わった理由 */
export type RecordingEndReason =
  | 'manual'
  | 'timeLimit'
  | 'battery'
  | 'interrupted'
  | 'cannotSave'
  | 'locationSettingsChanged'
  | 'simulatedLocation'

/** 利用者に知らせること */
export type RecordingNotice =
  | Exclude<RecordingEndReason, 'manual'>
  /** 記録中にログインが切れたので、止めて消した */
  | 'loginExpired'
  /** 記録を読めなくなったので、消した */
  | 'unreadable'

/** 端末の設定で開く画面。app は Photlas の設定、location は端末の位置情報の設定（Android だけ） */
export type RecordingSettingsPage = 'app' | 'location'

export interface RecordingStatus {
  isRecording: boolean
  elapsedSeconds: number
  pointCount: number
  /** ログインしてから、記録の説明画面を出したか */
  isExplained: boolean
}

/** 保存されている記録1回分。位置は入っていない */
export interface RecordedTrack {
  id: number
  /** 記録を始めた時刻（1970年からのミリ秒） */
  startedAt: number
  /** 記録を始めたときのタイムゾーン（例: `Asia/Tokyo`） */
  timeZone: string
  durationSeconds: number
  pointCount: number
  /** 記録中ならない */
  endReason?: RecordingEndReason
}

interface PhotlasRecordingPlugin extends PhotoMatchingPlugin {
  getStatus: () => Promise<RecordingStatus>
  markExplained: () => Promise<void>
  /** 要る許可を OS の画面で求めてから、記録を始める */
  start: () => Promise<{ status: 'started' } | { status: 'refused'; reason: RecordingRefusal }>
  stop: () => Promise<void>
  listTracks: () => Promise<{ tracks: RecordedTrack[] }>
  /** 記録中のものは消さず、isDeleted が false になる */
  deleteTrack: (options: { id: number }) => Promise<{ isDeleted: boolean }>
  /** 記録中なら、止めてから消す */
  deleteAllTracks: () => Promise<void>
  /** たまっている知らせを受け取る。受け取った知らせは、ネイティブ側から消える */
  takeNotices: () => Promise<{ notices: RecordingNotice[] }>
  /** 時刻合わせ QR の画像（data URL）と、次に替わるまでの秒数 */
  getTimeQrCode: () => Promise<{ image: string; remainingSeconds: number }>
  /** 画面を消さず、明るくする */
  setScreenBright: (options: { isBright: boolean }) => Promise<void>
  /** 端末の設定を開く */
  openSettings: (options: { page: RecordingSettingsPage }) => Promise<void>
  /**
   * - changed: 記録の状態か、知らせが変わった
   * - progressRequested: 記録中の通知が押された（Android だけ）
   */
  addListener: (eventName: 'changed' | 'progressRequested', listener: () => void) => Promise<PluginListenerHandle>
}

export const PhotlasRecording = registerPlugin<PhotlasRecordingPlugin>('PhotlasRecording')

/** 位置の記録を使えるか。Web では false */
export function isRecordingAvailable(): boolean {
  return Capacitor.isPluginAvailable('PhotlasRecording')
}
