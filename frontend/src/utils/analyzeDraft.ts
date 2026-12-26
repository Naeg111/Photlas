/**
 * Spec#162 3.5: 写真1枚の AI 解析
 */

import { resizeImageToBlobForAnalyze } from './cropImageToBlob'
import type { ExifData } from './extractExif'
import { analyzePhoto, type AnalyzeExifFields, type PhotoAnalyzeResponse } from './photoAnalyzeApi'
import type { PhotoDraft } from './photoDraft'
import { openPhotoFile } from './photoFile'

/** Rekognition のエラーのとき、解析 API はエラーにせず、中身が空（analyzeToken なし）の応答を返す */
export class EmptyAnalysisError extends Error {
  constructor() {
    super('AI の解析結果が空でした')
    this.name = 'EmptyAnalysisError'
  }
}

export async function analyzeDraft(draft: PhotoDraft, signal: AbortSignal): Promise<PhotoAnalyzeResponse> {
  const image = await resizeForAnalysis(await openPhotoFile(draft.file))
  if (signal.aborted) throw new DOMException('解析を止めました', 'AbortError')

  const response = await analyzePhoto(image, { signal, exif: toAnalyzeExif(draft.exif) })
  if (!response.analyzeToken) throw new EmptyAnalysisError()
  return response
}

async function resizeForAnalysis(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    return await resizeImageToBlobForAnalyze(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Spec#142: 縮小した画像には EXIF が残らないので、推定に使う値だけを別に送る。撮影位置は送らない */
function toAnalyzeExif(exif: ExifData): AnalyzeExifFields {
  return {
    focalLength35mm: exif.focalLength35mm,
    iso: exif.iso,
    exposureTimeSeconds: exif.exposureTimeSeconds,
    dateTimeOriginal: exif.takenAt,
    gpsAltitude: exif.gpsAltitude,
  }
}
