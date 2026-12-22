import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ApiError, uploadFileToS3 } from './apiClient'
import { DEVICE_TYPE_SLR } from './codeConstants'
import { createPhotoDraft, type PhotoDraft } from './photoDraft'
import { createPhoto, getPhotoUploadUrl, type PhotoResponse } from './photoPostingApi'
import { sendPhoto, type UploadProgress } from './photoSender'
import { resizeImageFile } from './resizeImageFile'
import { stripExif } from './stripExif'

/**
 * Spec#162 3.6: 写真1枚の送信と、失敗した段階からの送り直し
 */

vi.mock('./stripExif', () => ({ stripExif: vi.fn() }))
vi.mock('./resizeImageFile', () => ({ resizeImageFile: vi.fn() }))
vi.mock('./photoPostingApi', () => ({ getPhotoUploadUrl: vi.fn(), createPhoto: vi.fn() }))
vi.mock('./apiClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./apiClient')>()),
  uploadFileToS3: vi.fn(),
}))

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const NOW = new Date('2026-12-22T00:00:00Z')
const STRIPPED = new Blob(['stripped'], { type: 'image/jpeg' })

function createDraft(overrides: Partial<PhotoDraft> = {}): PhotoDraft {
  const draft = createPhotoDraft({
    id: 'photo-1',
    file: new File(['original'], 'photo.heic', { type: 'image/heic' }),
    exif: { takenAt: '2025-11-11T14:30:00', latitude: 35, longitude: 139 },
    thumbnail: { url: 'blob:thumb', width: 400, height: 300 },
  })
  return { ...draft, category: '夜景', deviceType: DEVICE_TYPE_SLR, ...overrides }
}

const apiError = (status: number, code?: string, extra: object = {}) =>
  new ApiError('failed', status, undefined, code ? { code, ...extra } : undefined)
const networkError = () => new TypeError('Failed to fetch')
const posted = (photoId: number) => ({ photo: { photo_id: photoId } }) as PhotoResponse

/** 1枚の写真を、済んだ段階を覚えながら何回か送る */
function createSender(draft = createDraft()) {
  let progress: UploadProgress | null = null
  return {
    send: (edited: PhotoDraft = draft, signal = new AbortController().signal) =>
      sendPhoto(edited, {
        progress,
        signal,
        onProgress: (next) => {
          progress = next
        },
      }),
  }
}

