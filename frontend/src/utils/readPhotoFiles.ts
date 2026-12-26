/**
 * Spec#162 3.1: 選んだ写真ファイルを読み取り、投稿に使える写真と、外す写真に分ける
 */

import { PHOTO_BATCH, PHOTO_UPLOAD } from './constants'
import { createPhotoThumbnail } from './createPhotoThumbnail'
import { extractExif, type ExifData, type PhotoRejectReason } from './extractExif'
import { createPhotoDraft, isSamePhoto, type PhotoDraft } from './photoDraft'
import { openPhotoFile, type PhotoFile } from './photoFile'
import { runWithConcurrency } from './runWithConcurrency'

let lastDraftId = 0

/** 画面の中だけで写真を見分ける ID（crypto.randomUUID は https か localhost でしか使えないため、番号にする） */
function createDraftId(): string {
  lastDraftId += 1
  return `photo-${lastDraftId}`
}

/** 写真を外す理由。EXIF の理由に、大きさ・形式・すでに選んでいる写真を足したもの */
export type PhotoFileRejectReason = PhotoRejectReason | 'file_size' | 'file_format' | 'duplicate'

export interface RejectedPhotoFile {
  file: PhotoFile
  reason: PhotoFileRejectReason
}

export interface ReadPhotoFilesResult {
  /** 追加できる写真。枚数の上限を超えたときは空（1枚も追加しないため） */
  drafts: PhotoDraft[]
  rejected: RejectedPhotoFile[]
  isOverLimit: boolean
}

/**
 * @param files    選んだファイル
 * @param existing すでに一覧にある写真
 * @param maxCount あと何枚まで追加できるか
 */
export async function readPhotoFiles(
  files: readonly PhotoFile[],
  existing: readonly PhotoDraft[],
  maxCount: number
): Promise<ReadPhotoFilesResult> {
  const drafts: PhotoDraft[] = []
  const rejected: RejectedPhotoFile[] = []
  const known: Pick<PhotoDraft, 'file' | 'exif'>[] = [...existing]
  const isOverLimit = () => drafts.length > maxCount

  const read = async (file: PhotoFile) => {
    const result = await readPhotoFile(file, known)
    if (typeof result === 'string') rejected.push({ file, reason: result })
    else drafts.push(result)
  }
  await runWithConcurrency(files, PHOTO_BATCH.READ_CONCURRENCY, read, isOverLimit)

  if (!isOverLimit()) return { drafts, rejected, isOverLimit: false }
  drafts.forEach((draft) => URL.revokeObjectURL(draft.thumbnail.url))
  return { drafts: [], rejected, isOverLimit: true }
}

/** @param known 重複を確かめる相手。使えると分かった写真を、ここに足していく */
async function readPhotoFile(
  file: PhotoFile,
  known: Pick<PhotoDraft, 'file' | 'exif'>[]
): Promise<PhotoDraft | PhotoFileRejectReason> {
  if (file.size > PHOTO_UPLOAD.MAX_FILE_SIZE) return 'file_size'
  if (!(PHOTO_UPLOAD.ALLOWED_FILE_TYPES as readonly string[]).includes(file.type)) return 'file_format'

  const content = await openPhotoFile(file).catch(() => null)
  if (!content) return 'broken_file'
  const result = await extractExif(content)
  if (result.status === 'rejected') return result.reason
  if (known.some((photo) => isSamePhoto(photo, file, result.exif.takenAt))) return 'duplicate'
  // 縮小画像ができるのを待たずに足す。待つと、同時に読み取っている同じ写真を見逃すため
  known.push({ file, exif: result.exif })

  return createDraft(file, content, result.exif)
}

async function createDraft(
  file: PhotoFile,
  content: File,
  exif: ExifData
): Promise<PhotoDraft | PhotoFileRejectReason> {
  try {
    const thumbnail = await createPhotoThumbnail(content)
    return createPhotoDraft({ id: createDraftId(), file, exif, thumbnail })
  } catch {
    // 表示できない写真は、送る前の描き直しも必ず失敗する
    return 'broken_file'
  }
}
