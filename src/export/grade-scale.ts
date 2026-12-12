/**
 * Ponthatár-táblázat a Válaszkulcs aljára.
 *
 * A tanár az exportáláskor bekapcsolhat egy százalékos értékelési skálát
 * (alapértelmezés szerint 0 / 40 / 50 / 60 / 80%), amelyből a dolgozat
 * összpontszáma alapján egész pontintervallumok számítódnak minden osztályzathoz.
 */

export type GradeThreshold = {
  label: string
  /** Minimális százalék (0–100) az adott osztályzat eléréséhez. */
  minPercent: number
}

export type GradeScaleConfig = {
  enabled: boolean
  bands: GradeThreshold[]
}

export type GradeScaleRow = {
  label: string
  minPercent: number
  maxPercent: number
  minPoints: number
  maxPoints: number
}

/** Alapértelmezett magyar 5-ös értékelési skála (40 / 50 / 60 / 80%). */
export const DEFAULT_GRADE_BANDS: readonly GradeThreshold[] = [
  { label: '1', minPercent: 0 },
  { label: '2', minPercent: 40 },
  { label: '3', minPercent: 50 },
  { label: '4', minPercent: 60 },
  { label: '5', minPercent: 80 },
]

export function defaultGradeScale(enabled = false): GradeScaleConfig {
  return {
    enabled,
    bands: DEFAULT_GRADE_BANDS.map((band) => ({ ...band })),
  }
}

export const DEFAULT_GRADE_SCALE: GradeScaleConfig = defaultGradeScale(false)

const clampInt = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Math.round(value)))

/**
 * Beolvasott vagy szerkesztett ponthatár-beállítás tisztítása:
 * - az első sáv mindig 0%-ról indul;
 * - a küszöbök szigorúan növekvők (0..100 között).
 */
export function normalizeGradeScale(value: unknown): GradeScaleConfig {
  if (!value || typeof value !== 'object') return defaultGradeScale(false)
  const raw = value as Partial<GradeScaleConfig>
  const enabled = raw.enabled === true
  const source = Array.isArray(raw.bands) && raw.bands.length === DEFAULT_GRADE_BANDS.length
    ? raw.bands
    : DEFAULT_GRADE_BANDS
  const bands: GradeThreshold[] = []
  for (let index = 0; index < DEFAULT_GRADE_BANDS.length; index += 1) {
    const fallback = DEFAULT_GRADE_BANDS[index]!
    const candidate = source[index] as Partial<GradeThreshold> | undefined
    const label = typeof candidate?.label === 'string' && candidate.label.trim()
      ? candidate.label.trim().slice(0, 24)
      : fallback.label
    if (index === 0) {
      bands.push({ label, minPercent: 0 })
      continue
    }
    const previous = bands[index - 1]!.minPercent
    const rawPercent = typeof candidate?.minPercent === 'number' && Number.isFinite(candidate.minPercent)
      ? candidate.minPercent
      : fallback.minPercent
    const minPercent = clampInt(rawPercent, previous, 100)
    bands.push({ label, minPercent })
  }
  return { enabled, bands }
}

/**
 * Pontszám-intervallumok kiszámítása adott összpontszámhoz.
 * Minden egész pontszám (0..totalPoints) pontosan egy sávba esik:
 * a diák akkor kapja az adott jegyet, ha `(p / totalPoints) * 100 >= minPercent`.
 */
export function computeGradeRows(
  totalPoints: number,
  bands: readonly GradeThreshold[] = DEFAULT_GRADE_BANDS,
): GradeScaleRow[] {
  if (!Number.isFinite(totalPoints) || totalPoints <= 0 || bands.length === 0) return []
  const normalized = bands.map((band, index) => ({
    label: band.label,
    minPercent: index === 0 ? 0 : clampInt(band.minPercent, 0, 100),
  }))
  const minPointsAt = normalized.map((band, index) =>
    index === 0 ? 0 : Math.ceil((totalPoints * band.minPercent - 1e-9) / 100),
  )
  return normalized.map((band, index) => {
    const next = normalized[index + 1]
    const maxPercent = next ? Math.max(band.minPercent, next.minPercent - 1) : 100
    const minPoints = Math.min(totalPoints, minPointsAt[index]!)
    const maxPoints = next ? Math.min(totalPoints, minPointsAt[index + 1]! - 1) : totalPoints
    return {
      label: band.label,
      minPercent: band.minPercent,
      maxPercent,
      minPoints,
      maxPoints,
    }
  })
}

export function formatPercentRange(row: Pick<GradeScaleRow, 'minPercent' | 'maxPercent'>): string {
  return row.minPercent >= row.maxPercent
    ? `${row.minPercent}%`
    : `${row.minPercent}–${row.maxPercent}%`
}

export function formatPointsRange(row: Pick<GradeScaleRow, 'minPoints' | 'maxPoints'>): string {
  if (row.minPoints > row.maxPoints) return '—'
  if (row.minPoints === row.maxPoints) return String(row.minPoints)
  return `${row.minPoints}–${row.maxPoints}`
}
