// A dolgozat vázlata: a megnyitott dolgozat kérdései nyomtatási sorrendben,
// részek alá rendezve — kérdésenként egy tétellel (a párosítónál tételsorral).
// A sorszámozás megegyezik az export-plan.ts számozásával.

import {
  promptsOf,
  questionsInSection,
  sectionsOf,
  type Arrangement,
  type Exam,
  type ExamSection,
  type Question,
} from './exam'

export type OutlineEntry = {
  question: Question
  /** A kérdés kezdősorszáma a dolgozaton. */
  number: number
  /** Hány sorszámot foglal el (egy, vagy párosítónál tételenként egy). */
  span: number
  /** Megjelenített sorszám: pl. `4` vagy párosítónál `4–7`. */
  numberLabel: string
}

export type OutlineSection = {
  section: ExamSection
  entries: OutlineEntry[]
}

function numbersTakenBy(question: Question): number {
  return question.type === 'matching' ? Math.max(1, promptsOf(question).length) : 1
}

export function outlineOf(exam: Exam, arrangement: Arrangement): OutlineSection[] {
  let number = 1
  return sectionsOf(exam).map((section) => ({
    section,
    entries: questionsInSection(exam, arrangement, section.id).map((question) => {
      const span = numbersTakenBy(question)
      const entry: OutlineEntry = {
        question,
        number,
        span,
        numberLabel: span > 1 ? `${number}–${number + span - 1}` : String(number),
      }
      number += span
      return entry
    }),
  }))
}
