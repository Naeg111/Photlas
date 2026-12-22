import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import i18n from '../i18n'
import {
  MODERATION_STATUS_PENDING_REVIEW as PENDING,
  MODERATION_STATUS_PUBLISHED as PUBLISHED,
  MODERATION_STATUS_QUARANTINED as QUARANTINED,
  MODERATION_STATUS_REMOVED as REMOVED,
} from '../utils/codeConstants'
import { fetchPhotoStatuses } from '../utils/photoPostingApi'
import { useModerationNotice } from './useModerationNotice'

/** Spec#162 3.7: 投稿後の審査の状態の確認とお知らせ */

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock('../utils/photoPostingApi', () => ({ fetchPhotoStatuses: vi.fn() }))

const INTERVAL_MS = 2000
const onPublished = vi.fn()
/** サーバーでの審査の状態（写真の ID ごと） */
let statuses: Map<number, number>

const requestedIds = () => vi.mocked(fetchPhotoStatuses).mock.calls.map(([ids]) => ids)
const notices = () =>
  [toast.success, toast.info, toast.error].flatMap((show) => vi.mocked(show).mock.calls.map(([message]) => message))

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

function start(...photoIds: number[]) {
  const view = renderHook(() => useModerationNotice({ onPublished }))
  act(() => view.result.current.startCheck(photoIds))
  return view
}

