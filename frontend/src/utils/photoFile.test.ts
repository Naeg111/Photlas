import { afterEach, describe, expect, it, vi } from 'vitest'
import { nativePhoto } from '../test/photoBatch'
import { getNativePhotoId, openPhotoFile } from './photoFile'

/** Spec#165（3.1）: 写真のファイルの開き方。アプリでは、大きな写真をメモリに持ち続けないよう、使うときだけ読む */
describe('openPhotoFile', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('Web で選んだファイルは、そのまま返す', async () => {
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
    expect(await openPhotoFile(file)).toBe(file)
    expect(getNativePhotoId(file)).toBeNull()
  })

  it('アプリで選んだ写真は、ネイティブ側が置いた一時ファイルから読む', async () => {
    // jsdom の File は、Node の Response が作る Blob を読めないので、jsdom の Blob を返す
    const fetchFile = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['photo']) }))
    vi.stubGlobal('fetch', fetchFile)
    const photo = nativePhoto('p1', { name: 'IMG_1.heic', type: 'image/heic' })

    const file = await openPhotoFile(photo)

    expect(fetchFile).toHaveBeenCalledWith(photo.url)
    expect([file.name, file.type, file.size]).toEqual(['IMG_1.heic', 'image/heic', 'photo'.length])
    expect(getNativePhotoId(photo)).toBe('p1')
  })

  it('一時ファイルがなくなっていたら、失敗にする', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
    await expect(openPhotoFile(nativePhoto('p1'))).rejects.toThrow()
  })
})
