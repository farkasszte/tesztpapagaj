import type { Question as BankQuestion } from '../exam/exam'
import { choiceIsCorrect, choiceNodesOf, plainTextOf, stemNodesOf } from '../editor/question-doc'
import type { QuestionStats } from './question-stats'
import { rightPercent } from './question-stats'
import type { GameResult } from './results'

export const WEAK_THRESHOLD_PERCENT = 50
export const MIN_ASKED_FOR_WEAK = 3

export type DistractorStat = {
  label: string
  text: string
  count: number
  percent: number
  correct: boolean
}

export type QuestionDiagnostic = {
  id: string
  number: number
  preview: string
  asked: number
  right: number
  percent: number | null
  updatedAt: number
  gameCount: number
  weak: boolean
  distractors: DistractorStat[]
}

export type BankDiagnosticSummary = {
  rows: QuestionDiagnostic[]
  measuredCount: number
  weakCount: number
  averagePercent: number | null
}

export type OverallQuestionDiagnostic = {
  id: string
  prompt: string
  asked: number
  right: number
  percent: number | null
  gameCount: number
  lastTitle: string
  lastEndedAt: number
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

function questionPreview(question: BankQuestion): string {
  const text = stemNodesOf(question.doc).map(plainTextOf).join(' ').replace(/\s+/g, ' ').trim()
  return text || '—'
}

export function isWeakStat(asked: number, percent: number | null): boolean {
  return percent !== null && asked >= MIN_ASKED_FOR_WEAK && percent < WEAK_THRESHOLD_PERCENT
}

/** Egy bank kérdéseinek diagnosztikai összefoglalója (statisztika + lejátszott játékok). */
export function buildBankDiagnostics(
  questions: readonly BankQuestion[],
  stats: QuestionStats,
  results: readonly GameResult[],
): BankDiagnosticSummary {
  const gamesByQuestion = new Map<string, number>()
  for (const result of results) {
    const seen = new Set<string>()
    for (const question of result.questions) {
      if (seen.has(question.id)) continue
      seen.add(question.id)
      gamesByQuestion.set(question.id, (gamesByQuestion.get(question.id) ?? 0) + 1)
    }
  }

  const rows: QuestionDiagnostic[] = questions.map((question, index) => {
    const stat = stats[question.id]
    const asked = stat?.asked ?? 0
    const right = stat?.right ?? 0
    const percent = rightPercent(stat)
    const choiceNodes =
      question.type === 'multiple-choice' ||
      question.type === 'multiple-answer' ||
      question.type === 'true-false'
        ? choiceNodesOf(question.doc)
        : []
    const counts = stat?.choiceCounts ?? []
    const totalChoicePicks = counts.reduce((sum, count) => sum + count, 0)
    const distractors: DistractorStat[] =
      choiceNodes.length > 0 && totalChoicePicks > 0
        ? choiceNodes.map((node, choiceIndex) => {
            const count = counts[choiceIndex] ?? 0
            return {
              label: LETTERS[choiceIndex] ?? String(choiceIndex + 1),
              text: plainTextOf(node).replace(/\s+/g, ' ').trim() || '—',
              count,
              percent: Math.round((count / totalChoicePicks) * 100),
              correct: choiceIsCorrect(node),
            }
          })
        : []

    return {
      id: question.id,
      number: index + 1,
      preview: questionPreview(question),
      asked,
      right,
      percent,
      updatedAt: stat?.updatedAt ?? 0,
      gameCount: gamesByQuestion.get(question.id) ?? 0,
      weak: isWeakStat(asked, percent),
      distractors,
    }
  })

  const measured = rows.filter((row) => row.percent !== null)
  const totalAsked = measured.reduce((sum, row) => sum + row.asked, 0)
  const totalRight = measured.reduce((sum, row) => sum + row.right, 0)
  return {
    rows,
    measuredCount: measured.length,
    weakCount: rows.filter((row) => row.weak).length,
    averagePercent: totalAsked > 0 ? Math.round((totalRight / totalAsked) * 100) : null,
  }
}

export function weakQuestionIds(
  questions: readonly BankQuestion[],
  stats: QuestionStats,
): string[] {
  return questions
    .filter((question) => {
      const stat = stats[question.id]
      return isWeakStat(stat?.asked ?? 0, rightPercent(stat))
    })
    .map((question) => question.id)
}

/** Összesített kérdésstatisztika a mentett játék- és házifeladat-eredményekből. */
export function buildOverallDiagnostics(results: readonly GameResult[]): OverallQuestionDiagnostic[] {
  const byId = new Map<string, OverallQuestionDiagnostic>()
  const sorted = [...results].sort((a, b) => b.endedAt - a.endedAt)
  for (const result of sorted) {
    const seen = new Set<string>()
    for (const question of result.questions) {
      const existing = byId.get(question.id)
      if (!existing) {
        seen.add(question.id)
        byId.set(question.id, {
          id: question.id,
          prompt: question.prompt,
          asked: question.answered,
          right: question.correct,
          percent: question.answered > 0 ? Math.round((question.correct / question.answered) * 100) : null,
          gameCount: 1,
          lastTitle: result.title,
          lastEndedAt: result.endedAt,
        })
        continue
      }
      existing.asked += question.answered
      existing.right += question.correct
      existing.percent = existing.asked > 0 ? Math.round((existing.right / existing.asked) * 100) : null
      if (!seen.has(question.id)) {
        seen.add(question.id)
        existing.gameCount += 1
      }
    }
  }
  return [...byId.values()].sort((a, b) => {
    if (a.percent === null && b.percent === null) return b.asked - a.asked
    if (a.percent === null) return 1
    if (b.percent === null) return -1
    return a.percent - b.percent || b.asked - a.asked
  })
}
