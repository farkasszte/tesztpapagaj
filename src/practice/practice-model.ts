import type { Question as BankQuestion } from '../exam/exam'
import { answerIsRight } from '../game/classic/engine'
import { playableQuestions, type PlayableWords } from '../game/projection'
import type { Question as GameQuestion } from '../game/types'

export type PracticeQuestionKind = 'single' | 'multi' | 'order' | 'match' | 'text'

export type PracticeDeck = {
  items: GameQuestion[]
  words: Map<string, PlayableWords>
  skipped: number
}

/**
 * A gyakorló pakli összeállítása a bankból: ugyanazokkal a szabályokkal, mint a
 * Klasszikus kvíz (egyszeres/többes feleletválasztós, igaz/hamis, sorrendezés,
 * párosítás, kiegészítés, rövid válasz). Csak a többrészes (multipart) és az
 * egyébként játszhatatlan kérdések maradnak ki.
 */
export function buildPracticeDeck(
  bankQuestions: readonly BankQuestion[],
  options: { shuffleAnswers?: boolean } = {},
): PracticeDeck {
  const playable = playableQuestions(bankQuestions, {
    classic: true,
    shuffleAnswers: options.shuffleAnswers ?? true,
  })
  const items = playable.questions.filter(
    (question) =>
      question.choices.length > 0 ||
      (question.accepted?.length ?? 0) > 0 ||
      (question.blanks?.length ?? 0) > 0,
  )
  const skipped = playable.questions.length - items.length + playable.skipped.length
  return { items, words: playable.words, skipped }
}

export function practiceQuestionKind(question: GameQuestion): PracticeQuestionKind {
  if (question.blanks || question.accepted) return 'text'
  if (question.matches && question.prompts) return 'match'
  if (question.correctOrder) return 'order'
  if ((question.correctChoices?.length ?? 0) > 1) return 'multi'
  return 'single'
}

export function judgePracticeAnswer(
  question: GameQuestion,
  answer: { choices?: readonly number[]; texts?: readonly string[] },
): boolean {
  return answerIsRight(question, answer.choices ?? [], answer.texts ?? [])
}

/** A helyes megoldás emberi olvasásra szánt összefoglalója (hibalistához, visszajelzéshez). */
export function formatExpectedAnswer(question: GameQuestion): string {
  const kind = practiceQuestionKind(question)
  if (kind === 'match' && question.prompts && question.matches) {
    return question.prompts
      .map((prompt, index) => `${prompt} → ${question.choices[question.matches![index]!] ?? ''}`)
      .join(' · ')
  }
  if (kind === 'order' && question.correctOrder) {
    return question.correctOrder.map((index) => question.choices[index] ?? '').join(' → ')
  }
  if (kind === 'text') {
    return question.blanks ? question.blanks.join(' · ') : (question.accepted?.[0] ?? '')
  }
  return (question.correctChoices ?? [question.correct])
    .map((index) => question.choices[index] ?? '')
    .join(' / ')
}
