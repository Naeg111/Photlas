import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera } from 'lucide-react'
import { useTapUndo } from '../hooks/useTapUndo'
import { CATEGORY_NAME_TO_ID } from '../utils/codeConstants'
import { PHOTO_BATCH } from '../utils/constants'
import { formatShotAt } from '../utils/formatShotAt'
import {
  getTakenAt,
  isLocationFromExif,
  isTooFarFromOrigin,
  type PhotoDraft,
  type PhotoDraftEdit,
} from '../utils/photoDraft'
import { AiMark } from './AiMark'
import { DialogScrollArea } from './DialogScrollArea'
import { KeywordSection, type KeywordTag } from './KeywordSection'
import { PhotoCropEditor } from './PhotoCropEditor'
import { PhotoLocationPicker } from './PhotoLocationPicker'
import { CategoryTiles, DeviceTypeTiles, WeatherTiles } from './PhotoOptionTiles'
import { PlaceNameField } from './PlaceNameField'
import { Label } from './ui/label'

interface PhotoDraftEditorProps {
  draft: PhotoDraft
  allTags: KeywordTag[]
  onEdit: (edit: PhotoDraftEdit) => void
  /** 選択を取り消すときに、写真を選ぶ前の状態に戻す */
  onRestore: (draft: PhotoDraft) => void
}

/** Spec#162 3.2: 1枚分の編集画面。直した値は、すぐに写真に入る（保存のボタンはない） */
export function PhotoDraftEditor({ draft, allTags, onEdit, onRestore }: Readonly<PhotoDraftEditorProps>) {
  const { t } = useTranslation()
  const { rememberUndo, scrollHandlers } = useTapUndo()
  const { category, weather, deviceType, aiFilled } = draft

  const handleSelect = (edit: PhotoDraftEdit) => {
    rememberUndo(() => onRestore(draft))
    onEdit(edit)
  }

  return (
    <DialogScrollArea data-testid="photo-editor" {...scrollHandlers}>
      <div className="space-y-6">
        <PhotoCropEditor file={draft.file} crop={draft.crop} onChange={(crop) => onEdit({ crop })} />
        <Field label={t('photo.cameraInfo')} icon={<Camera className="h-4 w-4" />}>
          <PhotoExifInfo draft={draft} />
        </Field>
        <Field label={t('photo.locationRequired')}>
          <LocationHints draft={draft} />
          <PhotoLocationPicker position={draft.position} onSelect={(position) => onEdit({ position })} />
        </Field>
        <PlaceNameField
          value={draft.placeName}
          position={draft.position}
          onChange={(placeName) => onEdit({ placeName })}
        />
        <Field label={t('photo.categoryRequired')} isAiFilled={aiFilled.category}>
          <CategoryTiles
            value={category}
            onSelect={(next) => next !== category && handleSelect({ category: next })}
          />
        </Field>
        <Field label={t('keyword.sectionLabel')} isAiFilled={aiFilled.keywords}>
          <KeywordSection
            allTags={allTags}
            selectedCategoryCodes={category === null ? [] : [CATEGORY_NAME_TO_ID[category]]}
            selectedTagIds={draft.keywords.map((keyword) => keyword.tagId)}
            onSelectionChange={(keywordIds) => onEdit({ keywordIds })}
            maxSelections={PHOTO_BATCH.MAX_KEYWORDS}
            isSearchBoxVisible={false}
          />
        </Field>
        <Field label={t('photo.deviceTypeRequired')} icon={<Camera className="h-4 w-4" />}>
          <DeviceTypeTiles
            value={deviceType}
            onSelect={(next) => next !== deviceType && handleSelect({ deviceType: next })}
          />
        </Field>
        <Field label={t('photo.weatherLabel')} isAiFilled={aiFilled.weather}>
          {/* 天気は任意なので、選んでいるものをもう一度押すと消せる */}
          <WeatherTiles
            value={weather}
            onSelect={(next) => handleSelect({ weather: next === weather ? null : next })}
          />
        </Field>
      </div>
    </DialogScrollArea>
  )
}

interface FieldProps {
  label: string
  icon?: ReactNode
  isAiFilled?: boolean
  children: ReactNode
}

function Field({ label, icon, isAiFilled = false, children }: Readonly<FieldProps>) {
  return (
    <div className="space-y-3">
      <Label className="flex items-center gap-2 text-base">
        {icon}
        {label}
        {isAiFilled && <AiMark />}
      </Label>
      {children}
    </div>
  )
}

function LocationHints({ draft }: Readonly<{ draft: PhotoDraft }>) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1 text-sm text-gray-500">
      <p>{t('photo.locationInstruction')}</p>
      <p>{t(getLocationHintKey(draft))}</p>
      {draft.position === null && <p className="text-red-600">{t('photoBatch.notice.location')}</p>}
      {isTooFarFromOrigin(draft) && (
        <p className="text-red-600">{t(draft.match ? 'photoMatch.tooFar' : 'photo.gpsTooFarError')}</p>
      )}
    </div>
  )
}

function getLocationHintKey(draft: PhotoDraft): string {
  if (draft.match) return 'photoMatch.locationHint'
  return isLocationFromExif(draft) ? 'photo.gpsLocationHint' : 'photo.locationAutoHint'
}

/** 写真から読み取った情報。撮影日時はあとから直せないので、カメラの時計の狂いに投稿の前に気づけるように見せる（Spec#161） */
function PhotoExifInfo({ draft }: Readonly<{ draft: PhotoDraft }>) {
  const { t, i18n } = useTranslation()
  const { exif } = draft
  const hasResolution = exif.imageWidth != null && exif.imageHeight != null
  const items: [label: string, value: string | false | undefined][] = [
    [t('photo.takenAt'), formatShotAt(getTakenAt(draft), i18n.language)],
    [t('photo.camera'), exif.cameraBody],
    [t('photo.lens'), exif.cameraLens],
    [t('photo.focalLength'), exif.focalLength35mm != null && `${exif.focalLength35mm}mm`],
    [t('photo.aperture'), exif.fValue],
    [t('photo.shutterSpeed'), exif.shutterSpeed],
    [t('photo.iso'), exif.iso != null && `ISO ${exif.iso}`],
    [t('photo.resolution'), hasResolution && `${exif.imageWidth} x ${exif.imageHeight}`],
  ]
  return (
    <dl className="grid grid-cols-2 gap-3 rounded-lg bg-gray-50 p-4 text-sm md:grid-cols-3">
      {items
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt className="text-gray-500">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
    </dl>
  )
}
