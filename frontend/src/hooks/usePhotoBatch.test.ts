import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { analyzedPhoto, apiError, filledDraft, postQuota, readyDraft } from '../test/photoBatch'
import { analyzeDraft, EmptyAnalysisError } from '../utils/analyzeDraft'
import type { PhotoDraft } from '../utils/photoDraft'
import { fetchPostQuota } from '../utils/photoPostingApi'
import { sendPhoto } from '../utils/photoSender'
import { readPhotoFiles, type RejectedPhotoFile } from '../utils/readPhotoFiles'
import { usePhotoBatch } from './usePhotoBatch'

/**
 * Spec#162: 選択 → 解析 → 確認 → 送信の流れ（期待値は spec の 3.1・3.3・3.5〜3.7・3.10・3.12・3.14・3.16 から）
 */

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock('../utils/readPhotoFiles', () => ({ readPhotoFiles: vi.fn() }))
vi.mock('../utils/analyzeDraft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/analyzeDraft')>()),
  analyzeDraft: vi.fn(),
}))
vi.mock('../utils/photoSender', () => ({ sendPhoto: vi.fn() }))
vi.mock('../utils/photoPostingApi', () => ({ fetchPostQuota: vi.fn() }))

const gtag = vi.fn()
const callbacks = { onFinished: vi.fn(), onUnauthorized: vi.fn(), onPhotosPosted: vi.fn() }

const errors = () => vi.mocked(toast.error).mock.calls.map(([message]) => message)
const events = (name: string) => gtag.mock.calls.filter(([, event]) => event === name).map(([, , params]) => params)

/** 外から終わらせられる通信を作る */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function openScreen() {
  const view = renderHook(() => usePhotoBatch({ allTags: [], ...callbacks }))
  await waitFor(() => expect(view.result.current.isQuotaLoading).toBe(false))
  return view
}

/** 写真を選んだ状態の画面を作る */
async function openWith(...drafts: PhotoDraft[]) {
  const view = await openScreen()
  vi.mocked(readPhotoFiles).mockResolvedValue({ drafts, rejected: [], isOverLimit: false })
  await act(() => view.result.current.selectFiles([new File(['x'], 'x.jpg')]))
  return view
}

type View = Awaited<ReturnType<typeof openScreen>>
const statuses = ({ result }: View) => result.current.drafts.map((draft) => [draft.id, draft.status])
const post = ({ result }: View) => act(() => result.current.post())
const submit = ({ result }: View) => act(() => result.current.submit())