describe('useModerationNotice', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    statuses = new Map()
    vi.mocked(fetchPhotoStatuses).mockImplementation(async (ids) =>
      ids.flatMap((photoId) => {
        const moderationStatus = statuses.get(photoId)
        return moderationStatus === undefined ? [] : [{ photoId, moderationStatus }]
      })
    )
  })

  afterEach(() => vi.useRealTimers())

  it('2秒ごとに確かめ、審査中の写真がなくなったらやめて、お知らせを1つだけ出す', async () => {
    statuses = new Map([[1, PUBLISHED], [2, PENDING]])
    start(1, 2)
    expect(fetchPhotoStatuses).not.toHaveBeenCalled()
    await advance(INTERVAL_MS)
    expect(requestedIds()).toEqual([[1, 2]])
    expect(notices()).toEqual([])

    statuses.set(2, PUBLISHED)
    await advance(INTERVAL_MS)
    expect(notices()).toEqual(['2枚が公開されました'])
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(onPublished).toHaveBeenCalledTimes(1)

    await advance(INTERVAL_MS * 5)
    expect(fetchPhotoStatuses).toHaveBeenCalledTimes(2)
    expect(notices()).toHaveLength(1)
  })

  it('最大15回で確かめるのをやめ、残りを審査中と知らせる。公開された写真がなければ、地図は更新しない', async () => {
    statuses = new Map([[1, PENDING]])
    start(1)
    await advance(INTERVAL_MS * 20)
    expect(fetchPhotoStatuses).toHaveBeenCalledTimes(15)
    expect(toast.info).toHaveBeenCalledWith('1枚は審査中です。審査が終わると公開されます', expect.anything())
    expect(onPublished).not.toHaveBeenCalled()
  })

  describe('お知らせの文と印', () => {
    const PUBLISHED_TEXT = '1枚が公開されました'
    const PENDING_TEXT = '1枚は審査中です。審査が終わると公開されます'
    const QUARANTINED_TEXT =
      '1枚はコンテンツポリシーに違反している可能性があるため、非公開になりました'

    it.each([
      ['全部公開', [PUBLISHED], 'success', PUBLISHED_TEXT],
      ['審査中がある', [PUBLISHED, PENDING], 'info', `${PUBLISHED_TEXT}\n${PENDING_TEXT}`],
      ['非公開がある', [PUBLISHED, PENDING, QUARANTINED], 'error', `${PUBLISHED_TEXT}\n${PENDING_TEXT}\n${QUARANTINED_TEXT}`],
    ] as const)('%s: 0枚の行は出さず、いちばん重い結果の印にする', async (_label, results, kind, text) => {
      statuses = new Map(results.map((status, index) => [index + 1, status]))
      start(...statuses.keys())
      await advance(INTERVAL_MS * 15)
      expect(toast[kind]).toHaveBeenCalledWith(text, { style: { whiteSpace: 'pre-line' } })
      expect(notices()).toHaveLength(1)
    })

    it('本人が削除した写真は数えない。全部削除されていたら、お知らせを出さない', async () => {
      statuses = new Map([[1, PUBLISHED], [2, REMOVED]])
      start(1, 2)
      await advance(INTERVAL_MS)
      expect(notices()).toEqual([PUBLISHED_TEXT])

      vi.mocked(toast.success).mockClear()
      statuses = new Map([[3, REMOVED]])
      start(3)
      await advance(INTERVAL_MS * 15)
      expect(notices()).toEqual([])
    })

    it('確かめているあいだに言語を切り替えたら、切り替え後の言語で出す', async () => {
      statuses = new Map([[1, PUBLISHED]])
      start(1)
      await act(() => i18n.changeLanguage('en'))
      try {
        await advance(INTERVAL_MS)
        expect(notices()).toEqual(['1 photo has been published'])
      } finally {
        await act(() => i18n.changeLanguage('ja'))
      }
    })
  })

  describe('確かめられなかったとき', () => {
    it('失敗した回は飛ばして、確かめ続ける', async () => {
      statuses = new Map([[1, PUBLISHED]])
      vi.mocked(fetchPhotoStatuses).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      start(1)
      await advance(INTERVAL_MS)
      expect(notices()).toEqual([])
      await advance(INTERVAL_MS)
      expect(notices()).toEqual(['1枚が公開されました'])
    })

    it('最後まで確かめられなかった写真は、審査中として数える', async () => {
      statuses = new Map([[1, PUBLISHED]])
      start(1, 2)
      await advance(INTERVAL_MS * 15)
      expect(notices()).toEqual(['1枚が公開されました\n1枚は審査中です。審査が終わると公開されます'])
    })
  })

  it('20枚を超えるときは、20個ずつに分けて呼ぶ', async () => {
    const ids = Array.from({ length: 23 }, (_, index) => index + 1)
    statuses = new Map(ids.map((id) => [id, PUBLISHED]))
    start(...ids)
    await advance(INTERVAL_MS)
    expect(requestedIds()).toEqual([ids.slice(0, 20), ids.slice(20)])
    expect(notices()).toEqual(['23枚が公開されました'])
  })

  it('確かめ終わる前に次の投稿を送り終えたら、前の写真も含めて最初から確かめ直す', async () => {
    statuses = new Map([[1, PENDING], [2, PUBLISHED]])
    const { result } = start(1)
    await advance(INTERVAL_MS * 14)
    act(() => result.current.startCheck([2]))
    await advance(INTERVAL_MS * 14)
    expect(notices()).toEqual([])
    expect(requestedIds()[14]).toEqual([1, 2])

    statuses.set(1, PUBLISHED)
    await advance(INTERVAL_MS)
    expect(notices()).toEqual(['2枚が公開されました'])
  })

  it('同じ写真をもう一度渡されても、二重に数えない（送り直しのたびに、前の写真も渡される）', async () => {
    statuses = new Map([[1, PUBLISHED], [2, PUBLISHED]])
    const { result } = start(1)
    act(() => result.current.startCheck([1, 2]))
    await advance(INTERVAL_MS)
    expect(requestedIds()).toEqual([[1, 2]])
    expect(notices()).toEqual(['2枚が公開されました'])
  })

  it.each([
    ['止めたら', (view: ReturnType<typeof start>) => act(() => view.result.current.stopCheck())],
    ['画面が消えたら', (view: ReturnType<typeof start>) => view.unmount()],
  ])('%s、確かめるのをやめて、お知らせを出さない', async (_label, stop) => {
    statuses = new Map([[1, PENDING]])
    const view = start(1)
    await advance(INTERVAL_MS)
    stop(view)
    await advance(INTERVAL_MS * 20)
    expect(fetchPhotoStatuses).toHaveBeenCalledTimes(1)
    expect(notices()).toEqual([])
  })
})
