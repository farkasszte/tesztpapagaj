import { useState } from 'react'
import { answerWasRight } from './classic/misses'
import type { ClassicAnswer } from './classic/types'
import type { Question } from './types'

/**
 * Kérdés-szintű tapasztalat: hányszor kérdeztük, hányszor találta el az
 * osztály, és kártyás kérdéseknél melyik bankbeli válaszopciót hányan
 * választották (distraktor-diagnosztika).
 *
 * A játék a tanár gépén fut, tehát a mérés is ott marad: a böngésző tárolójában,
 * kérdés-azonosító szerint, név nélkül.
 */

export type QuestionStat = {
  asked: number
  right: number
  updatedAt: number
  /** Bankbeli (eredeti sorrendű) válaszopciók választási darabszámai. */
  choiceCounts?: number[]
}
export type QuestionStats = Record<string, QuestionStat>

const KEY = 'tesztpapagaj:question-stats'
/** Ennyi kérdés tárolt adata fér el; a legrégebben frissültek esnek ki. */
const LIMIT = 4000

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function loadQuestionStats(): QuestionStats {
  try {
    const raw = storage()?.getItem(KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const stats: QuestionStats = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = value as Partial<QuestionStat>
      if (typeof entry?.asked === 'number' && typeof entry?.right === 'number') {
        const choiceCounts = Array.isArray(entry.choiceCounts)
          ? entry.choiceCounts.map((count) => (typeof count === 'number' && count >= 0 ? count : 0))
          : undefined
        stats[id] = {
          asked: entry.asked,
          right: entry.right,
          updatedAt: entry.updatedAt ?? 0,
          ...(choiceCounts ? { choiceCounts } : {}),
        }
      }
    }
    return stats
  } catch {
    return {}
  }
}

function save(stats: QuestionStats): void {
  try {
    const entries = Object.entries(stats)
    if (entries.length > LIMIT) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      stats = Object.fromEntries(entries.slice(0, LIMIT))
    }
    storage()?.setItem(KEY, JSON.stringify(stats))
  } catch {
    // A tárhely tele lehet: a játék ilyenkor is folytatódik, csak nem mér.
  }
}

function mergeChoiceCounts(
  previous: readonly number[] | undefined,
  added: readonly number[] | undefined,
): number[] | undefined {
  if (!added || added.length === 0) return previous ? [...previous] : undefined
  const length = Math.max(previous?.length ?? 0, added.length)
  return Array.from({ length }, (_, index) => (previous?.[index] ?? 0) + (added[index] ?? 0))
}

/**
 * Egy kérdés kimenetele: hányan válaszoltak, közülük hányan találták el,
 * valamint opcionálisan a bankbeli sorrendű választási eloszlás.
 */
export function recordQuestionResult(
  questionId: string,
  asked: number,
  right: number,
  choiceCounts?: readonly number[],
): void {
  if (!questionId || asked <= 0) return
  const stats = loadQuestionStats()
  const previous = stats[questionId] ?? { asked: 0, right: 0, updatedAt: 0 }
  const mergedCounts = mergeChoiceCounts(previous.choiceCounts, choiceCounts)
  stats[questionId] = {
    asked: previous.asked + asked,
    right: previous.right + Math.max(0, Math.min(right, asked)),
    updatedAt: Date.now(),
    ...(mergedCounts ? { choiceCounts: mergedCounts } : {}),
  }
  save(stats)
}

/** A megoszlásból: hányan válaszoltak, és hányan a helyes választ. */
export function recordRevealCounts(
  questionId: string,
  counts: readonly number[] | null,
  correct: number | null,
  authoredOrder?: readonly number[],
): void {
  if (!counts || correct === null) return
  const asked = counts.reduce((sum, value) => sum + value, 0)
  const originalCounts = Array.from({ length: counts.length }, () => 0)
  counts.forEach((count, displayedIndex) => {
    const target = authoredOrder?.[displayedIndex] ?? displayedIndex
    if (target >= 0 && target < originalCounts.length) originalCounts[target] += count
  })
  recordQuestionResult(questionId, asked, counts[correct] ?? 0, originalCounts)
}

/**
 * Egy teljes kvízkör rögzítése a válaszokból (`answerWasRight` alapján).
 * Minden típust kezel (több helyes, sorrendezés, párosítás, kiegészítés, rövid
 * válasz is), és feleletválasztós/I-H kérdéseknél a distraktor-számokat az
 * eredeti bankbeli válaszsorrendbe visszafejtve menti.
 */
export function recordClassicRound(
  question: Question,
  answers: readonly ClassicAnswer[],
  authoredOrder?: readonly number[],
): void {
  if (!question.id || answers.length === 0) return
  const asked = answers.length
  const right = answers.filter((answer) => answerWasRight(question, answer)).length
  const tracksChoices =
    question.choices.length > 0 &&
    !question.correctOrder &&
    !question.matches &&
    !question.blanks &&
    !question.accepted
  if (!tracksChoices) {
    recordQuestionResult(question.id, asked, right)
    return
  }
  const counts = Array.from({ length: question.choices.length }, () => 0)
  for (const answer of answers) {
    const picked = answer.choices ?? (answer.choice >= 0 ? [answer.choice] : [])
    for (const displayedIndex of picked) {
      const target = authoredOrder?.[displayedIndex] ?? displayedIndex
      if (target >= 0 && target < counts.length) counts[target] += 1
    }
  }
  recordQuestionResult(question.id, asked, right, counts)
}

/** Az eltalálási arány százalékban, vagy null, ha még nincs adat. */
export function rightPercent(stat: QuestionStat | undefined): number | null {
  if (!stat || stat.asked <= 0) return null
  return Math.round((stat.right / stat.asked) * 100)
}

/** A statisztika betöltése egy felülethez (a bank listája ezt használja). */
export function useQuestionStats(): QuestionStats {
  const [stats] = useState<QuestionStats>(() => loadQuestionStats())
  return stats
}