describe('sendPhoto (Spec#162)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    vi.resetAllMocks()
    vi.mocked(stripExif).mockResolvedValue(STRIPPED)
    let issued = 0
    vi.mocked(getPhotoUploadUrl).mockImplementation(async () => {
      issued += 1
      return { uploadUrl: `https://s3.example.com/${issued}`, objectKey: `uploads/1/${issued}.jpg` }
    })
    vi.mocked(uploadFileToS3).mockResolvedValue(undefined)
    vi.mocked(createPhoto).mockResolvedValue(posted(10))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('EXIF を消した画像を、変えたあとの形式で URL を発行してから送り、投稿する', async () => {
    const draft = createDraft({ crop: { centerX: 0.25, centerY: 0.75, zoom: 2 } })

    await expect(createSender(draft).send()).resolves.toEqual({ photoId: 10, hasIgnoredEdits: false })

    expect(stripExif).toHaveBeenCalledWith(draft.file)
    const crop = { cropCenterX: 0.25, cropCenterY: 0.75, cropZoom: 2 }
    expect(vi.mocked(getPhotoUploadUrl).mock.calls[0][0]).toEqual({
      extension: 'jpg',
      contentType: 'image/jpeg',
      ...crop,
    })
    expect(vi.mocked(uploadFileToS3).mock.calls[0].slice(0, 3)).toEqual([
      'https://s3.example.com/1',
      STRIPPED,
      crop,
    ])
    expect(vi.mocked(createPhoto).mock.calls[0][0]).toMatchObject({ s3ObjectKey: 'uploads/1/1.jpg' })
  })

  it('50MB を超える写真は、縮小してから送る', async () => {
    const draft = createDraft()
    Object.defineProperty(draft.file, 'size', { value: 60 * 1024 * 1024 })
    const resized = new File(['resized'], 'photo.jpg', { type: 'image/jpeg' })
    vi.mocked(resizeImageFile).mockResolvedValue(resized)

    await createSender(draft).send()

    expect(stripExif).toHaveBeenCalledWith(resized)
  })

  it('投稿だけに失敗した写真の送り直しは、投稿だけをやり直す', async () => {
    const sender = createSender()
    vi.mocked(createPhoto).mockRejectedValueOnce(apiError(503))
    await expect(sender.send()).rejects.toMatchObject({ status: 503 })

    await sender.send()

    expect(getPhotoUploadUrl).toHaveBeenCalledTimes(1)
    expect(uploadFileToS3).toHaveBeenCalledTimes(1)
    expect(createPhoto).toHaveBeenCalledTimes(2)
  })

  it('アップロードに失敗した写真の送り直しは、同じ URL へのアップロードからやり直す', async () => {
    const sender = createSender()
    vi.mocked(uploadFileToS3).mockRejectedValueOnce(networkError())
    await expect(sender.send()).rejects.toThrow('Failed to fetch')
    expect(createPhoto).not.toHaveBeenCalled()

    await sender.send()

    expect(getPhotoUploadUrl).toHaveBeenCalledTimes(1)
    expect(uploadFileToS3).toHaveBeenCalledTimes(2)
    expect(createPhoto).toHaveBeenCalledTimes(1)
  })

  describe('アップロード URL の発行からやり直す場合', () => {
    /** 1回目を失敗させ、時間やトリミングを変えて送り直し、2つ目の URL で投稿したかを確かめる */
    async function expectReissued(resend: () => Promise<unknown>) {
      await resend()
      expect(getPhotoUploadUrl).toHaveBeenCalledTimes(2)
      expect(vi.mocked(uploadFileToS3).mock.calls.at(-1)?.[0]).toBe('https://s3.example.com/2')
      expect(vi.mocked(createPhoto).mock.calls.at(-1)?.[0].s3ObjectKey).toBe('uploads/1/2.jpg')
    }

    it('URL を発行したあとでトリミングを直した', async () => {
      const sender = createSender()
      vi.mocked(createPhoto).mockRejectedValueOnce(apiError(503))
      await expect(sender.send()).rejects.toThrow()

      await expectReissued(() => sender.send(createDraft({ crop: { centerX: 0.3, centerY: 0.5, zoom: 1 } })))
    })

    it('アップロードの前に URL の期限（10分）が切れた', async () => {
      const sender = createSender()
      vi.mocked(uploadFileToS3).mockRejectedValueOnce(networkError())
      await expect(sender.send()).rejects.toThrow()

      vi.setSystemTime(NOW.getTime() + 10 * MINUTE)
      await expectReissued(() => sender.send())
    })

    it('アップロードから20時間を過ぎた', async () => {
      const sender = createSender()
      vi.mocked(createPhoto).mockRejectedValueOnce(apiError(429, 'POST_QUOTA_EXCEEDED'))
      await expect(sender.send()).rejects.toThrow()

      vi.setSystemTime(NOW.getTime() + 20 * HOUR + 1)
      await expectReissued(() => sender.send())
    })

    it('S3 に 403 で断られた', async () => {
      const sender = createSender()
      vi.mocked(uploadFileToS3).mockRejectedValueOnce(apiError(403))
      await expect(sender.send()).rejects.toMatchObject({ status: 403 })

      await expectReissued(() => sender.send())
    })

    it('投稿 API が「S3 にファイルがない」（UPLOAD_NOT_FOUND）を返した', async () => {
      const sender = createSender()
      vi.mocked(createPhoto)
        .mockRejectedValueOnce(apiError(503))
        .mockRejectedValueOnce(apiError(400, 'UPLOAD_NOT_FOUND'))
      await expect(sender.send()).rejects.toMatchObject({ status: 503 })

      await expectReissued(() => sender.send())
    })
  })

  it('アップロードから20時間以内なら、URL の期限が切れていても投稿だけをやり直す', async () => {
    const sender = createSender()
    vi.mocked(createPhoto).mockRejectedValueOnce(apiError(429, 'POST_QUOTA_EXCEEDED'))
    await expect(sender.send()).rejects.toThrow()

    vi.setSystemTime(NOW.getTime() + 19 * HOUR)
    await sender.send()

    expect(getPhotoUploadUrl).toHaveBeenCalledTimes(1)
    expect(createPhoto).toHaveBeenCalledTimes(2)
  })

  it('発行からやり直しても断られ続けるときは、1回の送り直しで何度も繰り返さない', async () => {
    const sender = createSender()
    vi.mocked(uploadFileToS3).mockRejectedValue(apiError(403))
    await expect(sender.send()).rejects.toThrow()
    await expect(sender.send()).rejects.toMatchObject({ status: 403 })

    expect(getPhotoUploadUrl).toHaveBeenCalledTimes(2)
  })

  it('S3 が 412（すでにファイルがある）を返したら、アップロード済みとして投稿へ進む', async () => {
    const sender = createSender()
    vi.mocked(uploadFileToS3).mockRejectedValueOnce(networkError()).mockRejectedValueOnce(apiError(412))
    await expect(sender.send()).rejects.toThrow()

    await expect(sender.send()).resolves.toMatchObject({ photoId: 10 })
    expect(getPhotoUploadUrl).toHaveBeenCalledTimes(1)
  })

  it('S3 が 409（書き込みの途中）を返したら、少し待ってからもう一度アップロードする', async () => {
    vi.mocked(uploadFileToS3).mockRejectedValueOnce(apiError(409)).mockRejectedValueOnce(apiError(412))

    const result = createSender().send()
    await vi.advanceTimersByTimeAsync(0)
    expect(uploadFileToS3).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1000)
    await expect(result).resolves.toMatchObject({ photoId: 10 })
    expect(uploadFileToS3).toHaveBeenCalledTimes(2)
  })

  describe('送り直しのアップロードも通信エラーになったとき', () => {
    async function failFirstUpload() {
      const sender = createSender()
      vi.mocked(uploadFileToS3).mockRejectedValueOnce(networkError()).mockRejectedValueOnce(networkError())
      await expect(sender.send()).rejects.toThrow()
      return sender
    }

    it('実際には届いていたかもしれないので、投稿を試す', async () => {
      const sender = await failFirstUpload()
      await expect(sender.send()).resolves.toMatchObject({ photoId: 10 })
      expect(getPhotoUploadUrl).toHaveBeenCalledTimes(1)
    })

    it('届いていなければ（UPLOAD_NOT_FOUND）、発行からやり直す', async () => {
      const sender = await failFirstUpload()
      vi.mocked(createPhoto).mockRejectedValueOnce(apiError(400, 'UPLOAD_NOT_FOUND'))

      await expect(sender.send()).resolves.toMatchObject({ photoId: 10 })
      expect(vi.mocked(createPhoto).mock.calls.at(-1)?.[0].s3ObjectKey).toBe('uploads/1/2.jpg')
    })
  })

  describe('すでに投稿できていた写真の送り直し（409 PHOTO_ALREADY_POSTED）', () => {
    async function resendAlreadyPosted(edited?: PhotoDraft) {
      const sender = createSender()
      vi.mocked(createPhoto)
        .mockRejectedValueOnce(networkError())
        .mockRejectedValueOnce(apiError(409, 'PHOTO_ALREADY_POSTED', { photoId: 77 }))
      await expect(sender.send()).rejects.toThrow()
      return sender.send(edited)
    }

    it('投稿できたものとして、応答の写真の ID を返す', async () => {
      await expect(resendAlreadyPosted()).resolves.toEqual({ photoId: 77, hasIgnoredEdits: false })
    })

    it('送り直す前に項目を直していたら、直した内容が反映されていないことを返す', async () => {
      await expect(resendAlreadyPosted(createDraft({ category: '動物' }))).resolves.toEqual({
        photoId: 77,
        hasIgnoredEdits: true,
      })
    })
  })

  it('断られたあとに直して送った内容が投稿されていたら、反映されていないとは言わない', async () => {
    const sender = createSender()
    const edited = createDraft({ category: '動物' })
    vi.mocked(createPhoto)
      .mockRejectedValueOnce(apiError(429, 'POST_QUOTA_EXCEEDED'))
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(apiError(409, 'PHOTO_ALREADY_POSTED', { photoId: 77 }))
    await expect(sender.send()).rejects.toThrow()
    await expect(sender.send(edited)).rejects.toThrow()

    await expect(sender.send(edited)).resolves.toEqual({ photoId: 77, hasIgnoredEdits: false })
  })

  it('止めたら、次の段階へ進まない', async () => {
    const controller = new AbortController()
    vi.mocked(stripExif).mockImplementation(async () => {
      controller.abort()
      return STRIPPED
    })

    await expect(createSender().send(undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(getPhotoUploadUrl).not.toHaveBeenCalled()
  })

  it('API と S3 への通信に、中断の合図を渡す', async () => {
    const { signal } = new AbortController()

    await createSender().send(undefined, signal)

    expect(vi.mocked(getPhotoUploadUrl).mock.calls[0][1]).toEqual({ signal })
    expect(vi.mocked(uploadFileToS3).mock.calls[0][3]).toBe(signal)
    expect(vi.mocked(createPhoto).mock.calls[0][1]).toEqual({ signal })
  })
})
