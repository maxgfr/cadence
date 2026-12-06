import type { PresetSlug } from '../../core/presets/catalog.ts'
import { SCENES } from './scenes.ts'

export interface DrawingProps {
  slug: PresetSlug
  className: string | undefined
  /** Names the illustration; without one it is decoration beside the exercise's name. */
  label?: string | undefined
}

/** Local exercise artwork. The catalogue of image URLs loads only when a drawing is shown. */
export default function Drawing({ slug, className, label }: DrawingProps) {
  return <img className={className} src={SCENES[slug]} alt={label ?? ''} loading="lazy" decoding="async" />
}
