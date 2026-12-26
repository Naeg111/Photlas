import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { useRecording } from '../../hooks/useRecording'
import {
  fakePlugin, notifyRecordingChanged, recordingState, requestRecordingProgress, resetFakeRecording,
} from '../../test/fakeRecording'
import { RecordingButton } from './RecordingButton'
import { RecordingDialogs } from './RecordingDialogs'

vi.mock('../../native/photlasRecording', async () => (await import('../../test/fakeRecording')).fakeRecordingModule)

interface HarnessProps {
  isLoggedIn?: boolean
  isLoginFlowOpen?: boolean
  onLoginRequired?: () => void
}

/** 地図の画面のうち、記録まわりだけを取り出したもの */
function Harness({ isLoggedIn = true, isLoginFlowOpen = false, onLoginRequired = () => {} }: HarnessProps) {
  const recording = useRecording({ isLoggedIn, isLoginFlowOpen, onLoginRequired })
  return (
    <>
      <RecordingButton recording={recording} />
      <button onClick={recording.openTracks}>一覧を開く</button>
      <button onClick={recording.openTimeQr}>QR を開く</button>
      <RecordingDialogs recording={recording} canShowNotices />
    </>
  )
}

const recordButton = () => screen.findByRole('button', { name: '位置を記録する' })
const introTitle = '撮影中の位置を記録します'
const timeQrTitle = '時刻合わせ用の QR コード'

/** 2026-12-26 18:00（日本時間）に始めた記録 */
const track = {
  id: 1, startedAt: Date.UTC(2026, 11, 26, 9), timeZone: 'Asia/Tokyo', durationSeconds: 5_025, pointCount: 321,
  endReason: 'manual' as const,
}

