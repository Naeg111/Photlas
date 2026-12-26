import { useTranslation } from 'react-i18next'
import type { ClockOption, ClockQuestion } from '../../native/photoMatching'
import { formatUtcOffset } from '../../utils/formatUtcOffset'
import type { PhotoDraft } from '../../utils/photoDraft'
import { Button } from '../ui/button'

interface ClockQuestionViewProps {
  question: ClockQuestion
  /** 質問の対象の写真（同じカメラ・同じ日） */
  photos: PhotoDraft[]
  isDisabled: boolean
  onSelect: (option: ClockOption) => void
}

/** Spec#165（3.3.3）: カメラの時計を、どの時刻に合わせていたかを選んでもらう */
export function ClockQuestionView({ question, photos, isDisabled, onSelect }: Readonly<ClockQuestionViewProps>) {
  const { t, i18n } = useTranslation()
  const [photo] = photos

  return (
    <section className="space-y-3">
      <div className="text-sm">
        <p className="font-medium">{photo?.exif.cameraBody ?? t('photoMatch.clock.unknownCamera')}</p>
        {photo && (
          <p className="text-gray-500">
            {t('photoMatch.clock.photos', {
              date: formatDay(photo.exif.takenAt, i18n.language),
              count: question.photoIds.length,
            })}
          </p>
        )}
      </div>
      <div className="space-y-2">
        {question.options.map((option) => (
          <Button
            key={option.id}
            variant="outline"
            className={`h-auto w-full flex-col items-start whitespace-normal py-3 text-left ${
              option.isSelected ? 'border-2 border-primary' : ''
            }`}
            aria-pressed={option.isSelected}
            disabled={isDisabled}
            onClick={() => onSelect(option)}
          >
            <ClockName option={option} />
            <span className="text-xs text-gray-500">
              {t('photoMatch.clock.photoCount', { count: option.photoCount })}
            </span>
          </Button>
        ))}
      </div>
    </section>
  )
}

/** 例:「日本時間（UTC+9）」 */
function ClockName({ option }: Readonly<{ option: ClockOption }>) {
  const { t } = useTranslation()
  const { placeName, season } = option
  const offset = formatUtcOffset(option.offsetMinutes)
  if (!placeName) return <span>{offset}</span>
  if (!season) return <span>{t('photoMatch.clock.option', { place: placeName, offset })}</span>
  return (
    <span>
      {t('photoMatch.clock.optionWithSeason', { place: placeName, season: t(`photoMatch.clock.${season}`), offset })}
    </span>
  )
}

/** カメラの時計での日付（例:「12月29日」） */
function formatDay(takenAt: string, language: string): string {
  return new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric' }).format(new Date(takenAt))
}
