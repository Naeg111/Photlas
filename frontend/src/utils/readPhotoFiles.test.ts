import { describe, it, expect, vi, beforeEach } from 'vitest'
import { acceptedExif } from '../test/exifResult'
import { createPhotoThumbnail } from './createPhotoThumbnail'
import { extractExif, type ExifReadResult } from './extractExif'
import { createPhotoDraft } from './photoDraft'
import { readPhotoFiles } from './readPhotoFiles'

/**
 * Spec#162 3.1: 選んだ写真を読み取り、投稿に使えない写真を外す
 */

vi.mock('./extractExif', () => ({ extractExif: vi.fn() }))
vi.mock('./createPhotoThumbnail', () => ({ createPhotoThumbnail: vi.fn() }))

const THUMBNAIL = { url: 'blob:thumb', width: 640, height: 480 }
const MAX_COUNT = 20

const jpeg = (name: string, content = 'x') => new File([content], name, { type: 'image/jpeg' })

/** ファイル名ごとに、EXIF の読み取り結果を決める */
function mockExif(results: Record<string, ExifReadResult>) {
  vi.mocked(extractExif).mockImplementation(async (file) => results[file.name] ?? acceptedExif())
}

const names = (result: Awaited<ReturnType<typeof readPhotoFiles>>) => result.drafts.map((draft) => draft.file.name)

describe('readPhotoFiles', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(createPhotoThumbnail).mockResolvedValue(THUMBNAIL)
    mockExif({})
  })

  it('使える写真を、縮小画像と撮影日時などの情報を付けて返す', async () => {
    mockExif({ 'a.jpg': acceptedExif({ takenAt: '2025-01-02T03:04:05', latitude: 35, longitude: 139 }) })

    const { drafts, rejected } = await readPhotoFiles([jpeg('a.jpg')], [], MAX_COUNT)

    expect(rejected).toEqual([])
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({
      thumbnail: THUMBNAIL,
      exif: { takenAt: '2025-01-02T03:04:05' },
      position: { lat: 35, lng: 139 },
    })
  })

  it('使えない写真だけを理由つきで外し、ほかの写真は返す', async () => {
    const tooLarge = jpeg('large.jpg')
    Object.defineProperty(tooLarge, 'size', { value: 100 * 1024 * 1024 + 1 })
    mockExif({
      'no-date.jpg': { status: 'rejected', reason: 'no_taken_at' },
      'future.jpg': { status: 'rejected', reason: 'invalid_taken_at' },
      'broken.jpg': { status: 'rejected', reason: 'broken_file' },
    })

    const result = await readPhotoFiles(
      [
        tooLarge,
        new File(['x'], 'photo.gif', { type: 'image/gif' }),
        jpeg('no-date.jpg'),
        jpeg('future.jpg'),
        jpeg('broken.jpg'),
        jpeg('ok.jpg'),
      ],
      [],
      MAX_COUNT
    )

    expect(names(result)).toEqual(['ok.jpg'])
    expect(result.rejected.map(({ file, reason }) => [file.name, reason]).sort()).toEqual([
      ['broken.jpg', 'broken_file'],
      ['future.jpg', 'invalid_taken_at'],
      ['large.jpg', 'file_size'],
      ['no-date.jpg', 'no_taken_at'],
      ['photo.gif', 'file_format'],
    ])
  })

  it('表示できない写真（Chrome で選んだ HEIC など）は、壊れている写真と同じ扱いで外す', async () => {
    vi.mocked(createPhotoThumbnail).mockRejectedValue(new Error('decode failed'))

    const { drafts, rejected } = await readPhotoFiles(
      [new File(['x'], 'photo.heic', { type: 'image/heic' })],
      [],
      MAX_COUNT
    )

    expect(drafts).toEqual([])
    expect(rejected.map(({ reason }) => reason)).toEqual(['broken_file'])
  })

  it('すでに選んでいる写真と、いっしょに選んだ中の同じ写真は、追加しない', async () => {
    const existing = createPhotoDraft({
      id: 'existing',
      file: jpeg('a.jpg'),
      exif: { takenAt: '2025-11-11T14:30:00' },
      thumbnail: THUMBNAIL,
    })
    mockExif({
      'a.jpg': acceptedExif({ takenAt: '2025-11-11T14:30:00' }),
      'b.jpg': acceptedExif({ takenAt: '2025-11-12T14:30:00' }),
    })

    const result = await readPhotoFiles([jpeg('a.jpg'), jpeg('b.jpg'), jpeg('b.jpg')], [existing], MAX_COUNT)

    expect(names(result)).toEqual(['b.jpg'])
    expect(result.rejected.map(({ reason }) => reason)).toEqual(['duplicate', 'duplicate'])
  })

  it('同じ写真を同時に読み取っていて、先の写真の縮小画像がまだできていなくても、追加しない', async () => {
    mockExif({ 'a.jpg': acceptedExif({ takenAt: '2025-11-11T14:30:00' }) })
    vi.mocked(createPhotoThumbnail).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(THUMBNAIL), 10))
    )

    const result = await readPhotoFiles([jpeg('a.jpg'), jpeg('a.jpg')], [], MAX_COUNT)

    expect(names(result)).toEqual(['a.jpg'])
    expect(result.rejected.map(({ reason }) => reason)).toEqual(['duplicate'])
  })

  it('使えない写真を外したあとの枚数が上限以内なら、すべて返す（22枚のうち3枚を外して19枚）', async () => {
    const files = Array.from({ length: 22 }, (_, i) => jpeg(`${i}.jpg`))
    mockExif(Object.fromEntries([0, 1, 2].map((i) => [`${i}.jpg`, { status: 'rejected', reason: 'no_taken_at' }])))

    const { drafts, isOverLimit } = await readPhotoFiles(files, [], MAX_COUNT)

    expect(drafts).toHaveLength(19)
    expect(isOverLimit).toBe(false)
  })

  it('上限を超えると分かったら、残りを読み取らずにやめ、1枚も返さない', async () => {
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL }))
    const files = Array.from({ length: 50 }, (_, i) => jpeg(`${i}.jpg`))

    const { drafts, isOverLimit } = await readPhotoFiles(files, [], MAX_COUNT)

    expect(isOverLimit).toBe(true)
    expect(drafts).toEqual([])
    expect(vi.mocked(extractExif).mock.calls.length).toBeLessThan(25)
    expect(revokeObjectURL).toHaveBeenCalledTimes(vi.mocked(createPhotoThumbnail).mock.calls.length)
  })
})
