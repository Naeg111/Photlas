import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { KeywordTag } from '../components/KeywordSection'
import type { NativePhoto, PickedPhotos } from '../native/photoMatching'
import { isRecordingAvailable, PhotlasRecording } from '../native/photlasRecording'
import { analyzeDraft } from '../utils/analyzeDraft'
import type { ApiError } from '../utils/apiClient'
import { PHOTO_BATCH, UPLOAD_STATUS } from '../utils/constants'
import { trackAiDecisions, trackAiFilledShown, trackAnalyzed, trackAnalyzeFailed } from '../utils/draftAiAnalytics'
import { getRateLimitInlineMessage } from '../utils/notifyIfRateLimited'
import { notifyRejectedPhotos } from '../utils/notifyRejectedPhotos'
import { trackPhotoBatchResult } from '../utils/photoBatchAnalytics'
import {
  applyAiValues,
  applyCommonValues,
  editPhotoDraft,
  hasAiFilledField,
  isLockedDraft,
  isReadyToAnalyze,
  isReadyToSend,
  isSendTarget,
  needsAnalysis,
  sortByTakenAt,
  type CommonValues,
  type PhotoDraft,
  type PhotoDraftEdit,
} from '../utils/photoDraft'
import { getNativePhotoId, type PhotoFile } from '../utils/photoFile'
import type { PostingErrorKind } from '../utils/photoPostingError'
import { sendPhoto, type UploadProgress } from '../utils/photoSender'
import { readPhotoFiles } from '../utils/readPhotoFiles'
import { runPostingBatch, type PostingErrors } from '../utils/runPostingBatch'
import { useLatest } from './useLatest'
import { discardNativePhotos, usePhotoMatching } from './usePhotoMatching'
import { usePageLeaveConfirmation } from './usePageLeaveConfirmation'
import { getRemainingPosts, usePostQuota } from './usePostQuota'
import { useSyncedState } from './useSyncedState'

/**
 * 投稿の段階
 * - input: 入力の段階
 * - analyzing: 「投稿する」を押したあとの、残り枚数の確認と AI 解析
 * - confirm: AI が埋めた値などを確かめる段階
 * - sending: 送信中（送り直しも含む）
 * - leftover: 送信のあとに「失敗」「投稿できない」の写真が残った状態
 * - finished: すべて完了し、自動で閉じるのを待っている
 * - suspended: アカウントが停止中
 */
export type BatchPhase = 'input' | 'analyzing' | 'confirm' | 'sending' | 'leftover' | 'finished' | 'suspended'

/** 写真の操作（編集・外す・当てはめ・送り直し）をできない段階 */
const LOCKED_PHASES: readonly BatchPhase[] = ['analyzing', 'sending', 'finished', 'suspended']
/** 一覧に写真が残っていても、失うものがない段階 */
const LEAVABLE_PHASES: readonly BatchPhase[] = ['finished', 'suspended']

export interface UsePhotoBatchOptions {
  allTags: KeywordTag[]
  /** すべて完了して、画面を閉じるとき */
  onFinished: () => void
  /** ログインが切れたとき。hasPosted は、それまでに投稿できた写真があるか */
  onUnauthorized: (result: { hasPosted: boolean }) => void
  /** 投稿できた写真の審査を確かめ始めるとき。この回に投稿できた写真の ID をすべて渡す */
  onPhotosPosted: (photoIds: number[]) => void
}

/** 1回の投稿の記録（画面の表示には使わない） */
interface BatchRecord {
  /** 送信を始めた時点の枚数。始めていなければ null */
  photoCount: number | null
  analyzedCount: number
  isConfirmShown: boolean
  postedIds: number[]
  /** 審査を確かめるように伝えた枚数 */
  reportedCount: number
  isUnauthorized: boolean
}

const createRecord = (): BatchRecord => ({
  photoCount: null,
  analyzedCount: 0,
  isConfirmShown: false,
  postedIds: [],
  reportedCount: 0,
  isUnauthorized: false,
})

/**
 * Spec#162: 複数枚の投稿の流れ（選択 → 解析 → 確認 → 送信 → 送り直し）。
 *
 * 投稿画面を開いているあいだだけ使う。画面を閉じる（アンマウントする）と、解析と送信を止める。
 */
