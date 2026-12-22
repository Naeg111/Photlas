/**
 * Spec#162 3.12: 選んだ写真を外したことを知らせる
 */

import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { PHOTO_UPLOAD } from './constants'
import type { PhotoRejectReason } from './extractExif'
import { trackPhotoSelectRejected } from './photoSelectAnalytics'
import type { PhotoFileRejectReason, RejectedPhotoFile } from './readPhotoFiles'

const MESSAGE_KEYS: Readonly<Record<PhotoFileRejectReason, string>> = {
  no_taken_at: 'photoBatch.message.takenAtMissing',
  invalid_taken_at: 'photoBatch.message.takenAtInvalid',
  broken_file: 'photoBatch.message.brokenFile',
  duplicate: 'photoBatch.message.duplicate',
  // 読み取り用の部品を取れないと、どの写真も読み取れないので、枚数は出さない
  read_failed: 'photo.exifReadFailedError',
  file_size: 'photo.fileSizeError',
  file_format: 'photo.fileFormatError',
}

/** 計測するのは、撮影日時と読み取りの理由だけ（Spec#161 3.9） */
const TRACKED_REASONS: readonly PhotoFileRejectReason[] = [
  'no_taken_at',
  'invalid_taken_at',
  'read_failed',
  'broken_file',
]

/** 理由ごとに1回だけメッセージを出し、撮影日時と読み取りの理由は計測もする */
export function notifyRejectedPhotos(rejected: readonly RejectedPhotoFile[], t: TFunction): void {
  const counts = new Map<PhotoFileRejectReason, number>()
  rejected.forEach(({ reason }) => counts.set(reason, (counts.get(reason) ?? 0) + 1))
  counts.forEach((count, reason) =>
    toast.error(t(MESSAGE_KEYS[reason], { count, maxSize: PHOTO_UPLOAD.MAX_FILE_SIZE_DISPLAY }))
  )

  trackPhotoSelectRejected(rejected.filter(isTracked))
}

function isTracked(photo: RejectedPhotoFile): photo is RejectedPhotoFile & { reason: PhotoRejectReason } {
  return TRACKED_REASONS.includes(photo.reason)
}
