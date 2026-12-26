import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { ClockOption, ClockQuestion, MatchResult, MatchStep } from '../native/photoMatching'
import { PhotlasRecording } from '../native/photlasRecording'
import { applyPhotoMatch, isTooFarFromOrigin, sortByTakenAt, type LatLng, type PhotoDraft } from '../utils/photoDraft'
import { getNativePhotoId } from '../utils/photoFile'
import { createPhotoMatchTally, trackPhotoMatchResult } from '../utils/photoMatchAnalytics'
import { useLatest } from './useLatest'
import { useSyncedState } from './useSyncedState'

interface UsePhotoMatchingOptions {
  /** 投稿画面の一覧の写真 */
  draftsRef: MutableRefObject<PhotoDraft[]>
  updateDrafts: (update: (current: PhotoDraft[]) => PhotoDraft[]) => void
}

/** 「まとめて確定」で確定できる写真か。ほかの写真は、1枚ずつ確かめてもらう */
export function isSureMatch(draft: PhotoDraft): boolean {
  return draft.match?.confidence === 'high'
}

const nativeIdOf = (draft: PhotoDraft) => getNativePhotoId(draft.file) ?? ''
const revokeThumbnails = (drafts: readonly PhotoDraft[]) =>
  drafts.forEach((draft) => URL.revokeObjectURL(draft.thumbnail.url))

/** 写真を外す。外した写真は、ネイティブ側の一時ファイルも消す */
export function discardNativePhotos(ids: readonly string[]): void {
  // 消せなくても、投稿画面を閉じたときと、次にアプリを起動したときに消える
  if (ids.length > 0) PhotlasRecording.removePhotos({ ids: [...ids] }).catch(() => {})
}

/**
 * Spec#165: GPS のない写真の撮影場所を、位置の記録から推定し、利用者に確かめてもらう流れ
 * （推定 → 必要ならカメラの時計の質問 → 確認 → 投稿画面の一覧へ）。アプリだけで使う。
 *
 * 写真は、確認中（pending）・一覧（drafts）・脇によけたもの（aside）のどれか1か所にだけ入れる。
 */
