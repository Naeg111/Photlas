/**
 * Spec#162: 投稿画面の一覧に出す縮小画像を作る
 *
 * 20枚の元の画像をそのまま表示すると、スマホのメモリが足りなくなるおそれがあるため、縮小した画像を使う。
 */

import { PHOTO_BATCH } from './constants'
import type { PhotoThumbnail } from './photoDraft'

const OUTPUT_TYPE = 'image/jpeg'
const OUTPUT_QUALITY = 0.8

/**
 * @returns 縮小画像。url は、使い終わったら URL.revokeObjectURL で解放する
 * @throws 画像を表示できないとき（壊れている・ブラウザが HEIC に対応していないなど）。
 *         送る前の描き直し（stripExif）も同じ createImageBitmap を使うので、投稿もできない
 */
export async function createPhotoThumbnail(file: File): Promise<PhotoThumbnail> {
  const canvas = await drawThumbnail(file)
  const blob = await toBlob(canvas)
  return { url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height }
}

async function drawThumbnail(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, PHOTO_BATCH.THUMBNAIL_MAX_DIMENSION / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))

    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D context の取得に失敗しました')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    // 元の大きさの画像はメモリを多く使うので、失敗したときも必ず解放する
    bitmap.close()
  }
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('縮小画像を作れませんでした'))),
      OUTPUT_TYPE,
      OUTPUT_QUALITY
    )
  })
}
