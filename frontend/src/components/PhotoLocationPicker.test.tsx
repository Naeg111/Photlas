import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useImperativeHandle } from 'react'
import { clearLastPickedLocation, getLastPickedLocation, setLastPickedLocation } from '../utils/lastPickedLocation'
import type { LatLng } from '../utils/photoDraft'
import { PhotoLocationPicker } from './PhotoLocationPicker'

/** Spec#162 3.4: 「この場所にする」を押して、場所を指定する地図 */

let startPosition: LatLng | null
let mapCenter: LatLng
let moveMap: (position: LatLng) => void
vi.mock('./InlineMapPicker', () => ({
  InlineMapPicker: ({ ref, position, onPositionChange }: any) => {
    startPosition ??= position
    moveMap = (next) => {
      mapCenter = next
      onPositionChange(next)
    }
    useImperativeHandle(ref, () => ({ getCenter: () => mapCenter }))
    return <div data-testid="inline-map-picker" />
  },
}))

const TOKYO = { lat: 35.6812, lng: 139.7671 }
const KYOTO = { lat: 34.9858, lng: 135.7588 }

const confirmButton = () => screen.getByRole('button', { name: 'この場所にする' })

describe('PhotoLocationPicker', () => {
  const onSelect = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    clearLastPickedLocation()
    startPosition = null
    mapCenter = TOKYO
  })

  it('地図を開いただけ・ピンを動かしただけでは、場所を指定しない', () => {
    render(<PhotoLocationPicker position={null} onSelect={onSelect} />)
    act(() => moveMap(KYOTO))
    expect(onSelect).not.toHaveBeenCalled()
    expect(getLastPickedLocation()).toBeNull()
  })

  it('「この場所にする」を押すと、今のピンの位置を指定し、次の写真の初期位置として覚える', async () => {
    render(<PhotoLocationPicker position={null} onSelect={onSelect} />)
    act(() => moveMap(KYOTO))
    await userEvent.click(confirmButton())
    expect(onSelect).toHaveBeenCalledWith(KYOTO)
    expect(getLastPickedLocation()).toEqual(KYOTO)
  })

  it('地図を動かさずに押したときは、初めに表示した位置を指定する', async () => {
    render(<PhotoLocationPicker position={null} onSelect={onSelect} />)
    await userEvent.click(confirmButton())
    expect(onSelect).toHaveBeenCalledWith(TOKYO)
  })

  it('指定済みの写真は、その位置から始める。動かすまでは押せない', () => {
    setLastPickedLocation(TOKYO)
    render(<PhotoLocationPicker position={KYOTO} onSelect={onSelect} />)
    expect(startPosition).toEqual(KYOTO)
    expect(confirmButton()).toBeDisabled()
    act(() => moveMap(TOKYO))
    expect(confirmButton()).toBeEnabled()
  })

  it('場所のない写真は、直前に指定した位置から始める', () => {
    setLastPickedLocation(KYOTO)
    render(<PhotoLocationPicker position={null} onSelect={onSelect} />)
    expect(startPosition).toEqual(KYOTO)
    expect(confirmButton()).toBeEnabled()
  })
})