export function usePhotoMatching({ draftsRef, updateDrafts }: UsePhotoMatchingOptions) {
  const { t, i18n } = useTranslation()
  const latest = useLatest({ t, language: i18n.language })
  const [pending, pendingRef, updatePending] = useSyncedState<PhotoDraft[]>([])
  const [question, questionRef, updateQuestion] = useSyncedState<ClockQuestion | null>(null)
  const [clockChoices, setClockChoices] = useState<ClockQuestion[]>([])
  const [isMatching, setIsMatching] = useState(false)
  const [isDiscardAsked, setIsDiscardAsked] = useState(false)
  /** 推定を待っている写真と、推定できなかった写真。時計を選び直すと推定できることがあるので、確認を終えるまで残す */
  const asideRef = useRef<PhotoDraft[]>([])
  const unansweredIdsRef = useRef(new Set<string>())
  const tallyRef = useRef(createPhotoMatchTally())
  const isClosedRef = useRef(false)

  useEffect(() => {
    isClosedRef.current = false
    return () => {
      isClosedRef.current = true
      revokeThumbnails([...pendingRef.current, ...asideRef.current])
    }
  }, [pendingRef])

  // ========== 推定 ==========

  /** @param incoming 新しく選んだ、GPS のない写真。時刻合わせ QR だけを足したときは空 */
  const match = async (incoming: PhotoDraft[]) => {
    asideRef.current = incoming
    await advance((language) => PhotlasRecording.matchPhotos({ ids: incoming.map(nativeIdOf), language }))
  }

  /** ネイティブ側の処理を1つ進め、質問か結果を受け取る */
  const advance = async (proceed: (language: string) => Promise<MatchStep>) => {
    setIsMatching(true)
    const step = await proceed(latest.current.language).catch(() => null)
    if (isClosedRef.current) return
    setIsMatching(false)

    updateQuestion(() => (step?.status === 'question' ? step.question : null))
    if (step?.status === 'question') {
      tallyRef.current.isQuestionShown = true
      return
    }
    if (step) receive(step)
    else toast.error(latest.current.t('photoMatch.message.failed'))
    finishIfEmpty()
  }

  const receive = (result: MatchResult) => {
    const known = new Map(
      [...draftsRef.current, ...pendingRef.current, ...asideRef.current].map((draft) => [nativeIdOf(draft), draft])
    )
    const matched = result.matches.flatMap((photoMatch) => {
      const draft = known.get(photoMatch.photoId)
      return draft ? [applyPhotoMatch(draft, photoMatch)] : []
    })
    const unmatched = result.unmatchedIds.flatMap((id) => known.get(id) ?? [])
    const movedIds = new Set([...matched, ...unmatched].map(({ id }) => id))
    const withoutMoved = (drafts: PhotoDraft[]) => drafts.filter(({ id }) => !movedIds.has(id))

    updateDrafts(withoutMoved)
    updatePending((current) => sortByTakenAt([...withoutMoved(current), ...matched]))
    asideRef.current = [...withoutMoved(asideRef.current), ...unmatched]
    setClockChoices(result.clockChoices)
    notifyUnmatched(unmatched.map(nativeIdOf))
    record(result)
  }

  /** 外したことを、写真ごとに1回だけ知らせる */
  const notifyUnmatched = (ids: string[]) => {
    const newIds = ids.filter((id) => tallyRef.current.results.get(id) !== 'unmatched')
    const unansweredCount = newIds.filter((id) => unansweredIdsRef.current.has(id)).length
    const outsideCount = newIds.length - unansweredCount
    if (outsideCount > 0) toast.error(latest.current.t('photoMatch.message.unmatched', { count: outsideCount }))
    if (unansweredCount > 0) toast.error(latest.current.t('photoMatch.message.unanswered', { count: unansweredCount }))
  }

  const record = ({ matches, unmatchedIds, usesTimeQr }: MatchResult) => {
    const { results } = tallyRef.current
    matches.forEach(({ photoId, confidence }) => results.set(photoId, confidence))
    unmatchedIds.forEach((id) => results.set(id, 'unmatched'))
    if (usesTimeQr) tallyRef.current.isTimeQrUsed = true
  }

  // ========== カメラの時計 ==========

  /** @param option 答えずに閉じたら null */
  const answerQuestion = async (option: ClockOption | null) => {
    const current = questionRef.current
    if (!current || isMatching) return
    if (!option) current.photoIds.forEach((id) => unansweredIdsRef.current.add(id))
    await advance((language) =>
      PhotlasRecording.answerClockQuestion({ questionId: current.id, ...(option && { optionId: option.id }), language })
    )
  }

  const reselectClock = async (choice: ClockQuestion, option: ClockOption) => {
    if (isMatching) return
    tallyRef.current.isClockReselected = true
    await advance((language) =>
      PhotlasRecording.reselectClock({ choiceId: choice.id, optionId: option.id, language })
    )
  }

  // ========== 確認 ==========

  const movePin = (id: string, position: LatLng) =>
    updatePending((current) => current.map((draft) => (draft.id === id ? { ...draft, position } : draft)))

  const confirm = (canConfirm: (draft: PhotoDraft) => boolean) => {
    const confirmed = pendingRef.current.filter((draft) => canConfirm(draft) && !isTooFarFromOrigin(draft))
    updatePending((current) => current.filter((draft) => !confirmed.includes(draft)))
    updateDrafts((current) => sortByTakenAt([...current, ...confirmed]))
    finishIfEmpty()
  }

  const removePending = (canRemove: (draft: PhotoDraft) => boolean) => {
    const removed = pendingRef.current.filter(canRemove)
    updatePending((current) => current.filter((draft) => !removed.includes(draft)))
    discard(removed)
    finishIfEmpty()
  }

  const discard = (drafts: PhotoDraft[]) => {
    revokeThumbnails(drafts)
    discardNativePhotos(drafts.map(nativeIdOf))
  }

  /** 確かめる写真がなくなったら、確認を終える */
  const finishIfEmpty = () => {
    if (pendingRef.current.length > 0) return
    discard(asideRef.current)
    asideRef.current = []
    unansweredIdsRef.current = new Set()
    setClockChoices([])
    setIsDiscardAsked(false)
    trackPhotoMatchResult(tallyRef.current)
    tallyRef.current = createPhotoMatchTally()
  }

  /** 質問か確認の画面を閉じようとしたとき。確かめていない写真があれば、外してよいか確かめる */
  const requestClose = () => {
    if (questionRef.current) void answerQuestion(null)
    else setIsDiscardAsked(true)
  }

  return {
    /** 質問か確認の画面を出すか */
    isActive: question !== null || pending.length > 0,
    isMatching,
    question,
    pending,
    /** カメラの時計を選び直せるもの */
    clockChoices,
    isDiscardAsked,
    match,
    answerQuestion,
    reselectClock,
    movePin,
    confirmOne: (id: string) => confirm((draft) => draft.id === id),
    confirmSure: () => confirm(isSureMatch),
    removeOne: (id: string) => removePending((draft) => draft.id === id),
    discardAll: () => removePending(() => true),
    requestClose,
    cancelClose: () => setIsDiscardAsked(false),
    /** 質問や選び直しに出す写真を探す */
    findPhotos: (ids: readonly string[]): PhotoDraft[] =>
      [...asideRef.current, ...pending, ...draftsRef.current].filter((draft) => ids.includes(nativeIdOf(draft))),
  }
}

/** 確認の画面の部品に渡す、写真と操作 */
export type PhotoMatching = ReturnType<typeof usePhotoMatching>
