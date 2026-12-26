import { vi } from 'vitest'
import type { RecordedTrack, RecordingNotice, RecordingRefusal, RecordingStatus } from '../native/photlasRecording'

/**
 * Spec#164: テストで使う、ネイティブ側の位置の記録の代わり。
 * `vi.mock('../native/photlasRecording', async () => (await import('../test/fakeRecording')).fakeRecordingModule)` で差し替える。
 */
const listeners = { changed: new Set<() => void>(), progressRequested: new Set<() => void>() }

export const recordingState = {
  isAvailable: true,
  status: { isRecording: false, elapsedSeconds: 0, pointCount: 0, isExplained: true } as RecordingStatus,
  tracks: [] as RecordedTrack[],
  notices: [] as RecordingNotice[],
  /** 記録を始めるのを断る理由。null なら始められる */
  refusal: null as RecordingRefusal | null,
}

export function resetFakeRecording(): void {
  Object.assign(recordingState, {
    isAvailable: true,
    status: { isRecording: false, elapsedSeconds: 0, pointCount: 0, isExplained: true },
    tracks: [],
    notices: [],
    refusal: null,
  })
  Object.values(listeners).forEach((group) => group.clear())
  Object.values(fakePlugin).forEach((method) => method.mockClear())
}

/** ネイティブ側から「変わった」と知らせる */
export function notifyRecordingChanged(): void {
  listeners.changed.forEach((listener) => listener())
}

/** Android の、記録中の通知を押す */
export function requestRecordingProgress(): void {
  listeners.progressRequested.forEach((listener) => listener())
}

export const fakePlugin = {
  getStatus: vi.fn(async () => recordingState.status),
  markExplained: vi.fn(async () => {
    recordingState.status = { ...recordingState.status, isExplained: true }
  }),
  start: vi.fn(async () => {
    if (recordingState.refusal) return { status: 'refused', reason: recordingState.refusal }
    recordingState.status = { ...recordingState.status, isRecording: true }
    return { status: 'started' }
  }),
  stop: vi.fn(async () => {
    recordingState.status = { ...recordingState.status, isRecording: false }
  }),
  listTracks: vi.fn(async () => ({ tracks: recordingState.tracks })),
  deleteTrack: vi.fn(async ({ id }: { id: number }) => {
    recordingState.tracks = recordingState.tracks.filter((track) => track.id !== id)
    return { isDeleted: true }
  }),
  deleteAllTracks: vi.fn(async () => {
    recordingState.tracks = []
  }),
  takeNotices: vi.fn(async () => ({ notices: recordingState.notices.splice(0) })),
  getTimeQrCode: vi.fn(async () => ({ image: 'data:image/png;base64,QR', remainingSeconds: 30 })),
  setScreenBright: vi.fn(async () => {}),
  openSettings: vi.fn(async (_options: { page: 'app' | 'location' }) => {}),
  addListener: vi.fn(async (eventName: keyof typeof listeners, listener: () => void) => {
    listeners[eventName].add(listener)
    return { remove: async () => { listeners[eventName].delete(listener) } }
  }),
}

export const fakeRecordingModule = {
  PhotlasRecording: fakePlugin,
  isRecordingAvailable: () => recordingState.isAvailable,
}
