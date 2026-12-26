import type { KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  categoryNameI18nKey,
  DEVICE_TYPE_COMPACT,
  DEVICE_TYPE_I18N_KEYS,
  DEVICE_TYPE_MIRRORLESS,
  DEVICE_TYPE_OTHER,
  DEVICE_TYPE_SLR,
  DEVICE_TYPE_SMARTPHONE,
  WEATHER_I18N_KEYS,
  WEATHER_LABELS,
  WEATHER_OPTIONS,
} from '../utils/codeConstants'
import { PHOTO_CATEGORIES } from '../utils/constants'
import { CategoryIcon } from './CategoryIcon'
import { WeatherIcons } from './FilterIcons'
import { Checkbox } from './ui/checkbox'
import { Label } from './ui/label'

/**
 * 投稿画面の、カテゴリー・天気・機材種別の選択肢。
 * 押した選択肢を onSelect で伝えるだけで、選び直し・取り消しの決まりは使う側で決める。
 */

/**
 * Spec#67: 機材種別は、投稿数の多い順に並べる。
 * Spec#165: 「フィルム」は、フィルムの写真に対応するまで出さない（スキャンした画像には、撮影日時がないため）
 */
const DEVICE_TYPES = [
  DEVICE_TYPE_SMARTPHONE,
  DEVICE_TYPE_MIRRORLESS,
  DEVICE_TYPE_SLR,
  DEVICE_TYPE_COMPACT,
  DEVICE_TYPE_OTHER,
] as const

const SELECT_KEYS = ['Enter', ' ']

interface OptionTilesProps<T> {
  value: T | null
  onSelect: (value: T) => void
}

export function CategoryTiles({ value, onSelect }: Readonly<OptionTilesProps<string>>) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      {PHOTO_CATEGORIES.map((category) => (
        <OptionTile
          key={category}
          label={t(categoryNameI18nKey(category))}
          isSelected={value === category}
          onSelect={() => onSelect(category)}
        >
          <Checkbox
            checked={value === category}
            aria-label={t(categoryNameI18nKey(category))}
            tabIndex={-1}
            style={{ pointerEvents: 'none' }}
          />
          <CategoryIcon category={category} className="h-5 w-5 shrink-0" />
        </OptionTile>
      ))}
    </div>
  )
}

export function WeatherTiles({ value, onSelect }: Readonly<OptionTilesProps<number>>) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-4 gap-3">
      {WEATHER_OPTIONS.map((option) => {
        const Icon = WeatherIcons[WEATHER_LABELS[option.value]]
        return (
          <OptionTile
            key={option.value}
            label={t(WEATHER_I18N_KEYS[option.value])}
            isSelected={value === option.value}
            onSelect={() => onSelect(option.value)}
            isCentered
          >
            {Icon && <Icon className="h-5 w-5 shrink-0" />}
          </OptionTile>
        )
      })}
    </div>
  )
}

export function DeviceTypeTiles({ value, onSelect }: Readonly<OptionTilesProps<number>>) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      {DEVICE_TYPES.map((deviceType) => (
        <OptionTile
          key={deviceType}
          label={t(DEVICE_TYPE_I18N_KEYS[deviceType])}
          isSelected={value === deviceType}
          onSelect={() => onSelect(deviceType)}
          isCentered
        />
      ))}
    </div>
  )
}

interface OptionTileProps {
  label: string
  isSelected: boolean
  onSelect: () => void
  isCentered?: boolean
  /** 名前の左に出すアイコンなど */
  children?: ReactNode
}

function OptionTile({ label, isSelected, onSelect, isCentered = false, children }: Readonly<OptionTileProps>) {
  // スマホでは、指を置いた時点で選ぶ。スクロールしようとして触れただけのときは、useTapUndo で取り消す
  const handlePointerDown = (event: PointerEvent) => {
    event.preventDefault()
    onSelect()
  }
  const handleKeyDown = (event: KeyboardEvent) => {
    if (!SELECT_KEYS.includes(event.key)) return
    event.preventDefault()
    onSelect()
  }
  const colors = isSelected
    ? 'bg-primary text-primary-foreground border-primary'
    : 'border-gray-200 hover:border-gray-300'

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={isSelected}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      className={`flex cursor-pointer touch-manipulation select-none items-center gap-2 rounded-lg border p-3 transition-colors ${
        isCentered ? 'justify-center' : ''
      } ${colors}`}
    >
      {children}
      <Label className="cursor-pointer">{label}</Label>
    </div>
  )
}
