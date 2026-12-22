import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { CATEGORY_NAME_TO_ID } from '../utils/codeConstants'
import { PHOTO_BATCH } from '../utils/constants'
import type { CommonValues } from '../utils/photoDraft'
import { KeywordSection, type KeywordTag } from './KeywordSection'
import { CategoryTiles, DeviceTypeTiles, WeatherTiles } from './PhotoOptionTiles'
import { Button } from './ui/button'
import { Label } from './ui/label'

const NO_VALUES: CommonValues = { category: null, weather: null, deviceType: null, keywordIds: [] }

interface PhotoBulkInputProps {
  allTags: KeywordTag[]
  /** 機材種別の欄を出すか。すべての写真に入っている段階では、当てはめても何も変わらないので出さない */
  isDeviceTypeShown: boolean
  isDisabled: boolean
  /** スクロールで選択を取り消すときに、元に戻す処理を覚えておく（useTapUndo） */
  rememberUndo: (undo: () => void) => void
  onApply: (values: CommonValues) => void
}

/** Spec#162 3.2: 選んだ項目を、一覧の写真すべてに当てはめる欄 */
export function PhotoBulkInput({
  allTags,
  isDeviceTypeShown,
  isDisabled,
  rememberUndo,
  onApply,
}: Readonly<PhotoBulkInputProps>) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [values, setValues] = useState(NO_VALUES)
  const isExpanded = isOpen && !isDisabled
  const isEmpty =
    values.category === null &&
    values.weather === null &&
    values.deviceType === null &&
    values.keywordIds.length === 0

  /** 選んでいるものをもう一度押したら、選択を外す */
  const toggle = <K extends 'category' | 'weather' | 'deviceType'>(key: K, value: CommonValues[K]) => {
    rememberUndo(() => setValues(values))
    setValues({ ...values, [key]: values[key] === value ? null : value })
  }

  const handleApply = () => {
    onApply(values)
    setValues(NO_VALUES)
    setIsOpen(false)
  }

  return (
    <section className="rounded-lg border border-gray-200">
      <button
        type="button"
        className="flex w-full items-center justify-between p-3 text-sm font-medium disabled:opacity-50"
        aria-expanded={isExpanded}
        disabled={isDisabled}
        onClick={() => setIsOpen(!isOpen)}
      >
        {t('photoBatch.bulkInput')}
        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      {isExpanded && (
        <div className="space-y-6 border-t border-gray-200 p-3">
          <div className="space-y-3">
            <Label className="text-base">{t('filter.genre')}</Label>
            <CategoryTiles value={values.category} onSelect={(category) => toggle('category', category)} />
          </div>
          <div className="space-y-3">
            <Label className="text-base">{t('keyword.sectionLabel')}</Label>
            <KeywordSection
              allTags={allTags}
              selectedCategoryCodes={values.category === null ? [] : [CATEGORY_NAME_TO_ID[values.category]]}
              selectedTagIds={values.keywordIds}
              onSelectionChange={(keywordIds) => setValues({ ...values, keywordIds })}
              maxSelections={PHOTO_BATCH.MAX_KEYWORDS}
              isSearchBoxVisible={false}
            />
          </div>
          {isDeviceTypeShown && (
            <div className="space-y-3">
              <Label className="text-base">{t('filter.deviceType')}</Label>
              <DeviceTypeTiles value={values.deviceType} onSelect={(type) => toggle('deviceType', type)} />
            </div>
          )}
          <div className="space-y-3">
            <Label className="text-base">{t('photo.weatherLabel')}</Label>
            <WeatherTiles value={values.weather} onSelect={(weather) => toggle('weather', weather)} />
          </div>
          <Button className="w-full" onClick={handleApply} disabled={isEmpty}>
            {t('photoBatch.applyToAll')}
          </Button>
        </div>
      )}
    </section>
  )
}
