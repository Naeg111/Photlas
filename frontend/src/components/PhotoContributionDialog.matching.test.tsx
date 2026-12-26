import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { ClockQuestion, MatchResult, MatchStep, PickedPhotos } from '../native/photoMatching'
import { acceptedExif } from '../test/exifResult'
import { fakePlugin, recordingState, resetFakeRecording } from '../test/fakeRecording'
import { nativePhoto, photoMatch, postQuota } from '../test/photoBatch'
import { createPhotoThumbnail } from '../utils/createPhotoThumbnail'
import { extractExif, type ExifReadResult } from '../utils/extractExif'
import { fetchPostQuota } from '../utils/photoPostingApi'
import { fetchTags } from '../utils/tagsApi'
import { PhotoContributionDialog } from './PhotoContributionDialog'

/**
 * Spec#165: アプリで選んだ写真の、撮影場所の推定と確認（期待値は spec の 3.1〜3.3・3.6・3.10 から）
 */

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock('../native/photlasRecording', async () => (await import('../test/fakeRecording')).fakeRecordingModule)
vi.mock('../utils/nativeApp', () => ({ isNativeApp: vi.fn(() => true), getAppPlatform: vi.fn() }))
vi.mock('../utils/extractExif', () => ({ extractExif: vi.fn() }))
vi.mock('../utils/createPhotoThumbnail', () => ({ createPhotoThumbnail: vi.fn() }))
vi.mock('../utils/photoPostingApi', () => ({ fetchPostQuota: vi.fn() }))
vi.mock('../utils/tagsApi', () => ({ fetchTags: vi.fn() }))
vi.mock('./PhotoCropEditor', () => ({ PhotoCropEditor: () => null }))
/** 地図で選ぶ場所。はじめは、推定した場所から約100m */
let selectedPosition = { lat: 25.034, lng: 121.5654 }
vi.mock('./PhotoLocationPicker', () => ({
  PhotoLocationPicker: ({ onSelect }: { onSelect: (position: { lat: number; lng: number }) => void }) => (
    <button onClick={() => onSelect(selectedPosition)}>この場所にする</button>
  ),
}))

const gtag = vi.fn()
const callbacks = { onOpenChange: vi.fn(), onUnauthorized: vi.fn(), onPhotosPosted: vi.fn() }

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => userEvent.click(button(name))
const heading = (name: string) => screen.queryByRole('heading', { name })
const listCards = () => screen.queryAllByTestId('photo-card')
const reviewCards = () => screen.queryAllByTestId('match-card')
const errors = () => vi.mocked(toast.error).mock.calls.map(([message]) => message)
const events = () => gtag.mock.calls.filter(([, name]) => name === 'photo_match_result').map(([, , params]) => params)
/** 地図の画像を取りに行った通信 */
const mapRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('mapbox.com'))
const removedIds = () => fakePlugin.removePhotos.mock.calls.flatMap(([{ ids }]) => ids)

const done = (overrides: Partial<MatchResult> = {}): MatchStep => ({
  status: 'done', matches: [], unmatchedIds: [], clockChoices: [], usesTimeQr: false, ...overrides,
})

const clockQuestion = (photoIds: string[], overrides: Partial<ClockQuestion> = {}): ClockQuestion => ({
  id: 'q1',
  photoIds,
  options: [
    { id: 'jp', offsetMinutes: 540, placeName: '日本時間', photoCount: 2, isSelected: false },
    { id: 'tw', offsetMinutes: 480, placeName: '台湾時間', photoCount: 1, isSelected: false },
  ],
  ...overrides,
})

/** 写真の名前ごとに、EXIF の読み取り結果を決める。決めていない写真には GPS がない */
let exifByName: Record<string, ExifReadResult> = {}

function setPicked(ids: string[], overrides: Partial<PickedPhotos> = {}) {
  recordingState.picked = {
    photos: ids.map((id) => nativePhoto(id)), unreadableCount: 0, timeQrCount: 0, hasLargeClockGap: false, ...overrides,
  }
}

async function openDialog() {
  const view = render(<PhotoContributionDialog open {...callbacks} />)
  await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument())
  return view
}

