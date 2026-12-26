import { useCallback, useEffect, useRef, useState } from 'react'
import {
  isRecordingAvailable,
  PhotlasRecording,
  type RecordingNotice,
  type RecordingRefusal,
  type RecordingStatus,
} from '../native/photlasRecording'
import { useLatest } from './useLatest'

/** 記録まわりで、今開いている画面 */
export type RecordingView = 'intro' | 'progress' | 'timeQr' | 'tracks'

export interface Recording {
  isAvailable: boolean
  status: RecordingStatus
  view: RecordingView | null
  /** 記録を始められなかった理由。閉じたら null */
  refusal: RecordingRefusal | null
  /** まだ閉じていない知らせ */
  notices: RecordingNotice[]
  /** ネイティブ側の記録が変わるたびに増える番号。一覧の読み直しに使う */
  revision: number
  /** 地図の「記録」ボタンを押した */
  press: () => void
  /** 説明画面で「記録を始める」を押した */
  agree: () => Promise<void>
  stop: () => Promise<void>
  openTracks: () => void
  openTimeQr: () => void
  closeView: () => void
  closeRefusal: () => void
  closeNotices: () => void
}

interface UseRecordingOptions {
  isLoggedIn: boolean
  /** ログインの案内・ログイン・新規登録などの画面のどれかが開いているか */
  isLoginFlowOpen: boolean
  /** ログインしていないのにボタンを押したので、ログインを案内する */
  onLoginRequired: () => void
}

const IDLE_STATUS: RecordingStatus = { isRecording: false, elapsedSeconds: 0, pointCount: 0, isExplained: false }

/** 記録中の画面では秒ごとに数え直す。地図のボタンは分までしか出さないので、ゆっくりでよい */
const PROGRESS_REFRESH_MS = 1_000
const BUTTON_REFRESH_MS = 10_000

/** Spec#164: 位置の記録の、画面側の状態と操作。記録そのものはネイティブ側が行う */
export function useRecording({ isLoggedIn, isLoginFlowOpen, onLoginRequired }: UseRecordingOptions): Recording {
  const [isAvailable] = useState(isRecordingAvailable)
  const [view, setView] = useState<RecordingView | null>(null)
  const [refusal, setRefusal] = useState<RecordingRefusal | null>(null)
  const { status, notices, revision, refresh, closeNotices } = useNativeRecording(isAvailable, view === 'progress')

  // Android で、記録中の通知を押したとき
  useEffect(() => {
    if (!isAvailable) return
    const listener = PhotlasRecording.addListener('progressRequested', () => setView('progress'))
    return () => {
      void listener.then((handle) => handle.remove())
    }
  }, [isAvailable])

  const start = async () => {
    const reason = await requestStart()
    await refresh()
    if (reason === null) setView('timeQr')
    else if (reason === 'alreadyRecording') setView('progress')
    else if (reason === 'notExplained') setView('intro')
    else if (reason === 'notLoggedIn') onLoginRequired()
    else setRefusal(reason)
  }

  // ログインし直すと説明の印が消えているので、手元の状態ではなく、ネイティブ側に聞き直す
  const begin = async () => {
    const latest = await refresh()
    if (latest?.isExplained === false) setView('intro')
    else await start()
  }

  const waitForLogin = useContinueAfterLogin({ isLoggedIn, isLoginFlowOpen, onLoggedIn: begin })

  const press = () => {
    if (status.isRecording) {
      setView('progress')
    } else if (isLoggedIn) {
      void begin()
    } else {
      waitForLogin()
      onLoginRequired()
    }
  }

  const agree = async () => {
    setView(null)
    try {
      await PhotlasRecording.markExplained()
    } catch {
      setRefusal('cannotSave')
      return
    }
    await start()
  }

  const stop = async () => {
    // 失敗したら、記録中の表示のまま残るので、もう一度押せる
    await PhotlasRecording.stop().catch(() => {})
    await refresh()
  }

  return {
    isAvailable,
    status,
    // 記録が止まったら、記録中の画面は閉じる
    view: view === 'progress' && !status.isRecording ? null : view,
    refusal,
    notices,
    revision,
    press,
    agree,
    stop,
    openTracks: () => setView('tracks'),
    openTimeQr: () => setView('timeQr'),
    closeView: () => setView(null),
    closeRefusal: () => setRefusal(null),
    closeNotices,
  }
}

/** 記録を始める。始められなければ理由を、始まったら null を返す */
async function requestStart(): Promise<RecordingRefusal | null> {
  try {
    const answer = await PhotlasRecording.start()
    return answer.status === 'refused' ? answer.reason : null
  } catch {
    return 'cannotSave'
  }
}

/** ネイティブ側の記録の状態と知らせを、変わるたびに読み直して持つ */
function useNativeRecording(isAvailable: boolean, isProgressShown: boolean) {
  const [status, setStatus] = useState(IDLE_STATUS)
  const [notices, setNotices] = useState<RecordingNotice[]>([])
  const [revision, setRevision] = useState(0)

  const refresh = useCallback(async (): Promise<RecordingStatus | null> => {
    try {
      const latest = await PhotlasRecording.getStatus()
      setStatus(latest)
      return latest
    } catch {
      // 読めなければ、前の表示のままにする。次に変わったときに読み直す
      return null
    }
  }, [])

  const takeNotices = useCallback(async () => {
    const { notices: taken } = await PhotlasRecording.takeNotices().catch(() => ({ notices: [] }))
    if (taken.length > 0) setNotices((shown) => [...new Set([...shown, ...taken])])
  }, [])

  useEffect(() => {
    if (!isAvailable) return
    const handleChange = () => {
      setRevision((previous) => previous + 1)
      void refresh()
      void takeNotices()
    }
    const listener = PhotlasRecording.addListener('changed', handleChange)
    handleChange()
    return () => {
      void listener.then((handle) => handle.remove())
    }
  }, [isAvailable, refresh, takeNotices])

  useEffect(() => {
    if (!status.isRecording) return
    const timer = setInterval(() => {
      // 裏にいる間は、見えないものを数えて電池を使わないようにする
      if (!document.hidden) void refresh()
    }, isProgressShown ? PROGRESS_REFRESH_MS : BUTTON_REFRESH_MS)
    return () => clearInterval(timer)
  }, [status.isRecording, isProgressShown, refresh])

  const closeNotices = useCallback(() => setNotices([]), [])

  return { status, notices, revision, refresh, closeNotices }
}

interface ContinueAfterLoginOptions {
  isLoggedIn: boolean
  isLoginFlowOpen: boolean
  onLoggedIn: () => Promise<void>
}

/**
 * ログインを待って続きをする。待ち始める関数を返す。
 * ログインの画面を閉じたら、待つのをやめる。あとで別の用でログインしたときに、急に記録が始まらないようにするため。
 */
function useContinueAfterLogin({ isLoggedIn, isLoginFlowOpen, onLoggedIn }: ContinueAfterLoginOptions): () => void {
  const isWaiting = useRef(false)
  const wasLoginFlowOpen = useRef(false)
  const latestOnLoggedIn = useLatest(onLoggedIn)

  useEffect(() => {
    if (isWaiting.current && isLoggedIn) {
      isWaiting.current = false
      void latestOnLoggedIn.current()
    }
    if (wasLoginFlowOpen.current && !isLoginFlowOpen) isWaiting.current = false
    wasLoginFlowOpen.current = isLoginFlowOpen
  }, [isLoggedIn, isLoginFlowOpen, latestOnLoggedIn])

  return useCallback(() => {
    isWaiting.current = true
  }, [])
}
