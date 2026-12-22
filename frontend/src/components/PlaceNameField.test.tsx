import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { PlaceNameField } from './PlaceNameField'

/** 場所の名前（施設名・店名）の入力欄 */

const suggest = vi.hoisted(() => vi.fn())
vi.mock('@mapbox/search-js-core', () => ({
  SearchBoxCore: vi.fn(() => ({ suggest })),
  SessionToken: vi.fn(),
}))
vi.mock('../config/mapbox', () => ({ MAPBOX_ACCESS_TOKEN: 'token' }))

const TOKYO_TOWER = { name: '東京タワー', full_address: '東京都港区芝公園4丁目', mapbox_id: 'tower' }

function Field() {
  const [value, setValue] = useState('')
  return <PlaceNameField value={value} position={{ lat: 35, lng: 139 }} onChange={setValue} />
}

describe('PlaceNameField', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    suggest.mockResolvedValue({ suggestions: [TOKYO_TOWER] })
  })

  it('入力すると、写真の場所の近くを優先して施設の候補を出し、選ぶと入る', async () => {
    render(<Field />)
    const input = screen.getByLabelText('場所の名前')
    await userEvent.type(input, '東京タ')

    await userEvent.click(await screen.findByText('東京タワー'))
    expect(suggest).toHaveBeenCalledTimes(1)
    expect(suggest).toHaveBeenCalledWith('東京タ', expect.objectContaining({ types: 'poi', proximity: [139, 35] }))
    expect(input).toHaveValue('東京タワー')
    expect(screen.queryByText('東京都港区芝公園4丁目')).not.toBeInTheDocument()
  })

  it('100文字まで入力でき、文字数を出す', () => {
    render(<Field />)
    const input = screen.getByLabelText('場所の名前')
    expect(input).toHaveAttribute('maxlength', '100')
    fireEvent.change(input, { target: { value: '東京タワー' } })
    expect(screen.getByText('5/100文字')).toBeInTheDocument()
  })

  it('候補を取れなくても、入力はそのまま残る', async () => {
    suggest.mockRejectedValue(new Error('network'))
    render(<Field />)
    fireEvent.change(screen.getByLabelText('場所の名前'), { target: { value: '東京' } })
    await waitFor(() => expect(suggest).toHaveBeenCalled())
    expect(screen.getByLabelText('場所の名前')).toHaveValue('東京')
  })

  it('候補を待っているあいだに画面を閉じたら、探さない', () => {
    vi.useFakeTimers()
    try {
      const { unmount } = render(<Field />)
      fireEvent.change(screen.getByLabelText('場所の名前'), { target: { value: '東京' } })
      unmount()
      vi.runAllTimers()
      expect(suggest).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
