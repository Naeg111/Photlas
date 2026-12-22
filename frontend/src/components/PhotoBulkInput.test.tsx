import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DEVICE_TYPE_SLR, WEATHER_SUNNY } from '../utils/codeConstants'
import { PhotoBulkInput } from './PhotoBulkInput'

/** Spec#162 3.2: 共通項目の欄（まとめて入力） */

const allTags = [{ tagId: 1, slug: 'cherry-blossom', displayName: '桜', categoryCodes: [206], sortOrder: 1 }]

function renderPanel(props: Partial<React.ComponentProps<typeof PhotoBulkInput>> = {}) {
  const onApply = vi.fn()
  render(
    <PhotoBulkInput
      allTags={allTags}
      isDeviceTypeShown
      isDisabled={false}
      rememberUndo={vi.fn()}
      onApply={onApply}
      {...props}
    />
  )
  return onApply
}

const openPanel = () => userEvent.click(screen.getByRole('button', { name: 'まとめて入力' }))
const applyButton = () => screen.getByRole('button', { name: '全体に当てはめる' })

describe('PhotoBulkInput', () => {
  it('最初はたたんであり、「まとめて入力」を押すと開く', async () => {
    renderPanel()
    expect(screen.queryByRole('button', { name: '全体に当てはめる' })).not.toBeInTheDocument()
    await openPanel()
    expect(applyButton()).toBeInTheDocument()
  })

  it('選んだ項目だけを当てはめる（選んでいない項目は空で渡す）', async () => {
    const onApply = renderPanel()
    await openPanel()
    await userEvent.click(screen.getByText('植物'))
    await userEvent.click(screen.getByRole('button', { name: '桜' }))
    await userEvent.click(applyButton())
    expect(onApply).toHaveBeenCalledWith({ category: '植物', weather: null, deviceType: null, keywordIds: [1] })
  })

  it('天気と機材種別も当てはめられる', async () => {
    const onApply = renderPanel()
    await openPanel()
    await userEvent.click(screen.getByText('晴れ'))
    await userEvent.click(screen.getByText('一眼レフ'))
    await userEvent.click(applyButton())
    expect(onApply).toHaveBeenCalledWith({
      category: null,
      weather: WEATHER_SUNNY,
      deviceType: DEVICE_TYPE_SLR,
      keywordIds: [],
    })
  })

  it('もう一度押すと選択を外せる。何も選んでいなければ、当てはめられない', async () => {
    renderPanel()
    await openPanel()
    expect(applyButton()).toBeDisabled()
    await userEvent.click(screen.getByText('植物'))
    expect(applyButton()).toBeEnabled()
    await userEvent.click(screen.getByText('植物', { selector: 'label' }))
    expect(applyButton()).toBeDisabled()
  })

  it('当てはめたら欄をたたみ、次に開いたときは何も選んでいない', async () => {
    renderPanel()
    await openPanel()
    await userEvent.click(screen.getByText('晴れ'))
    await userEvent.click(applyButton())
    expect(screen.queryByRole('button', { name: '全体に当てはめる' })).not.toBeInTheDocument()
    await openPanel()
    expect(applyButton()).toBeDisabled()
  })

  it('確認の段階では、機材種別を出さない', async () => {
    renderPanel({ isDeviceTypeShown: false })
    await openPanel()
    expect(screen.queryByText('一眼レフ')).not.toBeInTheDocument()
    expect(screen.getByText('晴れ')).toBeInTheDocument()
  })

  it('解析中・送信中は開けない', () => {
    renderPanel({ isDisabled: true })
    expect(screen.getByRole('button', { name: 'まとめて入力' })).toBeDisabled()
  })

  it('スクロールで取り消すときに、選ぶ前に戻せる', async () => {
    const rememberUndo = vi.fn()
    renderPanel({ rememberUndo })
    await openPanel()
    await userEvent.click(screen.getByText('晴れ'))
    expect(applyButton()).toBeEnabled()
    act(() => rememberUndo.mock.calls[0][0]())
    expect(applyButton()).toBeDisabled()
  })
})
