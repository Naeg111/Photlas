import type { NativePhoto } from '../native/photoMatching'

/**
 * 投稿する写真のファイル。Web では選んだファイルそのもの、アプリではネイティブ側の一時ファイル（Spec#165）。
 * どちらも name・size・type を読める。
 */
export type PhotoFile = File | NativePhoto

/**
 * 写真の中身を読む。アプリの写真は、使うたびに一時ファイルから読む
 * （大きな写真を20枚もメモリに持ち続けると、アプリが落ちるおそれがあるため）。
 */
export async function openPhotoFile(photo: PhotoFile): Promise<File> {
  if (photo instanceof File) return photo
  const response = await fetch(photo.url)
  if (!response.ok) throw new Error('写真の一時ファイルを読めませんでした')
  return new File([await response.blob()], photo.name, { type: photo.type })
}

/** ネイティブ側が写真に付けた番号。Web で選んだ写真なら null */
export function getNativePhotoId(photo: PhotoFile): string | null {
  return photo instanceof File ? null : photo.id
}