/** 写真を選んで、照合が進むのを待つ */
async function pick(ids: string[], steps: MatchStep[], overrides: Partial<PickedPhotos> = {}) {
  setPicked(ids, overrides)
  recordingState.matchSteps = steps
  await click(/写真を(選択|追加)/)
  await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument())
}

describe('Spec#165 - アプリの写真の選択と撮影場所の確認', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    resetFakeRecording()
    exifByName = {}
    selectedPosition = { lat: 25.034, lng: 121.5654 }
    await i18n.changeLanguage('ja')
    vi.stubGlobal('gtag', gtag)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('photo')))
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:map'), revokeObjectURL: vi.fn() }))
    vi.mocked(fetchPostQuota).mockResolvedValue(postQuota())
    vi.mocked(fetchTags).mockResolvedValue({ tags: [] } as never)
    vi.mocked(createPhotoThumbnail).mockResolvedValue({ url: 'blob:thumb', width: 400, height: 300 })
    vi.mocked(extractExif).mockImplementation(async (file) =>
      exifByName[file.name] ?? acceptedExif({ takenAt: '2025-12-29T14:05:00', cameraBody: 'SONY ILCE-7M4' })
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  describe('写真の選択（3.1）', () => {
    it('OS の写真選択画面を使い、あと何枚選べるかを渡す', async () => {
      vi.mocked(fetchPostQuota).mockResolvedValue(postQuota({ postsRemaining: 5 }))
      exifByName['gps.jpeg'] = acceptedExif({ latitude: 35, longitude: 139 })
      await openDialog()
      expect(document.querySelector('input[type="file"]')).toBeNull()

      await pick(['gps'], [])
      await pick([], [])

      expect(fakePlugin.pickPhotos.mock.calls).toEqual([[{ limit: 5 }], [{ limit: 4 }]])
    })

    it('Web では、今までどおりファイルを選ぶ', async () => {
      recordingState.isAvailable = false
      await openDialog()
      expect(document.querySelector('input[type="file"]')).not.toBeNull()
      expect(fakePlugin.closePhotos).not.toHaveBeenCalled()
    })

    it('GPS のある写真は、照合も確認もせずに一覧に入れる', async () => {
      exifByName['gps.jpeg'] = acceptedExif({ latitude: 35, longitude: 139 })
      await openDialog()
      await pick(['gps', 'camera'], [done({ matches: [photoMatch('camera')] })])

      expect(fakePlugin.matchPhotos).toHaveBeenCalledExactlyOnceWith({ ids: ['camera'], language: 'ja' })
      expect(reviewCards()).toHaveLength(1)
      await click('まとめて確定')
      expect(listCards()).toHaveLength(2)
    })

    it('GPS の写真だけなら、照合せず、計測もしない', async () => {
      exifByName['gps.jpeg'] = acceptedExif({ latitude: 35, longitude: 139 })
      await openDialog()
      await pick(['gps'], [])
      expect(fakePlugin.matchPhotos).not.toHaveBeenCalled()
      expect(listCards()).toHaveLength(1)
      expect(events()).toEqual([])
    })

    it('投稿に使えない写真は、照合の前に外し、一時ファイルも消す', async () => {
      exifByName['old.jpeg'] = { status: 'rejected', reason: 'no_taken_at' }
      await openDialog()
      await pick(['old', 'camera'], [done({ matches: [photoMatch('camera')] })])
      expect(errors()[0]).toContain('撮影日時の情報がない写真1枚を外しました')
      expect(removedIds()).toEqual(['old'])
      expect(fakePlugin.matchPhotos.mock.calls[0][0].ids).toEqual(['camera'])
    })

    it('受け取れなかった写真（iCloud から取れないなど）の枚数を知らせる', async () => {
      await openDialog()
      await pick([], [], { unreadableCount: 2 })
      expect(errors()).toEqual(['読み取れない写真2枚を外しました。別の写真を選んでください。'])
    })

    it('OS の画面で多く選びすぎて受け取れなかったら、選べる枚数を知らせる', async () => {
      await openDialog()
      await pick([], [], { isOverLimit: true })
      expect(errors()).toEqual(['一度に投稿できるのは20枚までです'])
      expect(fakePlugin.matchPhotos).not.toHaveBeenCalled()
    })

    it('選べる枚数を超えたら1枚も一覧に入れず、一時ファイルも消す', async () => {
      const ids = Array.from({ length: 21 }, (_, index) => `photo${index}`)
      await openDialog()
      await pick(ids, [])
      expect(errors()).toEqual(['一度に投稿できるのは20枚までです'])
      expect(listCards()).toHaveLength(0)
      expect(removedIds()).toEqual(ids)
      expect(fakePlugin.matchPhotos).not.toHaveBeenCalled()
    })

    it('推定できなかった写真は一覧に入れず、枚数を知らせる。全部外れても計測する', async () => {
      await openDialog()
      await pick(['a', 'b'], [done({ unmatchedIds: ['a', 'b'] })])
      expect(heading('写真を投稿')).toBeInTheDocument()
      expect(listCards()).toHaveLength(0)
      expect(errors()).toEqual([
        '位置の記録がない時刻の写真2枚を外しました。位置を記録している間に撮影した写真を選んでください。',
      ])
      expect(removedIds()).toEqual(['a', 'b'])
      expect(events()).toEqual([{
        matched_count: 0, high_count: 0, medium_count: 0, low_count: 0, unmatched_count: 2,
        time_qr_used: false, question_shown: false, clock_reselected: false,
      }])
    })

    it('照合に失敗したら、選んだ写真を外して知らせる', async () => {
      await openDialog()
      await pick(['a'], [])
      expect(errors()).toEqual(['撮影場所を推定できませんでした。時間をおいて、もう一度お試しください。'])
      expect(listCards()).toHaveLength(0)
      expect(removedIds()).toEqual(['a'])
      expect(events()).toEqual([])
    })

    it('一覧から外した写真と、投稿画面を閉じたときの写真の一時ファイルを消す', async () => {
      const { unmount } = await openDialog()
      await pick(['a', 'b'], [done({ matches: [photoMatch('a'), photoMatch('b')] })])
      await click('まとめて確定')
      await userEvent.click(within(listCards()[0]).getByRole('button', { name: 'この写真を外す' }))
      expect(removedIds()).toEqual(['a'])

      fakePlugin.closePhotos.mockClear()
      unmount()
      expect(fakePlugin.closePhotos).toHaveBeenCalledOnce()
    })
  })

  it('投稿画面を開いたときに、前に残った写真の一時ファイルを消す', async () => {
    await openDialog()
    expect(fakePlugin.closePhotos).toHaveBeenCalledOnce()
  })

  describe('時刻合わせ QR（3.2）', () => {
    it('読み取れたことを知らせる', async () => {
      await openDialog()
      await pick(['a'], [done({ matches: [photoMatch('a')], usesTimeQr: true })], { timeQrCount: 1 })
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(
        '時刻合わせ用の QR コードを読み取りました。QR コードの写真は投稿されません。'
      )
      await click('まとめて確定')
      expect(events()[0]).toMatchObject({ time_qr_used: true })
    })

    it('カメラの日付が大きく違うときは、時計を合わせるように知らせる', async () => {
      await openDialog()
      await pick([], [], { hasLargeClockGap: true })
      expect(errors()).toEqual(['カメラの日付と時刻が大きくずれています。カメラの時計を合わせてください。'])
      expect(fakePlugin.matchPhotos).not.toHaveBeenCalled()
    })

    it('あとから QR だけを足すと、一覧の写真も推定し直し、確認画面に戻す', async () => {
      await openDialog()
      await pick(['a', 'b'], [done({ matches: [photoMatch('a'), photoMatch('b')] })])
      await click('まとめて確定')

      await pick([], [done({ matches: [photoMatch('a', { latitude: 25.05 })], usesTimeQr: true })], { timeQrCount: 1 })

      expect(fakePlugin.matchPhotos).toHaveBeenLastCalledWith({ ids: [], language: 'ja' })
      expect(heading('撮影場所の確認')).toBeInTheDocument()
      expect(reviewCards()).toHaveLength(1)
      await click('まとめて確定')
      expect(listCards()).toHaveLength(2)
      expect(events()).toHaveLength(2)
    })

    it('QR だけを足して、直す写真がなければ、確認画面を出さず、計測もしない', async () => {
      await openDialog()
      await pick([], [done()], { timeQrCount: 1 })
      expect(heading('写真を投稿')).toBeInTheDocument()
      expect(events()).toEqual([])
    })
  })

  describe('カメラの時計の質問（3.3.3）', () => {
    it('カメラ・日付・枚数と、時刻の選択肢を出し、答えると先へ進む', async () => {
      await openDialog()
      const question = clockQuestion(['a', 'b'])
      await pick(['a', 'b'], [{ status: 'question', question }, done({ matches: [photoMatch('a'), photoMatch('b')] })])

      expect(heading('カメラの時計の確認')).toBeInTheDocument()
      expect(screen.getByText('撮影したとき、このカメラの時計はどの時刻に合わせていましたか？')).toBeInTheDocument()
      expect(screen.getByText('SONY ILCE-7M4')).toBeInTheDocument()
      expect(screen.getByText('12月29日に撮影した写真（2枚）')).toBeInTheDocument()
      expect(button(/日本時間（UTC\+9）/)).toHaveTextContent('位置の記録と合う写真: 2枚')

      await click(/台湾時間（UTC\+8）/)

      expect(fakePlugin.answerClockQuestion).toHaveBeenCalledExactlyOnceWith({
        questionId: 'q1', optionId: 'tw', language: 'ja',
      })
      expect(heading('撮影場所の確認')).toBeInTheDocument()
      await click('まとめて確定')
      expect(events()[0]).toMatchObject({ matched_count: 2, question_shown: true })
    })

    it('夏時間と冬時間が並ぶときは、どちらかも出す。地域が分からなければ時差だけにする', async () => {
      await openDialog()
      const question = clockQuestion(['a'], {
        options: [
          { id: '1', offsetMinutes: 120, placeName: 'フランス時間', season: 'summer', photoCount: 1, isSelected: false },
          { id: '2', offsetMinutes: 60, placeName: 'フランス時間', season: 'winter', photoCount: 1, isSelected: false },
          { id: '3', offsetMinutes: 345, photoCount: 0, isSelected: false },
        ],
      })
      await pick(['a'], [{ status: 'question', question }])
      expect(button(/フランス時間（夏時間・UTC\+2）/)).toBeInTheDocument()
      expect(button(/フランス時間（冬時間・UTC\+1）/)).toBeInTheDocument()
      expect(button(/^UTC\+5:45/)).toBeInTheDocument()
    })

    it.each(['分からない', 'Close'])('「%s」で答えずに閉じると、その写真を外して知らせる', async (name) => {
      await openDialog()
      await pick(['a'], [{ status: 'question', question: clockQuestion(['a']) }, done({ unmatchedIds: ['a'] })])

      await click(name)

      expect(fakePlugin.answerClockQuestion).toHaveBeenCalledExactlyOnceWith({ questionId: 'q1', language: 'ja' })
      expect(errors()).toEqual(['カメラの時計がどの時刻か分からない写真1枚を外しました。'])
      expect(heading('写真を投稿')).toBeInTheDocument()
      expect(removedIds()).toEqual(['a'])
    })
  })

  describe('撮影場所の確認（3.6）', () => {
    const openReview = async () => {
      await openDialog()
      await pick(['h1', 'h2', 'm', 'l'], [done({
        matches: [
          photoMatch('h1'), photoMatch('h2'), photoMatch('m', { confidence: 'medium' }), photoMatch('l', { confidence: 'low' }),
        ],
      })])
    }
    const needsCheck = () => screen.getByRole('region', { name: /^要確認/ })
    const estimated = () => screen.getByRole('region', { name: /^推定済み/ })

    it('要確認と推定済みに分け、写真ごとに地図を出す', async () => {
      await openReview()
      expect(heading('要確認（2枚）')).toBeInTheDocument()
      expect(heading('推定済み（2枚）')).toBeInTheDocument()
      const maps = await within(estimated()).findAllByRole('img', { name: '推定した撮影場所の地図' })
      expect(maps).toHaveLength(2)
      expect(mapRequests()[0][0]).toContain('(121.5654,25.033)')
    })

    it('推定した場所が入った URL を、端末のキャッシュに残さない', async () => {
      await openReview()
      const maps = await within(estimated()).findAllByRole('img', { name: '推定した撮影場所の地図' })
      expect(maps[0]).toHaveAttribute('src', 'blob:map')
      expect(mapRequests()).toHaveLength(4)
      mapRequests().forEach(([, options]) => expect(options).toMatchObject({ cache: 'no-store' }))
    })

    it('地図の画像を取れなくても、確認を続けられる', async () => {
      vi.mocked(fetch).mockImplementation(async (url) =>
        String(url).includes('mapbox.com') ? Promise.reject(new Error('offline')) : new Response('photo'))
      await openReview()
      await click('まとめて確定')
      expect(heading('要確認（2枚）')).toBeInTheDocument()
    })

    it('「まとめて確定」は推定済みだけを確定し、要確認は1枚ずつ確定する', async () => {
      await openReview()
      await click('まとめて確定')
      expect(screen.queryByRole('region', { name: /^推定済み/ })).not.toBeInTheDocument()
      expect(button('まとめて確定')).toBeDisabled()
      expect(events()).toEqual([])

      await userEvent.click(within(needsCheck()).getAllByRole('button', { name: '確定' })[0])
      expect(heading('要確認（1枚）')).toBeInTheDocument()
      await click('確定')

      expect(heading('写真を投稿')).toBeInTheDocument()
      expect(listCards()).toHaveLength(4)
      expect(events()).toEqual([{
        matched_count: 4, high_count: 2, medium_count: 1, low_count: 1, unmatched_count: 0,
        time_qr_used: false, question_shown: false, clock_reselected: false,
      }])
    })

    it('「直す」で開いた地図で、場所を動かせる', async () => {
      await openReview()
      await userEvent.click(within(estimated()).getAllByRole('button', { name: '直す' })[0])
      reviewCards().forEach((card) => expect(card).not.toBeVisible())
      await click('この場所にする')
      // 動かした写真の地図だけを取り直す（一覧の表示とスクロールの位置は、そのまま残す）
      expect(mapRequests()).toHaveLength(5)
      expect(mapRequests()[4][0]).toContain('(121.5654,25.034)')
    })

    it('1km を超えて動かした写真は、確定できない', async () => {
      selectedPosition = { lat: 25.05, lng: 121.5654 }
      await openReview()
      await userEvent.click(within(needsCheck()).getAllByRole('button', { name: '直す' })[0])
      await click('この場所にする')
      expect(within(needsCheck()).getByText('撮影場所は、推定した位置から1km以内で指定してください')).toBeInTheDocument()
      expect(within(needsCheck()).getAllByRole('button', { name: '確定' })[0]).toBeDisabled()

      await userEvent.click(within(estimated()).getAllByRole('button', { name: '直す' })[0])
      await click('この場所にする')
      await click('まとめて確定')
      expect(heading('推定済み（1枚）')).toBeInTheDocument()
    })

    it('場所が違いすぎて直せない写真は、外せる', async () => {
      await openReview()
      await userEvent.click(within(needsCheck()).getAllByRole('button', { name: 'この写真を外す' })[0])
      expect(heading('要確認（1枚）')).toBeInTheDocument()
      expect(removedIds()).toEqual(['m'])
    })

    it.each(['閉じる', 'Close'])('確定していない写真があるときに「%s」を押すと、確かめてから外す', async (name) => {
      await openReview()
      await click('まとめて確定')

      await click(name)
      const confirm = screen.getByRole('alertdialog', { name: '確定していない写真2枚を外しますか？' })
      await userEvent.click(within(confirm).getByRole('button', { name: 'キャンセル' }))
      expect(heading('撮影場所の確認')).toBeInTheDocument()

      await click(name)
      await click('外す')
      expect(heading('写真を投稿')).toBeInTheDocument()
      expect(listCards()).toHaveLength(2)
      expect(removedIds()).toEqual(['m', 'l'])
      expect(events()).toHaveLength(1)
    })

    it('照合の画面での操作は、エラーの記録に残らない印を付ける', async () => {
      await openDialog()
      expect(screen.getByRole('dialog')).not.toHaveAttribute('data-recording')
      await pick(['a'], [{ status: 'question', question: clockQuestion(['a']) }, done({ matches: [photoMatch('a')] })])
      expect(screen.getByRole('dialog')).toHaveAttribute('data-recording')
      await click(/日本時間/)
      expect(screen.getByRole('dialog')).toHaveAttribute('data-recording')
    })
  })

  describe('カメラの時計の選び直し（3.3.3）', () => {
    const choice = (overrides = {}) => clockQuestion(['a', 'b'], {
      id: 'c1',
      options: [
        { id: 'jp', offsetMinutes: 540, placeName: '日本時間', photoCount: 1, isSelected: true },
        { id: 'tw', offsetMinutes: 480, placeName: '台湾時間', photoCount: 2, isSelected: false },
      ],
      ...overrides,
    })

    it('選び直せるものがなければ、ボタンを出さない', async () => {
      await openDialog()
      await pick(['a'], [done({ matches: [photoMatch('a')] })])
      expect(screen.queryByRole('button', { name: 'カメラの時計を選び直す' })).not.toBeInTheDocument()
    })

    it('選び直すと、前に外れた写真も含めて推定し直す', async () => {
      await openDialog()
      await pick(['a', 'b'], [
        done({ matches: [photoMatch('a')], unmatchedIds: ['b'], clockChoices: [choice()] }),
        done({ matches: [photoMatch('a', { confidence: 'medium' }), photoMatch('b')] }),
      ])
      expect(reviewCards()).toHaveLength(1)

      await click('カメラの時計を選び直す')
      expect(screen.getByText('SONY ILCE-7M4')).toBeInTheDocument()
      expect(button(/日本時間/)).toHaveAttribute('aria-pressed', 'true')
      await click(/台湾時間/)

      expect(fakePlugin.reselectClock).toHaveBeenCalledExactlyOnceWith({ choiceId: 'c1', optionId: 'tw', language: 'ja' })
      expect(heading('要確認（1枚）')).toBeInTheDocument()
      expect(heading('推定済み（1枚）')).toBeInTheDocument()
      expect(removedIds()).toEqual([])
      await click('まとめて確定')
      await click('確定')
      expect(events()[0]).toMatchObject({ matched_count: 2, unmatched_count: 0, clock_reselected: true })
    })

    it('選び直しても推定できない写真は、もう一度知らせない', async () => {
      await openDialog()
      await pick(['a', 'b'], [
        done({ matches: [photoMatch('a')], unmatchedIds: ['b'], clockChoices: [choice()] }),
        done({ matches: [photoMatch('a')], unmatchedIds: ['b'] }),
      ])
      await click('カメラの時計を選び直す')
      await click(/台湾時間/)
      expect(heading('撮影場所の確認')).toBeInTheDocument()
      expect(errors()).toHaveLength(1)
    })

    it('同じ時刻を選んだときと、「閉じる」を押したときは、そのまま確認画面に戻る', async () => {
      await openDialog()
      await pick(['a', 'b'], [done({ matches: [photoMatch('a'), photoMatch('b')], clockChoices: [choice()] })])
      for (const name of [/日本時間/, '閉じる']) {
        await click('カメラの時計を選び直す')
        await click(name)
        expect(heading('撮影場所の確認')).toBeInTheDocument()
      }
      expect(fakePlugin.reselectClock).not.toHaveBeenCalled()
    })

    it('選び直しに失敗しても、確認中の写真は残す', async () => {
      await openDialog()
      await pick(['a', 'b'], [done({ matches: [photoMatch('a'), photoMatch('b')], clockChoices: [choice()] })])
      await click('カメラの時計を選び直す')
      await click(/台湾時間/)
      expect(errors()).toEqual(['撮影場所を推定できませんでした。時間をおいて、もう一度お試しください。'])
      expect(reviewCards()).toHaveLength(2)
    })
  })

  it('画面を閉じたあとに照合が終わっても、何も起きない', async () => {
    let finish!: (step: MatchStep) => void
    fakePlugin.matchPhotos.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const { unmount } = await openDialog()
    setPicked(['a'])
    await click('写真を選択')
    await waitFor(() => expect(fakePlugin.matchPhotos).toHaveBeenCalled())
    unmount()
    await act(async () => finish(done({ unmatchedIds: ['a'] })))
    expect(errors()).toEqual([])
    expect(events()).toEqual([])
  })
})
