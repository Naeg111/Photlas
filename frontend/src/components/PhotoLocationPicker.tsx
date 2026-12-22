import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getLastPickedLocation, setLastPickedLocation } from '../utils/lastPickedLocation'
import type { LatLng } from '../utils/photoDraft'
import { InlineMapPicker, type InlineMapPickerHandle } from './InlineMapPicker'
import { Button } from './ui/button'

interface PhotoLocationPickerProps {
  /** 指定済みの場所。まだなら null */
  position: LatLng | null
  onSelect: (position: LatLng) => void
}

/**
 * Spec#162 3.4: 写真1枚の場所を、地図で指定する。
 *
 * ピンを動かしただけでは指定したことにせず、「この場所にする」を押したときに onSelect で伝える
 * （地図を開いただけで、初めの位置のまま投稿されないようにするため）。
 */
export function PhotoLocationPicker({ position, onSelect }: Readonly<PhotoLocationPickerProps>) {
  const { t } = useTranslation()
  const mapRef = useRef<InlineMapPickerHandle>(null)
  // 場所のない写真は、直前に指定した位置から始める。それもなければ、地図が今いる場所などから始める
  const [pin, setPin] = useState<LatLng | null>(() => position ?? getLastPickedLocation())
  const isAlreadySelected =
    position !== null && pin !== null && position.lat === pin.lat && position.lng === pin.lng

  const handleSelect = () => {
    // 地図を1度も動かしていないと pin は空のことがあるので、地図から今のピンの位置を読む
    const selected = mapRef.current?.getCenter() ?? pin
    if (!selected) return
    setPin(selected)
    setLastPickedLocation(selected)
    onSelect(selected)
  }

  return (
    <div className="space-y-3">
      <div className="h-[333px] overflow-hidden rounded-lg border">
        <InlineMapPicker ref={mapRef} position={pin} onPositionChange={setPin} />
      </div>
      <Button className="w-full" onClick={handleSelect} disabled={isAlreadySelected}>
        {t('photoBatch.useThisLocation')}
      </Button>
    </div>
  )
}
