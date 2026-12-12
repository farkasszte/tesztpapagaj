import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_GRADE_BANDS,
  computeGradeRows,
  defaultGradeScale,
  formatPercentRange,
  formatPointsRange,
  normalizeGradeScale,
} from './grade-scale'

describe('grade scale', () => {
  test('uses 40/50/60/80 defaults', () => {
    expect(DEFAULT_GRADE_BANDS.map((band) => band.minPercent)).toEqual([0, 40, 50, 60, 80])
    expect(defaultGradeScale().enabled).toBe(false)
  })

  test('computes gap-free integer point intervals for 100 and 25 points', () => {
    const hundred = computeGradeRows(100)
    expect(hundred.map(formatPercentRange)).toEqual(['0–39%', '40–49%', '50–59%', '60–79%', '80–100%'])
    expect(hundred.map(formatPointsRange)).toEqual(['0–39', '40–49', '50–59', '60–79', '80–100'])

    const twentyFive = computeGradeRows(25)
    expect(twentyFive.map(formatPointsRange)).toEqual(['0–9', '10–12', '13–14', '15–19', '20–25'])
  })

  test('handles tiny totals where adjacent thresholds collapse to one integer', () => {
    const rows = computeGradeRows(3)
    expect(rows.map(formatPointsRange)).toEqual(['0–1', '—', '—', '2', '3'])
    expect(computeGradeRows(0)).toEqual([])
  })

  test('normalizes stored configs and enforces ascending bounds', () => {
    const clean = normalizeGradeScale({
      enabled: true,
      bands: [
        { label: 'Elégtelen', minPercent: 10 },
        { label: 'Elégséges', minPercent: 35 },
        { label: 'Közepes', minPercent: 30 },
        { label: 'Jó', minPercent: 75 },
        { label: 'Jeles', minPercent: 120 },
      ],
    })
    expect(clean.enabled).toBe(true)
    expect(clean.bands).toEqual([
      { label: 'Elégtelen', minPercent: 0 },
      { label: 'Elégséges', minPercent: 35 },
      { label: 'Közepes', minPercent: 35 },
      { label: 'Jó', minPercent: 75 },
      { label: 'Jeles', minPercent: 100 },
    ])
  })
})