describe('Spec#164 - 位置の記録の画面', () => {
  beforeEach(async () => {
    resetFakeRecording()
    await i18n.changeLanguage('ja')
  })

  describe('記録を始める', () => {
    it('記録を使えない環境（Web など）では、ボタンを出さず、ネイティブ側も呼ばない', () => {
      recordingState.isAvailable = false
      render(<Harness />)

      expect(screen.queryByRole('button', { name: '位置を記録する' })).not.toBeInTheDocument()
      expect(fakePlugin.getStatus).not.toHaveBeenCalled()
    })

    it('説明画面を出したあとなら、すぐに始まり、時刻合わせ QR の画面が出る', async () => {
      render(<Harness />)

      await userEvent.click(await recordButton())

      expect(await screen.findByRole('dialog', { name: timeQrTitle })).toBeInTheDocument()
      expect(screen.queryByText(introTitle)).not.toBeInTheDocument()
      expect(fakePlugin.start).toHaveBeenCalledTimes(1)
    })

    it('ログインしてから初めてなら、先に説明画面を出し、同意してから始まる', async () => {
      recordingState.status = { ...recordingState.status, isExplained: false }
      render(<Harness />)

      await userEvent.click(await recordButton())

      const intro = await screen.findByRole('dialog', { name: introTitle })
      expect(intro).toHaveTextContent('記録はこのスマートフォンの中だけに保存され、運営には送られません。')
      expect(intro).toHaveTextContent('投稿すると、写真の撮影場所、撮影時刻の時差などが送られます。')
      expect(intro).toHaveTextContent('記録は、終了後30日を過ぎると、次回本アプリを開いた際に削除されます。')
      expect(intro).toHaveTextContent('ログアウトした際、ログインが切れた際、退会した際にも、全て削除されます。')
      expect(intro).toHaveTextContent(
        '乗り物から撮影する際、カメラの時計を変更した際、同じ機種のカメラを2台使用する際は、記録の開始後に表示される時刻合わせ用の QR コードを、それぞれのカメラで撮影してください。'
      )
      expect(fakePlugin.start).not.toHaveBeenCalled()

      await userEvent.click(within(intro).getByRole('button', { name: '記録を始める' }))

      expect(await screen.findByRole('dialog', { name: timeQrTitle })).toBeInTheDocument()
      expect(fakePlugin.markExplained.mock.invocationCallOrder[0]).toBeLessThan(fakePlugin.start.mock.invocationCallOrder[0])
    })

    it('説明画面で「やめる」を押すと、始めず、印も付けない', async () => {
      recordingState.status = { ...recordingState.status, isExplained: false }
      render(<Harness />)

      await userEvent.click(await recordButton())
      await userEvent.click(await screen.findByRole('button', { name: 'やめる' }))

      expect(screen.queryByText(introTitle)).not.toBeInTheDocument()
      expect(fakePlugin.markExplained).not.toHaveBeenCalled()
      expect(fakePlugin.start).not.toHaveBeenCalled()
    })

    it.each([
      ['locationDenied', '位置情報の利用が許可されていません。', 'app'],
      ['preciseLocationOff', '正確な位置情報の利用が許可されていません。', 'app'],
      ['locationOff', 'スマートフォンの位置情報がオフになっています。設定で、位置情報をオンにしてください。', 'location'],
      ['notificationsOff', '記録するには、通知の許可が必要です。設定で、通知を許可してください。', 'app'],
      ['batteryLow', '電池の残量が20%以下です。', null],
      ['storageLow', '空き容量が不足しています。', null],
      ['cannotSave', '記録を保存できませんでした。', null],
    ] as const)('始められないとき（%s）は、理由と、開くとよい設定のボタンを出す', async (refusal, message, page) => {
      recordingState.refusal = refusal
      render(<Harness />)

      await userEvent.click(await recordButton())

      const dialog = await screen.findByRole('dialog', { name: '記録を開始できません' })
      expect(dialog).toHaveTextContent(message)
      expect(screen.queryByRole('dialog', { name: timeQrTitle })).not.toBeInTheDocument()
      const settingsButton = within(dialog).queryByRole('button', { name: '設定を開く' })
      if (settingsButton) await userEvent.click(settingsButton)
      expect(fakePlugin.openSettings.mock.calls).toEqual(page === null ? [] : [[{ page }]])
    })

    it('ネイティブ側が失敗しても、理由を出す', async () => {
      fakePlugin.start.mockRejectedValueOnce(new Error('failed'))
      render(<Harness />)

      await userEvent.click(await recordButton())

      expect(await screen.findByRole('dialog', { name: '記録を開始できません' })).toHaveTextContent('記録を保存できませんでした。')
    })
  })

  describe('Android の、記録中の通知を押したとき', () => {
    it('記録中の画面を開く', async () => {
      recordingState.status = { ...recordingState.status, isRecording: true }
      render(<Harness />)
      await screen.findByRole('button', { name: /^記録中/ })

      act(requestRecordingProgress)

      expect(await screen.findByRole('dialog', { name: '位置を記録しています' })).toBeInTheDocument()
    })

    it('押す前に記録が止まっていたら、開かない', async () => {
      render(<Harness />)
      await recordButton()

      act(requestRecordingProgress)

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  describe('ログインしていないとき', () => {
    it('ログインを案内し、ログインしたらそのまま記録を始める流れに進む', async () => {
      recordingState.status = { ...recordingState.status, isExplained: false }
      const onLoginRequired = vi.fn()
      const { rerender } = render(<Harness isLoggedIn={false} onLoginRequired={onLoginRequired} />)

      await userEvent.click(await recordButton())
      expect(onLoginRequired).toHaveBeenCalledTimes(1)
      expect(fakePlugin.start).not.toHaveBeenCalled()

      rerender(<Harness isLoggedIn={false} isLoginFlowOpen />)
      rerender(<Harness isLoggedIn isLoginFlowOpen={false} />)

      expect(await screen.findByRole('dialog', { name: introTitle })).toBeInTheDocument()
    })

    it('ログインの画面を閉じたら、あとでログインしても記録は始まらない', async () => {
      const { rerender } = render(<Harness isLoggedIn={false} />)

      await userEvent.click(await recordButton())
      rerender(<Harness isLoggedIn={false} isLoginFlowOpen />)
      rerender(<Harness isLoggedIn={false} isLoginFlowOpen={false} />)
      rerender(<Harness isLoggedIn />)

      await act(async () => {})
      expect(fakePlugin.start).not.toHaveBeenCalled()
    })
  })

  describe('記録中', () => {
    beforeEach(() => {
      recordingState.status = { isRecording: true, elapsedSeconds: 4_985, pointCount: 321, isExplained: true }
    })

    const openScreen = async () => {
      await userEvent.click(await screen.findByRole('button', { name: '記録中 1:23' }))
      return screen.findByRole('dialog', { name: '位置を記録しています' })
    }

    it('ボタンが経過時間（時:分）に変わり、押すと記録中の画面を開く', async () => {
      const url = window.location.href
      render(<Harness />)

      const dialog = await openScreen()

      expect(dialog).toHaveTextContent('1:23')
      expect(dialog).toHaveTextContent('321')
      expect(window.location.href).toBe(url)
    })

    it('確かめてから止まる。確認でキャンセルすると、止まらない', async () => {
      render(<Harness />)
      await openScreen()

      await userEvent.click(screen.getByRole('button', { name: '記録を停止する' }))
      const confirm = await screen.findByRole('alertdialog', { name: '記録を止めますか？' })
      await userEvent.click(within(confirm).getByRole('button', { name: 'キャンセル' }))
      expect(fakePlugin.stop).not.toHaveBeenCalled()

      await userEvent.click(screen.getByRole('button', { name: '記録を停止する' }))
      await userEvent.click(await screen.findByRole('button', { name: '止める' }))

      expect(fakePlugin.stop).toHaveBeenCalledTimes(1)
      expect(await recordButton()).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('ほかの理由で止まったら、記録中の画面を閉じ、知らせを出す', async () => {
      render(<Harness />)
      await openScreen()

      recordingState.status = { ...recordingState.status, isRecording: false }
      recordingState.notices = ['battery']
      act(notifyRecordingChanged)

      expect(await screen.findByText('電池の残量が少なくなったため、記録を停止しました。')).toBeInTheDocument()
      expect(screen.queryByText('位置を記録しています')).not.toBeInTheDocument()
    })

    it('記録中の画面から、時刻合わせ QR を開ける', async () => {
      render(<Harness />)
      await openScreen()

      await userEvent.click(screen.getByRole('button', { name: '時刻合わせ用の QR コードを表示' }))

      expect(await screen.findByRole('dialog', { name: timeQrTitle })).toBeInTheDocument()
    })
  })

  describe('時刻合わせ QR', () => {
    it('出している間は画面を明るくし、「あとで」で閉じたら戻す', async () => {
      const url = window.location.href
      render(<Harness />)

      await userEvent.click(screen.getByRole('button', { name: 'QR を開く' }))

      expect(await screen.findByRole('img', { name: timeQrTitle })).toHaveAttribute('src', 'data:image/png;base64,QR')
      expect(fakePlugin.setScreenBright).toHaveBeenLastCalledWith({ isBright: true })
      expect(window.location.href).toBe(url)

      await userEvent.click(screen.getByRole('button', { name: 'あとで' }))

      expect(screen.queryByRole('img', { name: timeQrTitle })).not.toBeInTheDocument()
      expect(fakePlugin.setScreenBright).toHaveBeenLastCalledWith({ isBright: false })
    })

    it('30秒の区切りが来たら、新しい QR に替わる', async () => {
      fakePlugin.getTimeQrCode
        .mockResolvedValueOnce({ image: 'data:image/png;base64,OLD', remainingSeconds: 0.05 })
        .mockResolvedValueOnce({ image: 'data:image/png;base64,NEW', remainingSeconds: 30 })
      render(<Harness />)

      await userEvent.click(screen.getByRole('button', { name: 'QR を開く' }))

      await waitFor(() => {
        expect(screen.getByRole('img', { name: timeQrTitle })).toHaveAttribute('src', 'data:image/png;base64,NEW')
      })
    })
  })

  describe('知らせ', () => {
    it('重なった知らせを、1つの画面にまとめて出す', async () => {
      recordingState.notices = ['interrupted', 'loginExpired', 'simulatedLocation']
      render(<Harness />)

      const dialog = await screen.findByRole('dialog', { name: '位置の記録についてのお知らせ' })

      expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        'アプリが終了したため、記録が途中で停止しました。',
        'ログインが切れたため、記録を停止し、保存されていた記録を全て削除しました。',
        '不正な位置が検出されたため、記録を停止しました。',
      ])
      // 右上の × と、下の「閉じる」のどちらでも閉じられる
      await userEvent.click(within(dialog).getAllByRole('button', { name: /閉じる|Close/ }).at(-1)!)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  describe('記録の一覧', () => {
    const openTracks = async () => {
      await userEvent.click(screen.getByRole('button', { name: '一覧を開く' }))
      return screen.findByRole('dialog', { name: '位置の記録' })
    }

    it('記録したときのタイムゾーンの日時・時間・地点の数を出す', async () => {
      recordingState.tracks = [
        track,
        { ...track, id: 2, timeZone: 'America/New_York', endReason: 'simulatedLocation' as const },
      ]
      render(<Harness />)

      const items = within(await openTracks()).getAllByRole('listitem')

      // 新しい記録を上に出す
      expect(items[0]).toHaveTextContent('4:00')
      expect(items[0]).toHaveTextContent('停止の理由: 不正な位置')
      expect(items[1]).toHaveTextContent('18:00')
      expect(items[1]).toHaveTextContent('記録時間 1:23・321地点')
      expect(items[1]).not.toHaveTextContent('停止の理由')
    })

    it('記録中のものも出し、1件ずつの削除はできない', async () => {
      recordingState.tracks = [{ ...track, endReason: undefined }]
      render(<Harness />)

      const [item] = within(await openTracks()).getAllByRole('listitem')

      expect(item).toHaveTextContent('記録中')
      expect(within(item).queryByRole('button')).not.toBeInTheDocument()
    })

    it('1件ずつの削除は、確かめてから行う', async () => {
      recordingState.tracks = [track]
      render(<Harness />)
      await openTracks()

      await userEvent.click(screen.getByRole('button', { name: /の記録を削除$/ }))
      const confirm = await screen.findByRole('alertdialog', { name: 'この記録を削除しますか？' })
      expect(confirm).toHaveTextContent('まだ投稿していない写真の撮影地点を入力できず、投稿できなくなる場合があります。')
      expect(fakePlugin.deleteTrack).not.toHaveBeenCalled()
      await userEvent.click(within(confirm).getByRole('button', { name: '削除' }))

      expect(fakePlugin.deleteTrack).toHaveBeenCalledWith({ id: 1 })
      expect(await screen.findByText('位置の記録はありません。')).toBeInTheDocument()
    })

    it('全て削除も、確かめてから行う', async () => {
      recordingState.tracks = [track, { ...track, id: 2 }]
      render(<Harness />)
      await openTracks()

      await userEvent.click(screen.getByRole('button', { name: '全て削除' }))
      const confirm = await screen.findByRole('alertdialog', { name: '全ての記録を削除しますか？' })
      await userEvent.click(within(confirm).getByRole('button', { name: '削除' }))

      expect(fakePlugin.deleteAllTracks).toHaveBeenCalledTimes(1)
      expect(await screen.findByText('位置の記録はありません。')).toBeInTheDocument()
    })

    it('読み込めないときは、そのことを出す', async () => {
      fakePlugin.listTracks.mockRejectedValueOnce(new Error('unavailable'))
      render(<Harness />)

      expect(await openTracks()).toHaveTextContent('位置の記録を読み込めませんでした。')
    })
  })
})