describe('usePhotoBatch (Spec#162)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('gtag', gtag)
    vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL: vi.fn() }))
    vi.mocked(fetchPostQuota).mockResolvedValue(postQuota())
    vi.mocked(analyzeDraft).mockResolvedValue(analyzedPhoto())
    let photoId = 100
    vi.mocked(sendPhoto).mockImplementation(async () => {
      photoId += 1
      return { photoId, hasIgnoredEdits: false }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('画面を開いたときの残り枚数（3.10）', () => {
    it('投稿・解析・アップロード URL の残りの、いちばん小さい値を「あと○枚」にする', async () => {
      vi.mocked(fetchPostQuota).mockResolvedValue(
        postQuota({ postsRemaining: 63, analyzesRemaining: 40, uploadUrlsRemaining: 12 })
      )
      const { result } = await openScreen()
      expect(result.current.remaining).toBe(12)
      expect(result.current.canSelect).toBe(true)
    })

    it('0なら写真を選べず、上限と待ち時間を知らせる', async () => {
      vi.mocked(fetchPostQuota).mockResolvedValue(postQuota({ postsRemaining: 0, retryAfterSeconds: 3 * 3600 + 61 }))
      const { result } = await openScreen()
      expect(result.current.canSelect).toBe(false)
      expect(errors()).toEqual([
        '24時間で投稿できるのは100枚までです。あと3時間2分で、また投稿できるようになります。',
      ])
    })

    it('取れなかったときも、写真を選べる（「あと○枚」は出さない）', async () => {
      vi.mocked(fetchPostQuota).mockRejectedValue(new TypeError('Failed to fetch'))
      const { result } = await openScreen()
      expect(result.current.remaining).toBeNull()
      expect(result.current.canSelect).toBe(true)
      expect(errors()).toEqual([])
    })

    it('停止中（403）なら、停止中の状態になる', async () => {
      vi.mocked(fetchPostQuota).mockRejectedValue(apiError(403, 'ACCOUNT_SUSPENDED'))
      const { result } = await openScreen()
      expect(result.current.phase).toBe('suspended')
      expect(result.current.canSelect).toBe(false)
      expect(errors()).toEqual([])
    })

    it('ログインが切れていたら（401）、ログイン画面へ戻す', async () => {
      vi.mocked(fetchPostQuota).mockRejectedValue(apiError(401))
      await openScreen()
      expect(callbacks.onUnauthorized).toHaveBeenCalledWith({ hasPosted: false })
    })
  })

  describe('写真の選択（3.1）', () => {
    it('撮影日時の古い順に並べ、あとから追加したときも並べ直す', async () => {
      const at = (id: string, takenAt: string) => readyDraft(id, {}, { takenAt })
      const view = await openWith(at('c', '2025-03-01T00:00:00'), at('a', '2025-01-01T00:00:00'))
      vi.mocked(readPhotoFiles).mockResolvedValue({
        drafts: [at('b', '2025-02-01T00:00:00')],
        rejected: [],
        isOverLimit: false,
      })
      await act(() => view.result.current.selectFiles([new File(['x'], 'x.jpg')]))
      expect(view.result.current.drafts.map((draft) => draft.id)).toEqual(['a', 'b', 'c'])
    })

    it('1回20枚まで。すでに選んだ分を引いた枚数までしか追加しない', async () => {
      const view = await openWith(readyDraft('a'), readyDraft('b'))
      vi.mocked(readPhotoFiles).mockResolvedValue({ drafts: [], rejected: [], isOverLimit: true })
      await act(() => view.result.current.selectFiles([new File(['x'], 'x.jpg')]))
      expect(vi.mocked(readPhotoFiles).mock.calls.at(-1)?.[2]).toBe(18)
      expect(errors()).toEqual(['一度に投稿できるのは20枚までです'])
      expect(view.result.current.drafts).toHaveLength(2)
    })

    it('残りの枚数が20枚より少なければ、残りの枚数までしか追加しない', async () => {
      vi.mocked(fetchPostQuota).mockResolvedValue(postQuota({ postsRemaining: 5 }))
      const view = await openWith(readyDraft('a'))
      vi.mocked(readPhotoFiles).mockResolvedValue({ drafts: [], rejected: [], isOverLimit: true })
      await act(() => view.result.current.selectFiles([new File(['x'], 'x.jpg')]))
      expect(vi.mocked(readPhotoFiles).mock.calls.at(-1)?.[2]).toBe(4)
      expect(errors()).toEqual(['あと投稿できるのは5枚です'])
    })

    it('外した写真を理由ごとに1回だけ知らせ、撮影日時と読み取りの理由だけを計測する', async () => {
      const file = new File(['x'], 'x.jpg', { type: 'image/jpeg' })
      const reasons: RejectedPhotoFile['reason'][] = [
        'no_taken_at', 'no_taken_at', 'invalid_taken_at', 'broken_file',
        'duplicate', 'file_size', 'file_format', 'read_failed', 'read_failed',
      ]
      const view = await openScreen()
      vi.mocked(readPhotoFiles).mockResolvedValue({
        drafts: [],
        rejected: reasons.map((reason) => ({ file, reason })),
        isOverLimit: false,
      })
      await act(() => view.result.current.selectFiles([file]))

      expect(errors().sort()).toEqual(
        [
          '撮影日時の情報がない写真2枚を外しました。カメラやスマートフォンで撮影した元の写真を選んでください。',
          '撮影日時が正しくない写真（未来の日時や、1990年より前の日時）1枚を外しました。カメラの日時の設定を確かめてください。',
          '読み取れない写真1枚を外しました。別の写真を選んでください。',
          'すでに選んでいる写真1枚は追加しませんでした。',
          'ファイルサイズは100MB以下にしてください。',
          'JPEG、PNG、HEIC形式のファイルのみ対応しています。',
          '写真の情報を読み取れませんでした。通信状態を確かめ、ページを再読み込みしてから、もう一度お試しください。',
        ].sort()
      )
      expect(events('photo_select_rejected').map(({ reason, photo_count }) => [reason, photo_count])).toEqual([
        ['no_taken_at', 2],
        ['invalid_taken_at', 1],
        ['broken_file', 1],
        ['read_failed', 2],
      ])
    })

    it('読み取っているあいだは投稿も追加もできず、画面を閉じたら結果を捨てる', async () => {
      const reading = deferred<Awaited<ReturnType<typeof readPhotoFiles>>>()
      const view = await openWith(readyDraft('a'))
      vi.mocked(readPhotoFiles).mockReturnValue(reading.promise)
      act(() => void view.result.current.selectFiles([new File(['x'], 'x.jpg')]))
      expect(view.result.current).toMatchObject({ isReading: true, canPost: false, canSelect: false })

      view.unmount()
      reading.resolve({
        drafts: [readyDraft('b')],
        rejected: [{ file: new File(['x'], 'c.jpg'), reason: 'no_taken_at' }],
        isOverLimit: false,
      })
      await reading.promise
      await Promise.resolve()
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:b')
      expect(errors()).toEqual([])
      expect(events('photo_select_rejected')).toEqual([])
    })

    it('写真を選んだだけでは解析しない', async () => {
      await openWith(readyDraft('a'))
      expect(analyzeDraft).not.toHaveBeenCalled()
    })
  })

  describe('「投稿する」を押せる条件（3.2・3.4）', () => {
    it.each([
      ['場所がない', { position: null }],
      ['機材種別がない', { deviceType: null }],
    ])('%s写真が1枚でもあると押せない', async (_label, overrides) => {
      const { result } = await openWith(readyDraft('a'), readyDraft('b', overrides))
      expect(result.current.canPost).toBe(false)
    })

    it('GPS から1km を超えた写真があると押せない', async () => {
      const far = readyDraft('a', { position: { lat: 36, lng: 139 } }, { latitude: 35, longitude: 139 })
      const { result } = await openWith(far)
      expect(result.current.canPost).toBe(false)
    })

    it('カテゴリー・天気・詳細カテゴリーは空でも押せる', async () => {
      const { result } = await openWith(readyDraft('a'))
      expect(result.current.canPost).toBe(true)
    })

    it('写真がなければ押せない', async () => {
      const { result } = await openScreen()
      expect(result.current.canPost).toBe(false)
    })
  })

  describe('解析の前の残り枚数の確認（3.5）', () => {
    it('選んだ枚数より残りが少なければ、解析せずに、減らす枚数を知らせる', async () => {
      const view = await openWith(readyDraft('a'), readyDraft('b'), readyDraft('c'))
      vi.mocked(fetchPostQuota).mockResolvedValue(postQuota({ postsRemaining: 1 }))
      await post(view)
      expect(errors()).toEqual(['あと投稿できるのは1枚です。選択を2枚減らしてください。'])
      expect(analyzeDraft).not.toHaveBeenCalled()
      expect(view.result.current.phase).toBe('input')
    })

    it('残りが0なら、24時間の上限を知らせる', async () => {
      const view = await openWith(readyDraft('a'))
      vi.mocked(fetchPostQuota).mockResolvedValue(postQuota({ postsRemaining: 0, retryAfterSeconds: 1800 }))
      await post(view)
      expect(errors()).toEqual(['24時間で投稿できるのは100枚までです。あと30分で、また投稿できるようになります。'])
      expect(analyzeDraft).not.toHaveBeenCalled()
    })

    it('取れなかったときは、確かめずに解析へ進む', async () => {
      const view = await openWith(readyDraft('a'))
      vi.mocked(fetchPostQuota).mockRejectedValue(new TypeError('Failed to fetch'))
      await post(view)
      expect(view.result.current.phase).toBe('confirm')
    })

    it('停止中（403）なら停止中の状態に、ログイン切れ（401）ならログイン画面にする', async () => {
      const suspended = await openWith(readyDraft('a'))
      vi.mocked(fetchPostQuota).mockRejectedValue(apiError(403, 'ACCOUNT_SUSPENDED'))
      await post(suspended)
      expect(suspended.result.current.phase).toBe('suspended')

      vi.mocked(fetchPostQuota).mockResolvedValue(postQuota())
      const expired = await openWith(readyDraft('a'))
      vi.mocked(fetchPostQuota).mockRejectedValue(apiError(401))
      await post(expired)
      expect(callbacks.onUnauthorized).toHaveBeenCalledWith({ hasPosted: false })
    })
  })

  describe('AI 解析（3.5）', () => {
    it('空の項目がある写真だけを解析し、AI の値で埋めて確認の段階にする', async () => {
      const view = await openWith(readyDraft('a'), filledDraft('b'))
      await post(view)
      expect(vi.mocked(analyzeDraft).mock.calls.map(([draft]) => draft.id)).toEqual(['a'])
      expect(view.result.current.phase).toBe('confirm')
      expect(view.result.current.drafts[0]).toMatchObject({
        category: '夜景',
        weather: 401,
        aiFilled: { category: true, weather: true },
        analyzeToken: 'token',
        status: 'idle',
      })
      expect(sendPhoto).not.toHaveBeenCalled()
      expect(events('ai_prefill_shown')).toEqual([{ categories_count: 1, weather_filled: true }])
    })

    it('解析できた写真ごとに、カテゴリーの決まり方（親カテゴリー・EXIF のルール）を計測する（Spec#132）', async () => {
      vi.mocked(analyzeDraft).mockResolvedValue(
        analyzedPhoto({
          parentFallbacks: [{ childLabel: 'Husky', parentLabel: 'Dog', categoryCode: 207 }],
          exifRulesFired: [{ rule: 'R1', categoryCode: 204, boostValue: 30, createdNewCandidate: true }],
        })
      )
      await post(await openWith(readyDraft('a')))
      expect(events('ai_parent_fallback_used')).toEqual([
        { child_label: 'Husky', parent_label: 'Dog', category_code: 207 },
      ])
      expect(events('ai_exif_rule_fired')).toEqual([
        { rule: 'R1', category_code: 204, boost_value: 30, created_new_candidate: true },
      ])
    })

    it('同時に4枚まで解析し、そのあいだは操作できない', async () => {
      const pending = Array.from({ length: 6 }, () => deferred<ReturnType<typeof analyzedPhoto>>())
      let next = 0
      vi.mocked(analyzeDraft).mockImplementation(() => pending[next++].promise)
      const view = await openWith(...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => readyDraft(id)))

      act(() => void view.result.current.post())
      await waitFor(() => expect(analyzeDraft).toHaveBeenCalledTimes(4))
      expect(statuses(view).map(([, status]) => status)).toEqual([
        'analyzing', 'analyzing', 'analyzing', 'analyzing', 'waiting', 'waiting',
      ])
      expect(view.result.current.isLocked).toBe(true)

      await act(async () => pending.forEach(({ resolve }) => resolve(analyzedPhoto())))
      await waitFor(() => expect(view.result.current.phase).toBe('confirm'))
      expect(view.result.current.isLocked).toBe(false)
    })

    it('すべての項目が入っていれば、確認の段階を出さずにそのまま送る', async () => {
      const view = await openWith(filledDraft('a'))
      await post(view)
      expect(analyzeDraft).not.toHaveBeenCalled()
      expect(statuses(view)).toEqual([['a', 'completed']])
      expect(events('ai_prefill_shown')).toEqual([])
    })

    it.each([
      ['通信の失敗', new TypeError('Failed to fetch')],
      ['Rekognition のエラー（analyzeToken のない応答）', new EmptyAnalysisError()],
    ])('%sなら、AI の値なしで確認の段階に進み、失敗は1回だけ知らせる', async (_label, error) => {
      vi.mocked(analyzeDraft).mockRejectedValue(error)
      const view = await openWith(readyDraft('a'), readyDraft('b'))
      await post(view)
      expect(view.result.current.phase).toBe('confirm')
      expect(view.result.current.canSubmit).toBe(false)
      expect(errors()).toEqual(['自動入力できませんでした。お手数ですがカテゴリー・天候を選択してください。'])
      expect(events('ai_prefill_failed')).toHaveLength(2)
    })

    it('1分あたりの制限（429）なら、残りの解析を止め、必ず確認の段階を出す', async () => {
      vi.mocked(analyzeDraft).mockRejectedValue(apiError(429, 'RATE_LIMIT_EXCEEDED', 20))
      const hasCategory = { category: '夜景' }
      const view = await openWith(...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => readyDraft(id, hasCategory)))
      await post(view)
      expect(analyzeDraft).toHaveBeenCalledTimes(4)
      expect(view.result.current.phase).toBe('confirm')
      expect(errors()).toEqual(['リクエストが多すぎます。20 秒後に再度お試しください。'])
      expect(statuses(view).every(([, status]) => status === 'idle')).toBe(true)
    })

    it('解析の24時間の上限なら、解析できなかった写真は投稿できない。解析できた写真は投稿できる', async () => {
      const [first, ...rest] = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => readyDraft(id))
      vi.mocked(analyzeDraft).mockImplementation(async (draft) => {
        if (draft.id === first.id) return analyzedPhoto()
        throw apiError(429, 'ANALYZE_QUOTA_EXCEEDED', 600)
      })
      const view = await openWith(first, ...rest)
      vi.mocked(fetchPostQuota)
        .mockResolvedValueOnce(postQuota())
        .mockResolvedValue(postQuota({ analyzesRemaining: 0, retryAfterSeconds: 7200 }))
      await post(view)

      expect(view.result.current.drafts.map((draft) => draft.postBlock)).toEqual([
        null, ...rest.map(() => 'analyze_quota'),
      ])
      expect(errors()).toEqual([
        '24時間で投稿できるのは100枚までです。あと2時間0分で、また投稿できるようになります。',
      ])
      expect(view.result.current.canSubmit).toBe(true)

      await submit(view)
      expect(vi.mocked(sendPhoto).mock.calls.map(([draft]) => draft.id)).toEqual(['a'])
    })

    it('停止中（403）なら、残りの解析を止めて停止中の状態にし、トーストは出さない', async () => {
      vi.mocked(analyzeDraft).mockRejectedValue(apiError(403, 'ACCOUNT_SUSPENDED'))
      const view = await openWith(...['a', 'b', 'c', 'd', 'e'].map((id) => readyDraft(id)))
      await post(view)
      expect(analyzeDraft).toHaveBeenCalledTimes(4)
      expect(view.result.current.phase).toBe('suspended')
      expect(errors()).toEqual([])
    })

    it('解析中に画面を閉じたら、通信を止め、残りを解析しない', async () => {
      const pending = deferred<ReturnType<typeof analyzedPhoto>>()
      vi.mocked(analyzeDraft).mockReturnValue(pending.promise)
      const view = await openWith(...['a', 'b', 'c', 'd', 'e'].map((id) => readyDraft(id)))
      act(() => void view.result.current.post())
      await waitFor(() => expect(analyzeDraft).toHaveBeenCalledTimes(4))

      view.unmount()
      expect(vi.mocked(analyzeDraft).mock.calls[0][1].aborted).toBe(true)
      pending.reject(new DOMException('Aborted', 'AbortError'))
      await Promise.resolve()
      expect(analyzeDraft).toHaveBeenCalledTimes(4)
      expect(errors()).toEqual([])
      expect(events('photo_batch_result')).toEqual([])
    })
  })

  describe('確認の段階（3.3）', () => {
    it('カテゴリーが空の写真があると、「この内容で投稿する」を押せない', async () => {
      vi.mocked(analyzeDraft).mockResolvedValue(analyzedPhoto({ categories: [] }))
      const view = await openWith(readyDraft('a'))
      await post(view)
      expect(view.result.current.canSubmit).toBe(false)

      act(() => view.result.current.replaceDraft({ ...view.result.current.drafts[0], category: '動物' }))
      expect(view.result.current.canSubmit).toBe(true)
    })

    it('送れる写真が1枚もなければ、押せない', async () => {
      vi.mocked(analyzeDraft).mockRejectedValue(apiError(429, 'ANALYZE_QUOTA_EXCEEDED', 600))
      const view = await openWith(readyDraft('a'))
      await post(view)
      expect(view.result.current.canSubmit).toBe(false)
    })

    it('写真は追加できない', async () => {
      const view = await openWith(readyDraft('a'))
      await post(view)
      expect(view.result.current.canSelect).toBe(false)
    })

    it('AI の値のまま送れば accepted、直して送れば modified を送る。AI が何も埋めていない写真では送らない', async () => {
      const view = await openWith(readyDraft('a'), readyDraft('b'), filledDraft('c'))
      await post(view)
      act(() => view.result.current.replaceDraft({ ...view.result.current.drafts[1], weather: null }))
      await submit(view)
      expect(events('ai_prefill_accepted')).toHaveLength(1)
      expect(events('ai_prefill_modified')).toEqual([{ modification_type: 'weather', user_diff_flag: false }])
    })
  })

  describe('送信（3.6）', () => {
    it('一覧の順に、同時に2枚まで送る', async () => {
      const pending = [deferred<never>(), deferred<never>(), deferred<never>()] as unknown as ReturnType<
        typeof deferred<{ photoId: number; hasIgnoredEdits: boolean }>
      >[]
      let next = 0
      vi.mocked(sendPhoto).mockImplementation(() => pending[next++].promise)
      const view = await openWith(filledDraft('a'), filledDraft('b'), filledDraft('c'))
      act(() => void view.result.current.post())

      await waitFor(() => expect(sendPhoto).toHaveBeenCalledTimes(2))
      expect(statuses(view)).toEqual([['a', 'sending'], ['b', 'sending'], ['c', 'waiting']])
      expect(view.result.current.phase).toBe('sending')
      expect(view.result.current.isLocked).toBe(true)

      await act(async () => pending[0].resolve({ photoId: 1, hasIgnoredEdits: false }))
      expect(statuses(view)).toEqual([['a', 'completed'], ['b', 'sending'], ['c', 'sending']])

      await act(async () => {
        pending[1].resolve({ photoId: 2, hasIgnoredEdits: false })
        pending[2].resolve({ photoId: 3, hasIgnoredEdits: false })
      })
      expect(view.result.current.phase).toBe('finished')
    })

    it('すべて完了したら、1.5秒見せてから閉じ、投稿できた写真の審査を確かめ始める', async () => {
      const view = await openWith(filledDraft('a'), filledDraft('b'))
      vi.useFakeTimers()
      await post(view)
      expect(callbacks.onPhotosPosted).toHaveBeenCalledTimes(1)
      expect(callbacks.onPhotosPosted).toHaveBeenCalledWith([101, 102])

      act(() => vi.advanceTimersByTime(1499))
      expect(callbacks.onFinished).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(1))
      expect(callbacks.onFinished).toHaveBeenCalledTimes(1)
    })

    it('失敗した写真が残ったら閉じず、理由を1回だけ知らせ、その写真だけ送り直せる', async () => {
      vi.mocked(sendPhoto)
        .mockResolvedValueOnce({ photoId: 1, hasIgnoredEdits: false })
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(apiError(500))
      const view = await openWith(filledDraft('a'), filledDraft('b'), filledDraft('c'))
      await post(view)

      expect(statuses(view)).toEqual([['a', 'completed'], ['b', 'failed'], ['c', 'failed']])
      expect(view.result.current.phase).toBe('leftover')
      expect(view.result.current.canSelect).toBe(false)
      expect(errors()).toEqual(['送信できなかった写真があります。「送り直す」からもう一度お試しください。'])
      expect(callbacks.onPhotosPosted).toHaveBeenLastCalledWith([1])

      vi.mocked(sendPhoto).mockResolvedValueOnce({ photoId: 2, hasIgnoredEdits: false })
      await act(() => view.result.current.resend('b'))
      expect(vi.mocked(sendPhoto).mock.calls.at(-1)?.[0].id).toBe('b')
      expect(view.result.current.phase).toBe('leftover')
      // 送り直すたびに、前に投稿できた写真も含めて確かめ直す
      expect(callbacks.onPhotosPosted).toHaveBeenLastCalledWith([1, 2])

      vi.mocked(sendPhoto).mockResolvedValueOnce({ photoId: 3, hasIgnoredEdits: false })
      await act(() => view.result.current.resend('c'))
      expect(view.result.current.phase).toBe('finished')
    })

    it('送り直しには、前に済んだ段階の記録を渡す', async () => {
      const progress = { objectKey: 'uploads/1/a.jpg' } as never
      vi.mocked(sendPhoto).mockImplementationOnce(async (_draft, options) => {
        options.onProgress(progress)
        throw apiError(500)
      })
      const view = await openWith(filledDraft('a'))
      await post(view)
      expect(vi.mocked(sendPhoto).mock.calls[0][1].progress).toBeNull()

      await act(() => view.result.current.resend('a'))
      expect(vi.mocked(sendPhoto).mock.calls[1][1].progress).toBe(progress)
    })

    it('24時間の上限で断られたら、残りを送らずに「失敗」にし、呼び直した残り枚数 API の待ち時間で知らせる', async () => {
      vi.mocked(sendPhoto).mockRejectedValue(apiError(429, 'POST_QUOTA_EXCEEDED', 60))
      const view = await openWith(...['a', 'b', 'c', 'd'].map((id) => filledDraft(id)))
      vi.mocked(fetchPostQuota)
        .mockResolvedValueOnce(postQuota())
        .mockResolvedValue(postQuota({ postLimit: 50, postsRemaining: 0, retryAfterSeconds: 3600 }))
      await post(view)

      expect(sendPhoto).toHaveBeenCalledTimes(2)
      expect(statuses(view).map(([, status]) => status)).toEqual(['failed', 'failed', 'failed', 'failed'])
      expect(errors()).toEqual([
        '24時間で投稿できるのは50枚までです。あと1時間0分で、また投稿できるようになります。',
      ])
    })

    it.each([
      ['呼び直しにも失敗したら', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['呼び直すあいだに枠が空いていたら', () => Promise.resolve(postQuota({ postsRemaining: 1 }))],
    ])('24時間の上限: %s、断った API の待ち時間と100枚で知らせる', async (_label, refetch) => {
      vi.mocked(sendPhoto).mockRejectedValue(apiError(429, 'UPLOAD_URL_QUOTA_EXCEEDED', 600))
      const view = await openWith(filledDraft('a'))
      vi.mocked(fetchPostQuota).mockResolvedValueOnce(postQuota()).mockImplementation(refetch)
      await post(view)
      expect(errors()).toEqual([
        '24時間で投稿できるのは100枚までです。あと10分で、また投稿できるようになります。',
      ])
    })

    it('1分あたりの制限で断られたら、残りを送らずに「失敗」にする', async () => {
      vi.mocked(sendPhoto).mockRejectedValue(apiError(429, 'RATE_LIMIT_EXCEEDED', 30))
      const view = await openWith(filledDraft('a'), filledDraft('b'), filledDraft('c'))
      await post(view)
      expect(sendPhoto).toHaveBeenCalledTimes(2)
      expect(statuses(view).map(([, status]) => status)).toEqual(['failed', 'failed', 'failed'])
      expect(errors()).toEqual(['リクエストが多すぎます。30 秒後に再度お試しください。'])
    })

    it('停止中と分かったら、送っている最中の写真を最後まで送ってから停止中の状態にし、投稿できた写真の審査は確かめる', async () => {
      const second = deferred<{ photoId: number; hasIgnoredEdits: boolean }>()
      vi.mocked(sendPhoto)
        .mockRejectedValueOnce(apiError(403, 'ACCOUNT_SUSPENDED'))
        .mockReturnValueOnce(second.promise)
      const view = await openWith(filledDraft('a'), filledDraft('b'), filledDraft('c'))
      act(() => void view.result.current.post())
      await waitFor(() => expect(sendPhoto).toHaveBeenCalledTimes(2))
      expect(view.result.current.phase).toBe('sending')

      await act(async () => second.resolve({ photoId: 2, hasIgnoredEdits: false }))
      expect(view.result.current.phase).toBe('suspended')
      expect(sendPhoto).toHaveBeenCalledTimes(2)
      expect(callbacks.onPhotosPosted).toHaveBeenCalledWith([2])
      expect(errors()).toEqual([])
    })

    it('ログインが切れたら（401）、ほかの送信も止めてログイン画面へ戻し、審査は確かめない', async () => {
      const third = deferred<{ photoId: number; hasIgnoredEdits: boolean }>()
      vi.mocked(sendPhoto)
        .mockResolvedValueOnce({ photoId: 1, hasIgnoredEdits: false })
        .mockRejectedValueOnce(apiError(401))
        .mockReturnValueOnce(third.promise)
      const view = await openWith(filledDraft('a'), filledDraft('b'), filledDraft('c'), filledDraft('d'))
      await act(async () => void view.result.current.post())
      await waitFor(() => expect(callbacks.onUnauthorized).toHaveBeenCalledWith({ hasPosted: true }))

      expect(vi.mocked(sendPhoto).mock.calls[0][1].signal.aborted).toBe(true)
      view.unmount()
      expect(callbacks.onPhotosPosted).not.toHaveBeenCalled()
      expect(vi.mocked(sendPhoto).mock.calls.some(([draft]) => draft.id === 'd')).toBe(false)
    })

    it('先に隔離の結果が届いていた写真は「投稿できない」にし、送り直せない', async () => {
      vi.mocked(sendPhoto)
        .mockRejectedValueOnce(apiError(400, 'UPLOAD_QUARANTINED'))
        .mockResolvedValueOnce({ photoId: 2, hasIgnoredEdits: false })
      const view = await openWith(filledDraft('a'), filledDraft('b'))
      await post(view)
      expect(view.result.current.drafts[0].postBlock).toBe('quarantined')
      expect(errors()).toEqual(['この写真はコンテンツポリシーに違反している可能性があるため、投稿できません。'])

      await act(() => view.result.current.resend('a'))
      expect(sendPhoto).toHaveBeenCalledTimes(2)
    })

    it('すでに投稿されていて、直した内容が反映されていなければ知らせる', async () => {
      vi.mocked(sendPhoto).mockResolvedValue({ photoId: 7, hasIgnoredEdits: true })
      const view = await openWith(filledDraft('a'))
      await post(view)
      expect(statuses(view)).toEqual([['a', 'completed']])
      expect(toast.info).toHaveBeenCalledWith(
        'この写真はすでに投稿されていたため、直した内容は反映されていません。写真の詳細から直してください。'
      )
    })

    it('残った写真を外して、残りがなくなったら、完了を見せてから閉じる', async () => {
      vi.mocked(sendPhoto)
        .mockResolvedValueOnce({ photoId: 1, hasIgnoredEdits: false })
        .mockRejectedValueOnce(apiError(500))
      const view = await openWith(filledDraft('a'), filledDraft('b'))
      await post(view)
      act(() => view.result.current.removePhoto('b'))
      expect(statuses(view)).toEqual([['a', 'completed']])
      expect(view.result.current.phase).toBe('finished')
    })

    it('場所が GPS から遠すぎるなど、送れない写真は送り直さない', async () => {
      vi.mocked(sendPhoto).mockRejectedValue(apiError(500))
      const view = await openWith(filledDraft('a'))
      await post(view)
      act(() => view.result.current.replaceDraft({ ...view.result.current.drafts[0], category: null }))
      await act(() => view.result.current.resend('a'))
      expect(sendPhoto).toHaveBeenCalledTimes(1)
    })
  })

  describe('1枚分の編集（3.2・3.3）', () => {
    it('続けて直しても、前に直した値が消えない', async () => {
      const view = await openWith(readyDraft('a'))
      act(() => {
        view.result.current.editDraft('a', { category: '動物' })
        view.result.current.editDraft('a', { placeName: '上野動物園' })
      })
      expect(view.result.current.drafts[0]).toMatchObject({ category: '動物', placeName: '上野動物園' })
    })

    it('AI が埋めた項目を直すと、その項目の「AI」の印だけが外れる', async () => {
      const view = await openWith(readyDraft('a'))
      await post(view)
      act(() => view.result.current.editDraft('a', { weather: null }))
      expect(view.result.current.drafts[0].aiFilled).toMatchObject({ category: true, weather: false })
    })

    it('投稿済みの写真は直せない', async () => {
      vi.mocked(sendPhoto)
        .mockResolvedValueOnce({ photoId: 1, hasIgnoredEdits: false })
        .mockRejectedValueOnce(apiError(500))
      const view = await openWith(filledDraft('a'), filledDraft('b'))
      await post(view)
      act(() => view.result.current.editDraft('a', { category: '動物' }))
      expect(view.result.current.drafts[0].category).toBe('夜景')
    })
  })

  describe('途中で閉じたとき（3.6・3.7）', () => {
    it('送信中の写真も止め、投稿できた写真の審査は確かめる。メッセージは出さない', async () => {
      const second = deferred<{ photoId: number; hasIgnoredEdits: boolean }>()
      vi.mocked(sendPhoto)
        .mockResolvedValueOnce({ photoId: 1, hasIgnoredEdits: false })
        .mockReturnValue(second.promise)
      const view = await openWith(filledDraft('a'), filledDraft('b'))
      act(() => void view.result.current.post())
      await waitFor(() => expect(statuses(view)[0]).toEqual(['a', 'completed']))

      view.unmount()
      expect(vi.mocked(sendPhoto).mock.calls[1][1].signal.aborted).toBe(true)
      expect(callbacks.onPhotosPosted).toHaveBeenCalledWith([1])
      second.reject(new DOMException('Aborted', 'AbortError'))
      await Promise.resolve()
      expect(errors()).toEqual([])
    })
  })

  describe('計測 photo_batch_result（3.16）', () => {
    it('閉じたときに1回だけ送る。外した写真と失敗した写真は、投稿できなかった枚数に入る', async () => {
      vi.mocked(sendPhoto)
        .mockResolvedValueOnce({ photoId: 1, hasIgnoredEdits: false })
        .mockRejectedValue(apiError(500))
      const view = await openWith(readyDraft('a'), readyDraft('b'), filledDraft('c'))
      await post(view)
      await submit(view)
      act(() => view.result.current.removePhoto('b'))
      expect(events('photo_batch_result')).toEqual([])

      view.unmount()
      expect(events('photo_batch_result')).toEqual([
        { photo_count: 3, success_count: 1, failed_count: 2, analyzed_count: 2, confirm_shown: true },
      ])
    })

    it('送信を始めずに閉じたら送らない', async () => {
      const view = await openWith(readyDraft('a'))
      await post(view)
      view.unmount()
      expect(events('photo_batch_result')).toEqual([])
    })
  })

  describe('ページを離れるときの確認（3.6）', () => {
    const leavePage = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    it('一覧に写真があるあいだだけ、確認を出す', async () => {
      const view = await openScreen()
      expect(leavePage()).toBe(false)

      vi.mocked(readPhotoFiles).mockResolvedValue({ drafts: [filledDraft('a')], rejected: [], isOverLimit: false })
      await act(() => view.result.current.selectFiles([new File(['x'], 'x.jpg')]))
      expect(leavePage()).toBe(true)

      await post(view)
      expect(view.result.current.phase).toBe('finished')
      expect(leavePage()).toBe(false)
    })
  })
})