export function usePhotoBatch({ allTags, onFinished, onUnauthorized, onPhotosPosted }: UsePhotoBatchOptions) {
  const { t } = useTranslation()
  const [phase, phaseRef, updatePhase] = useSyncedState<BatchPhase>('input')
  const [drafts, draftsRef, updateDrafts] = useSyncedState<PhotoDraft[]>([])
  const [isQuotaLoading, setIsQuotaLoading] = useState(true)
  const [isReading, setIsReading] = useState(false)
  const { remaining, loadQuota, notifyDailyLimit, notifyDailyLimitError } = usePostQuota()
  const matching = usePhotoMatching({ draftsRef, updateDrafts })
  // 位置の記録が使えるアプリでは、ネイティブ側で写真を選び、撮影場所を推定する（Spec#165）
  const canPickFromDevice = isRecordingAvailable()

  // 時間のかかる処理の途中で変わっても、今の値を使う
  const latest = useLatest({ t, allTags, onFinished, onUnauthorized, onPhotosPosted })
  const recordRef = useRef(createRecord())
  const progressRef = useRef(new Map<string, UploadProgress | null>())
  const controllerRef = useRef(new AbortController())
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const setPhase = (next: BatchPhase) => updatePhase(() => next)
  const isLocked = LOCKED_PHASES.includes(phase)
  const canSelect = phase === 'input' && !isQuotaLoading && !isReading && remaining !== 0
  const maxPhotos = Math.min(PHOTO_BATCH.MAX_PHOTOS, remaining ?? PHOTO_BATCH.MAX_PHOTOS)
  const canPost = phase === 'input' && !isReading && drafts.length > 0 && drafts.every(isReadyToAnalyze)
  const sendTargets = drafts.filter(isSendTarget)
  const canSubmit = phase === 'confirm' && sendTargets.length > 0 && sendTargets.every(isReadyToSend)

  usePageLeaveConfirmation(drafts.length > 0 && !LEAVABLE_PHASES.includes(phase))

  // ========== 写真の値の変更 ==========

  const changeDraft = (id: string, change: (draft: PhotoDraft) => PhotoDraft) =>
    updateDrafts((current) => current.map((draft) => (draft.id === id ? change(draft) : draft)))

  const patchDraft = (id: string, patch: Partial<PhotoDraft>) =>
    changeDraft(id, (draft) => ({ ...draft, ...patch }))

  /** 順番待ちの写真（まだ始めていない写真）を、まとめて変える */
  const patchWaitingDrafts = (patch: Partial<PhotoDraft>) =>
    updateDrafts((current) =>
      current.map((draft) => (draft.status === 'waiting' ? { ...draft, ...patch } : draft))
    )

  const markAsWaiting = (targets: readonly PhotoDraft[]) =>
    targets.forEach((target) => patchDraft(target.id, { status: 'waiting' }))

  // ========== 画面を閉じる・止める ==========

  const leaveForLogin = () => {
    if (recordRef.current.isUnauthorized) return
    recordRef.current.isUnauthorized = true
    controllerRef.current.abort()
    latest.current.onUnauthorized({ hasPosted: recordRef.current.postedIds.length > 0 })
  }

  /** ログイン切れ・停止中なら、その扱いをして true を返す */
  const handleAccountError = (kinds: Pick<ReadonlySet<PostingErrorKind>, 'has'>): boolean => {
    if (kinds.has('unauthorized')) {
      leaveForLogin()
      return true
    }
    if (!kinds.has('suspended')) return false
    setPhase('suspended')
    return true
  }

  /** 新しく投稿できた写真があれば、審査を確かめるように伝える */
  const reportPosted = () => {
    const record = recordRef.current
    if (record.isUnauthorized || record.postedIds.length === record.reportedCount) return
    record.reportedCount = record.postedIds.length
    latest.current.onPhotosPosted([...record.postedIds])
  }

  /** 送れていない写真が残っていなければ、「完了」を見せてから閉じる */
  const settle = () => {
    if (draftsRef.current.some((draft) => draft.status !== 'completed')) {
      setPhase('leftover')
      return
    }
    setPhase('finished')
    closeTimerRef.current = setTimeout(() => latest.current.onFinished(), UPLOAD_STATUS.SUCCESS_CLOSE_DELAY)
  }

  const openBatch = async (signal: AbortSignal) => {
    const { quota, errorKind } = await loadQuota(signal)
    if (signal.aborted) return
    setIsQuotaLoading(false)
    if (errorKind) handleAccountError(new Set([errorKind]))
    else if (getRemainingPosts(quota) === 0) notifyDailyLimit(quota.postLimit, quota.retryAfterSeconds ?? 0)
  }

  /** ネイティブ側の、写真の一時ファイルを消す。消せなくても、次にアプリを起動したときに消える */
  const closeNativePhotos = () => {
    if (canPickFromDevice) PhotlasRecording.closePhotos().catch(() => {})
  }

  const closeBatch = () => {
    clearTimeout(closeTimerRef.current)
    draftsRef.current.forEach((draft) => URL.revokeObjectURL(draft.thumbnail.url))
    closeNativePhotos()
    reportPosted()
    const { photoCount, postedIds, analyzedCount, isConfirmShown } = recordRef.current
    if (photoCount === null) return
    trackPhotoBatchResult({ photoCount, successCount: postedIds.length, analyzedCount, isConfirmShown })
  }

  useEffect(() => {
    const controller = new AbortController()
    controllerRef.current = controller
    // 前の投稿の途中で画面が読み込み直されると、写真の一時ファイルが残っていることがある
    closeNativePhotos()
    void openBatch(controller.signal)
    return () => {
      controller.abort()
      closeBatch()
    }
    // 画面を開いたときと閉じたときに1回ずつだけ行う。中で使う値は ref から読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ========== 写真の選択（3.1） ==========

  /** Web: ブラウザで選んだファイルを、一覧に入れる */
  const selectFiles = async (files: readonly File[]) => {
    if (!canSelect || files.length === 0) return
    setIsReading(true)
    const added = await readFiles(files)
    if (!added) return
    setIsReading(false)
    addDrafts(added)
  }

  /** アプリ: OS の写真選択画面で選び、GPS のない写真は撮影場所を推定してから、一覧に入れる（Spec#165） */
  const pickPhotos = async () => {
    if (!canSelect) return
    const limit = maxPhotos - draftsRef.current.length
    if (limit <= 0) {
      notifyOverLimit()
      return
    }
    const { signal } = controllerRef.current
    setIsReading(true)
    const picked = await PhotlasRecording.pickPhotos({ limit }).catch(() => null)
    if (signal.aborted) return
    if (picked) await receivePicked(picked)
    else toast.error(latest.current.t('photoMatch.message.failed'))
    if (!signal.aborted) setIsReading(false)
  }

  const receivePicked = async ({ photos, ...picked }: PickedPhotos) => {
    notifyPicked(picked)
    const added = await readFiles(photos)
    if (!added) return
    discardNativePhotos(findUnused(photos, added))

    addDrafts(added.filter((draft) => draft.position !== null))
    const targets = added.filter((draft) => draft.position === null)
    if (targets.length > 0 || picked.timeQrCount > 0) await matching.match(targets)
  }

  const notifyPicked = ({ unreadableCount, timeQrCount, hasLargeClockGap, isOverLimit }: Omit<PickedPhotos, 'photos'>) => {
    const { t } = latest.current
    if (isOverLimit) notifyOverLimit()
    if (timeQrCount > 0) toast.success(t('photoMatch.message.timeQrRead'))
    if (hasLargeClockGap) toast.error(t('photoMatch.message.largeClockGap'))
    if (unreadableCount > 0) toast.error(t('photoBatch.message.brokenFile', { count: unreadableCount }))
  }

  /** @returns 投稿に使える写真。読み取っている間に画面を閉じたら null */
  const readFiles = async (files: readonly PhotoFile[]): Promise<PhotoDraft[] | null> => {
    const { signal } = controllerRef.current
    const result = await readPhotoFiles(files, draftsRef.current, maxPhotos - draftsRef.current.length)
    if (signal.aborted) {
      result.drafts.forEach((draft) => URL.revokeObjectURL(draft.thumbnail.url))
      return null
    }
    if (result.isOverLimit) notifyOverLimit()
    else notifyRejectedPhotos(result.rejected, latest.current.t)
    return result.drafts
  }

  const addDrafts = (added: PhotoDraft[]) =>
    updateDrafts((current) => sortByTakenAt([...current, ...added]))

  const notifyOverLimit = () => {
    const isDailyLimit = maxPhotos < PHOTO_BATCH.MAX_PHOTOS
    const key = isDailyLimit ? 'photoBatch.message.overRemaining' : 'photoBatch.message.maxPhotos'
    toast.error(latest.current.t(key, { count: maxPhotos }))
  }

  const removePhoto = (id: string) => {
    const target = draftsRef.current.find((draft) => draft.id === id)
    if (!target || target.status === 'completed' || LOCKED_PHASES.includes(phaseRef.current)) return
    URL.revokeObjectURL(target.thumbnail.url)
    discardNativePhotos([getNativePhotoId(target.file)].filter((photoId) => photoId !== null))
    progressRef.current.delete(id)
    updateDrafts((current) => current.filter((draft) => draft.id !== id))

    if (phaseRef.current === 'leftover') settle()
    // 確認の段階で1枚もなくなったら、写真を選ぶところからやり直せるようにする
    if (phaseRef.current === 'confirm' && draftsRef.current.length === 0) {
      recordRef.current = createRecord()
      setPhase('input')
    }
  }

  /** 1枚分の編集画面で直した項目を入れる */
  const editDraft = (id: string, edit: PhotoDraftEdit) => {
    if (isLocked) return
    changeDraft(id, (draft) => (isLockedDraft(draft) ? draft : editPhotoDraft(draft, edit)))
  }

  /** 選択を取り消すときに、写真を前の状態に戻す */
  const replaceDraft = (draft: PhotoDraft) => {
    if (!isLocked) changeDraft(draft.id, () => draft)
  }

  const applyCommon = (values: CommonValues) => {
    if (isLocked) return
    updateDrafts((current) => current.map((draft) => applyCommonValues(draft, values, latest.current.allTags)))
  }

  // ========== 「投稿する」と AI 解析（3.3・3.5） ==========

  const post = async () => {
    if (!canPost) return
    const { signal } = controllerRef.current
    setPhase('analyzing')

    const hasQuota = await confirmQuota(signal)
    if (signal.aborted || !hasQuota) return

    const errors = await analyzeAll(draftsRef.current.filter(needsAnalysis), signal)
    if (signal.aborted || handleAccountError(errors)) return

    if (shouldConfirm(errors)) showConfirmation()
    await Promise.all([
      notifyAnalyzeErrors(errors, signal),
      phaseRef.current === 'confirm' ? undefined : startSending(draftsRef.current, signal),
    ])
  }

  /** 写真を選んだあとに、別のタブなどから投稿して残りが減っていないかを確かめる */
  const confirmQuota = async (signal: AbortSignal): Promise<boolean> => {
    const { quota, errorKind } = await loadQuota(signal)
    if (signal.aborted) return false
    // 通信の失敗などで取れなかったときは、確かめずに進む（上限はサーバーが必ず確かめる）
    if (errorKind) return !handleAccountError(new Set([errorKind]))

    const rest = getRemainingPosts(quota)
    const excess = draftsRef.current.length - rest
    if (excess <= 0) return true

    setPhase('input')
    if (rest === 0) notifyDailyLimit(quota.postLimit, quota.retryAfterSeconds ?? 0)
    else toast.error(latest.current.t('photoBatch.message.shortage', { remaining: rest, count: excess }))
    return false
  }

  const analyzeAll = async (targets: PhotoDraft[], signal: AbortSignal): Promise<PostingErrors> => {
    markAsWaiting(targets)
    const errors = await runPostingBatch({
      items: targets,
      limit: PHOTO_BATCH.ANALYZE_CONCURRENCY,
      signal,
      run: (draft) => analyzeOne(draft, signal),
      onError: (draft, kind, error) => {
        if (kind === 'aborted') return
        trackAnalyzeFailed(error)
        if (kind === 'unauthorized') leaveForLogin()
        patchDraft(draft.id, { status: 'idle', postBlock: kind === 'daily_limit' ? 'analyze_quota' : null })
      },
    })
    // 24時間の上限なら、まだ解析していない写真も投稿できない。1分あたりの制限なら、AI の値なしで進む
    patchWaitingDrafts({ status: 'idle', postBlock: errors.has('daily_limit') ? 'analyze_quota' : null })
    return errors
  }

  const analyzeOne = async (draft: PhotoDraft, signal: AbortSignal) => {
    patchDraft(draft.id, { status: 'analyzing' })
    const response = await analyzeDraft(draft, signal)
    recordRef.current.analyzedCount += 1
    trackAnalyzed(response)
    changeDraft(draft.id, (current) => ({
      ...applyAiValues(current, response, latest.current.allTags),
      status: 'idle',
    }))
  }

  const shouldConfirm = (errors: PostingErrors): boolean =>
    // すぐに送ると、同じ1分のうちにまた断られ、全部失敗しやすい
    errors.has('rate_limit') ||
    draftsRef.current.some(
      (draft) => hasAiFilledField(draft) || draft.category === null || draft.postBlock !== null
    )

  const showConfirmation = () => {
    recordRef.current.isConfirmShown = true
    trackAiFilledShown(draftsRef.current)
    setPhase('confirm')
  }

  const notifyAnalyzeErrors = async (errors: PostingErrors, signal: AbortSignal) => {
    if (errors.has('other')) toast.error(latest.current.t('aiPrefill.error'))
    await notifyLimitErrors(errors, signal)
  }

  const notifyLimitErrors = async (errors: PostingErrors, signal: AbortSignal) => {
    if (errors.has('rate_limit')) {
      toast.error(getRateLimitInlineMessage(errors.get('rate_limit') as ApiError, latest.current.t))
    }
    if (errors.has('daily_limit')) await notifyDailyLimitError(errors.get('daily_limit'), signal)
  }

  // ========== 送信（3.6） ==========

  const submit = async () => {
    if (canSubmit) await startSending(sendTargets, controllerRef.current.signal)
  }

  const startSending = async (targets: PhotoDraft[], signal: AbortSignal) => {
    recordRef.current.photoCount = draftsRef.current.length
    trackAiDecisions(targets)
    await sendAll(targets, signal)
  }

  const resend = async (id: string) => {
    const target = draftsRef.current.find((draft) => draft.id === id)
    if (phaseRef.current !== 'leftover' || !target) return
    if (isSendTarget(target) && isReadyToSend(target)) await sendAll([target], controllerRef.current.signal)
  }

  const sendAll = async (targets: PhotoDraft[], signal: AbortSignal) => {
    setPhase('sending')
    markAsWaiting(targets)
    const errors = await runPostingBatch({
      items: targets,
      limit: PHOTO_BATCH.SEND_CONCURRENCY,
      signal,
      run: (draft) => sendOne(draft, signal),
      onError: (draft, kind) => {
        if (kind === 'unauthorized') leaveForLogin()
        patchDraft(
          draft.id,
          kind === 'quarantined' ? { status: 'idle', postBlock: 'quarantined' } : { status: 'failed' }
        )
      },
    })
    if (signal.aborted) return

    patchWaitingDrafts({ status: 'failed' })
    reportPosted()
    if (handleAccountError(errors)) return
    settle()
    await notifySendErrors(errors, signal)
  }

  const sendOne = async (draft: PhotoDraft, signal: AbortSignal) => {
    patchDraft(draft.id, { status: 'sending' })
    const { photoId, hasIgnoredEdits } = await sendPhoto(draft, {
      progress: progressRef.current.get(draft.id) ?? null,
      onProgress: (progress) => progressRef.current.set(draft.id, progress),
      signal,
    })
    recordRef.current.postedIds.push(photoId)
    patchDraft(draft.id, { status: 'completed' })
    if (hasIgnoredEdits) toast.info(latest.current.t('photoBatch.message.alreadyPosted'))
  }

  const notifySendErrors = async (errors: PostingErrors, signal: AbortSignal) => {
    if (errors.has('other')) toast.error(latest.current.t('photoBatch.message.sendFailed'))
    if (errors.has('quarantined')) toast.error(latest.current.t('photoBatch.message.uploadQuarantined'))
    await notifyLimitErrors(errors, signal)
  }

  return {
    phase,
    drafts,
    /** 「あと○枚投稿できます」の枚数。取れなかったときは null */
    remaining,
    isQuotaLoading,
    isReading,
    isLocked,
    canSelect,
    canPost,
    canSubmit,
    /** アプリで、OS の写真選択画面を使うか */
    canPickFromDevice,
    /** 撮影場所の推定と確認（アプリだけ） */
    matching,
    selectFiles,
    pickPhotos,
    removePhoto,
    editDraft,
    replaceDraft,
    applyCommon,
    post,
    submit,
    resend,
  }
}

/** 選んだ写真のうち、投稿に使えなかったものの番号 */
function findUnused(photos: readonly NativePhoto[], used: readonly PhotoDraft[]): string[] {
  return photos.filter((photo) => !used.some((draft) => draft.file === photo)).map(({ id }) => id)
}

/** 投稿画面の部品に渡す、一覧の状態と操作 */
export type PhotoBatch = ReturnType<typeof usePhotoBatch>
