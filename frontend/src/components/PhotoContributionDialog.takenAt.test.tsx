import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import i18n from '../i18n'
import { PhotoContributionDialog } from './PhotoContributionDialog'
import type { ExifData, ExifReadResult } from '../utils/extractExif'
import { analyzePhoto } from '../utils/photoAnalyzeApi'
import { PHOTO_UPLOAD } from '../utils/constants'
import { acceptedExif } from '../test/exifResult'

/**
 * Spec#161: 投稿画面での撮影日時の扱い（弾く・選び直し・表示・送信）
 */
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}))

vi.mock('motion/react', () => ({
  motion: { div: ({ children, ...props }: any) => <div {...props}>{children}</div> },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

vi.mock('@mapbox/search-js-core', () => ({
  SearchBoxCore: vi.fn(() => ({
    suggest: vi.fn().mockResolvedValue({ suggestions: [] }),
    retrieve: vi.fn().mockResolvedValue({ features: [] }),
  })),
  SessionToken: vi.fn(),
}))

vi.mock('./InlineMapPicker', () => ({ InlineMapPicker: () => <div data-testid="inline-map-picker" /> }))

vi.mock('react-easy-crop', () => ({ default: () => <div data-testid="cropper-component" /> }))

vi.mock('../utils/cropImageToBlob', () => ({
  resizeImageToBlobForAnalyze: vi.fn().mockResolvedValue(new Blob(['resized'])),
}))

vi.mock('../utils/photoAnalyzeApi', () => ({
  analyzePhoto: vi.fn().mockResolvedValue({
    categories: [],
    weather: null,
    confidence: {},
    analyzeToken: '',
    parentFallbacks: [],
    exifRulesFired: [],
    suggestedTags: [],
  }),
}))

const mockExtractExif = vi.fn<(file: File) => Promise<ExifReadResult>>()
vi.mock('../utils/extractExif', () => ({
  extractExif: (file: File) => mockExtractExif(file),
}))

global.URL.createObjectURL = vi.fn(() => 'blob:mock-url')
global.URL.revokeObjectURL = vi.fn()

const EXIF: ExifData = { takenAt: '2025-11-11T14:30:00', latitude: 34.6937, longitude: 135.5023 }

const MESSAGES = {
  no_taken_at: '撮影日時の情報がない写真は投稿できません。カメラやスマートフォンで撮影した元の写真を選んでください。',
  invalid_taken_at:
    '撮影日時が正しくない写真（未来の日時や、1990年より前の日時）は投稿できません。カメラの日時の設定を確かめてください。',
  read_failed:
    '写真の情報を読み取れませんでした。通信状態を確かめ、ページを再読み込みしてから、もう一度お試しください。',
  broken_file: 'この写真は読み取れません。別の写真を選んでください。',
} as const

const accepted = (exif: Partial<ExifData> = {}) => acceptedExif({ ...EXIF, ...exif })
const rejected = (reason: keyof typeof MESSAGES): ExifReadResult => ({ status: 'rejected', reason })

const jpeg = (name = 'test.jpg') => new File(['test'], name, { type: 'image/jpeg' })
const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement
const props = { open: true, onOpenChange: vi.fn() }

/** 好きなときに結果を返せる、読み取り中の状態を作る */
function pendingRead() {
  let resolve!: (result: ExifReadResult) => void
  const promise = new Promise<ExifReadResult>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('PhotoContributionDialog の撮影日時 (Spec#161)', () => {
  const gtag = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('gtag', gtag)
    mockExtractExif.mockResolvedValue(accepted())
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await i18n.changeLanguage('ja')
  })

  describe('投稿に使えない写真', () => {
    it.each(Object.entries(MESSAGES))(
      '%s の写真は、理由に合ったメッセージを出して選べないようにし、AI 解析もしない',
      async (reason, message) => {
        mockExtractExif.mockResolvedValue(rejected(reason as keyof typeof MESSAGES))
        const user = userEvent.setup()
        render(<PhotoContributionDialog {...props} />)

        await user.upload(fileInput(), jpeg())

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
        expect(toast.error).toHaveBeenCalledTimes(1)
        expect(screen.queryByTestId('photo-crop-area')).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: '写真を選択' })).toBeInTheDocument()
        expect(analyzePhoto).not.toHaveBeenCalled()
      },
    )

    it('弾いた理由とファイルの形式を計測する', async () => {
      mockExtractExif.mockResolvedValue(rejected('invalid_taken_at'))
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} />)

      await user.upload(fileInput(), new File(['test'], 'test.png', { type: 'image/png' }))

      await waitFor(() => expect(gtag).toHaveBeenCalledTimes(1))
      expect(gtag).toHaveBeenCalledWith('event', 'photo_select_rejected', {
        reason: 'invalid_taken_at',
        file_type: 'png',
      })
    })

    it('使える写真は、これまでどおりプレビューと AI 解析を行い、弾いた計測はしない', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} />)

      await user.upload(fileInput(), jpeg())

      expect(await screen.findByTestId('photo-crop-area')).toBeInTheDocument()
      await waitFor(() => expect(analyzePhoto).toHaveBeenCalledTimes(1))
      expect(toast.error).not.toHaveBeenCalled()
      expect(gtag).not.toHaveBeenCalledWith('event', 'photo_select_rejected', expect.anything())
    })
  })

  describe('選び直し', () => {
    it('撮影日時のエラーのあと、同じ写真を選び直すと、もう一度確かめてメッセージを出す', async () => {
      mockExtractExif.mockResolvedValue(rejected('no_taken_at'))
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} />)
      const file = jpeg()

      await user.upload(fileInput(), file)
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      await user.upload(fileInput(), file)

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    })

    it('大きさのエラーのあと、同じ写真を選び直すと、もう一度メッセージを出す。弾いた計測はしない', async () => {
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} />)
      const file = jpeg()
      Object.defineProperty(file, 'size', { value: PHOTO_UPLOAD.MAX_FILE_SIZE + 1 })

      await user.upload(fileInput(), file)
      await user.upload(fileInput(), file)

      expect(toast.error).toHaveBeenCalledTimes(2)
      expect(toast.error).toHaveBeenLastCalledWith('ファイルサイズは100MB以下にしてください。')
      expect(gtag).not.toHaveBeenCalled()
    })

    it('形式のエラーのあと、同じファイルを選び直すと、もう一度メッセージを出す。弾いた計測はしない', async () => {
      const user = userEvent.setup({ applyAccept: false })
      render(<PhotoContributionDialog {...props} />)
      const file = new File(['test'], 'test.gif', { type: 'image/gif' })

      await user.upload(fileInput(), file)
      await user.upload(fileInput(), file)

      expect(toast.error).toHaveBeenCalledTimes(2)
      expect(gtag).not.toHaveBeenCalled()
    })

    it('読み取り中に別の写真を選ぶと、あとから前の写真の結果が届いても、最後に選んだ写真を使う', async () => {
      const first = pendingRead()
      const second = pendingRead()
      mockExtractExif.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} />)

      await user.upload(fileInput(), jpeg('first.jpg'))
      await user.upload(fileInput(), jpeg('second.jpg'))
      await act(async () => second.resolve(accepted({ cameraBody: 'Second Camera' })))
      await act(async () => first.resolve(accepted({ cameraBody: 'First Camera' })))

      expect(screen.getByText('Second Camera')).toBeInTheDocument()
      expect(screen.queryByText('First Camera')).not.toBeInTheDocument()
    })

    it('読み取り中に別の写真を選ぶと、前の写真を弾くメッセージは出さない', async () => {
      const first = pendingRead()
      mockExtractExif.mockReturnValueOnce(first.promise).mockResolvedValueOnce(accepted())
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} />)

      await user.upload(fileInput(), jpeg('first.jpg'))
      await user.upload(fileInput(), jpeg('second.jpg'))
      await act(async () => first.resolve(rejected('no_taken_at')))

      expect(await screen.findByTestId('photo-crop-area')).toBeInTheDocument()
      expect(toast.error).not.toHaveBeenCalled()
      expect(gtag).not.toHaveBeenCalledWith('event', 'photo_select_rejected', expect.anything())
    })

    it('読み取り中に画面を閉じて開き直しても、前の写真は出ない', async () => {
      const reading = pendingRead()
      mockExtractExif.mockReturnValueOnce(reading.promise)
      const user = userEvent.setup()
      const { rerender } = render(<PhotoContributionDialog {...props} />)

      await user.upload(fileInput(), jpeg())
      rerender(<PhotoContributionDialog {...props} open={false} />)
      rerender(<PhotoContributionDialog {...props} />)
      await act(async () => reading.resolve(accepted()))

      expect(screen.getByRole('button', { name: '写真を選択' })).toBeInTheDocument()
      expect(screen.queryByTestId('photo-crop-area')).not.toBeInTheDocument()
    })

    it('読み取り中に画面ごと消えたあとで弾く結果が届いても、メッセージを出さない', async () => {
      const reading = pendingRead()
      mockExtractExif.mockReturnValueOnce(reading.promise)
      const user = userEvent.setup()
      const { unmount } = render(<PhotoContributionDialog {...props} />)

      await user.upload(fileInput(), jpeg())
      unmount()
      await act(async () => reading.resolve(rejected('no_taken_at')))

      expect(toast.error).not.toHaveBeenCalled()
    })
  })

  describe('撮影日時の表示', () => {
    it.each([
      ['ja', '撮影日時', '2025年11月11日 14:30'],
      ['en', 'Date Taken', 'November 11, 2025 at 14:30'],
    ])('%s: 選んだ写真の撮影日時を、写真の詳細と同じ書式で表示する', async (language, label, text) => {
      await i18n.changeLanguage(language)
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} />)

      await user.upload(fileInput(), jpeg())

      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.getByText(label)).toBeInTheDocument()
    })
  })

  describe('送信', () => {
    async function submit(exif: Partial<ExifData>) {
      mockExtractExif.mockResolvedValue(accepted(exif))
      const onSubmit = vi.fn().mockResolvedValue(undefined)
      const user = userEvent.setup()
      render(<PhotoContributionDialog {...props} onSubmit={onSubmit} />)
      await user.upload(fileInput(), jpeg())
      await screen.findByTestId('photo-crop-area')
      await user.click(screen.getByText('自然風景').closest('div[class*="cursor-pointer"]')!)
      await user.click(screen.getByText('一眼レフ').closest('div[class*="cursor-pointer"]')!)
      await user.click(screen.getByRole('button', { name: '投稿する' }))
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
      return onSubmit.mock.calls[0][0]
    }

    it('オフセットを読み取れた写真は、撮影日時と一緒にオフセットと出どころ（1601）を渡す', async () => {
      expect(await submit({ takenAtOffsetMinutes: 540 })).toMatchObject({
        takenAt: '2025-11-11T14:30:00',
        takenAtOffsetMinutes: 540,
        takenAtOffsetSource: 1601,
      })
    })

    it('オフセットが 0（UTC）の写真も、オフセットなしとは区別して渡す', async () => {
      expect(await submit({ takenAtOffsetMinutes: 0 })).toMatchObject({
        takenAtOffsetMinutes: 0,
        takenAtOffsetSource: 1601,
      })
    })

    it('オフセットを読み取れない写真は、オフセットと出どころのどちらも渡さない', async () => {
      const data = await submit({})

      expect(data.takenAt).toBe('2025-11-11T14:30:00')
      expect(data.takenAtOffsetMinutes).toBeUndefined()
      expect(data.takenAtOffsetSource).toBeUndefined()
    })
  })
})
