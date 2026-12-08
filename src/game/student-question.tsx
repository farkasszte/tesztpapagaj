import { useEffect, useState } from 'react'
import { StudentBlocks } from './student-blocks'
import { TINCTURES } from './parts'
import { choiceTone, rightLetters } from './student-tone'
import { acceptedAnswersOf, textIsRight } from './text-match'
import { useT } from '../i18n/index'
import type { RichQuestion } from './rich-text'

export type StudentQuestionData = {
  id: string
  number: number
  total: number
  prompt: string
  choices: string[]
  rich: RichQuestion | null
  remainingMs: number | null
  correct: number | null
  correctChoices: number[] | null
  multi: boolean
  ordered: boolean
  matching: boolean
  prompts: string[] | null
  matchAnswers: number[] | null
  correctOrder: number[] | null
  textEntry: boolean
  gaps: number
  rightBlanks: string[] | null
  accepted: string[] | null
  explanation: string | null
}

export type StudentAnswerState = {
  canAnswer: boolean
  answer: number | null
  answers: number[] | null
  right: boolean | null
}

/**
 * Kérdés- és válaszmegjelenítő diák-nézethez: támogatja az összes kvíztípust
 * (egyszeres/többes feleletválasztós, igaz/hamis, sorrendezés, párosítás,
 * kiegészítés, rövid válasz), visszaszámlálóval és felfedés utáni visszajelzéssel.
 */
export function StudentQuestionPanel({
  question,
  openQuestion,
  revealed,
  mine,
  sent,
  onAnswer,
}: {
  question: StudentQuestionData
  openQuestion: boolean
  revealed: boolean
  mine: StudentAnswerState | null
  sent: number[] | null
  onAnswer: (choices: number[], texts?: string[]) => void
}) {
  const t = useT()
  const [marked, setMarked] = useState<number[]>([])
  const [links, setLinks] = useState<(number | null)[]>([])
  const [active, setActive] = useState<number | null>(null)
  const [typed, setTyped] = useState<string[]>([])
  const [left, setLeft] = useState(0)

  const remaining = question.remainingMs
  useEffect(() => {
    setMarked([])
    setLinks([])
    setActive(null)
    setTyped([])
  }, [question.number])

  useEffect(() => {
    if (remaining === null) return
    setLeft(Math.ceil(remaining / 1000))
    const timer = setInterval(() => setLeft((value) => Math.max(0, value - 1)), 1000)
    return () => clearInterval(timer)
  }, [remaining])

  useEffect(() => {
    if (!openQuestion || sent !== null) return
    if (!question.multi && !question.ordered) return
    if (marked.length === 0 || left > 1) return
    onAnswer(marked)
  }, [left, marked, openQuestion, question.multi, question.ordered, sent, onAnswer])

  return (
    <section className="gq-stu-question">
      <div className="gq-stu-prompt">
        <StudentBlocks rich={question.rich?.prompt} plain={question.prompt} />
      </div>
      {openQuestion && question.remainingMs !== null ? (
        <p className="gq-stu-clock" aria-live="off">
          {left} {t('game.stage.seconds')}
        </p>
      ) : null}

      {question.matching && question.prompts ? (
        <div className="gq-stu-prompts">
          <p className="gq-hint">{t('game.student.matchHint')}</p>
          {question.prompts.map((prompt, index) => {
            const linked = links[index] ?? null
            const right = question.matchAnswers?.[index] ?? null
            return (
              <button
                key={index}
                type="button"
                className="gq-stu-prompt"
                data-active={active === index ? 'yes' : 'no'}
                data-right={right === null ? undefined : right === linked ? 'yes' : 'no'}
                onClick={() => setActive(index)}
              >
                <span className="gq-stu-prompt-text">{prompt}</span>
                <span className="gq-stu-prompt-link">
                  {linked === null ? '·' : ('ABCD'[linked] ?? linked + 1)}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}

      {question.textEntry ? (
        <div className="gq-stu-texts">
          <p className="gq-hint">
            {question.gaps > 1
              ? t('game.student.fillHint', { count: question.gaps })
              : t('game.student.writeHint')}
          </p>
          {Array.from({ length: question.gaps }, (_, index) => {
            const right = revealed ? (question.rightBlanks?.[index] ?? null) : null
            const value = typed[index] ?? ''
            const tone = right !== null
              ? !value
                ? undefined
                : textIsRight(value, acceptedAnswersOf(right))
                  ? 'correct'
                  : 'wrong'
              : revealed && mine?.right !== null && mine?.right !== undefined
                ? mine.right
                  ? 'correct'
                  : 'wrong'
                : undefined
            return (
              <label key={index} className="gq-stu-text" data-tone={tone}>
                {question.gaps > 1 ? (
                  <span className="gq-stu-text-gap">{index + 1}.</span>
                ) : null}
                <input
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={120}
                  value={value}
                  disabled={!openQuestion || mine?.canAnswer === false || sent !== null}
                  placeholder={t('game.student.writePlaceholder')}
                  onChange={(event) => {
                    const next = [...typed]
                    next[index] = event.target.value
                    setTyped(next)
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    const complete = Array.from({ length: question.gaps }, (_, i) =>
                      (typed[i] ?? '').trim(),
                    )
                    if (complete.every(Boolean)) onAnswer([], complete)
                  }}
                />
              </label>
            )
          })}
        </div>
      ) : null}

      <div
        className="gq-stu-choices"
        hidden={question.textEntry}
        data-marked={marked.length > 0 ? 'true' : 'false'}
      >
        {question.choices.map((choice, index) => {
          const mine_ = mine?.answers ?? (mine ? [mine.answer ?? -1] : [])
          const picked = (sent ?? []).includes(index) || marked.includes(index) || mine_.includes(index)
          const correctIndexes = revealed
            ? (question.correctChoices ?? (question.correct === null ? [] : [question.correct]))
            : null
          const tone = choiceTone({ index, correctIndexes, picked })
          const disabled = !openQuestion || mine?.canAnswer === false || sent !== null
          return (
            <button
              key={index}
              type="button"
              className="gq-stu-choice"
              data-tone={tone}
              style={{ ['--c' as string]: TINCTURES[index] ?? TINCTURES[0] }}
              disabled={disabled}
              onClick={() => {
                if (question.matching) {
                  const target = active ?? links.findIndex((linked) => linked === null)
                  if (target < 0) return
                  setLinks((current) => {
                    const next = [...current]
                    const taken = next.indexOf(index)
                    if (taken >= 0) next[taken] = null
                    next[target] = index
                    return next
                  })
                  setActive(null)
                  return
                }
                if (!question.multi && !question.ordered) {
                  onAnswer([index])
                  return
                }
                setMarked((current) =>
                  current.includes(index) ? current.filter((one) => one !== index) : [...current, index],
                )
              }}
            >
              <span className="gq-stu-letter" data-ticked={tone === 'picked' || tone === 'correct'}>
                {question.ordered && marked.includes(index)
                  ? marked.indexOf(index) + 1
                  : ('ABCD'[index] ?? index + 1)}
              </span>
              <span className="gq-stu-choice-words">
                <StudentBlocks rich={question.rich?.choices?.[index]} plain={choice} />
              </span>
            </button>
          )
        })}
      </div>

      {(question.multi || question.ordered || question.matching || question.textEntry) && openQuestion ? (
        <div className="gq-stu-confirm">
          <p className="gq-hint">
            {question.textEntry
              ? t('game.student.textSendHint')
              : question.matching
                ? t('game.student.matchSendHint')
                : question.ordered
                  ? t('game.student.orderHint')
                  : t('game.student.multiHint')}
          </p>
          <button
            type="button"
            className="primary-button"
            disabled={
              question.textEntry
                ? Array.from({ length: question.gaps }, (_, index) =>
                    (typed[index] ?? '').trim(),
                  ).some((text) => !text) || sent !== null
                : question.matching
                  ? links.length !== (question.prompts?.length ?? 0) ||
                    links.some((linked) => linked === null) ||
                    sent !== null
                  : marked.length === 0 || sent !== null
            }
            onClick={() =>
              onAnswer(
                question.matching ? links.map((linked) => linked ?? -1) : marked,
                question.textEntry
                  ? Array.from({ length: question.gaps }, (_, index) => (typed[index] ?? '').trim())
                  : undefined,
              )
            }
          >
            {question.textEntry
              ? t('game.student.textSend')
              : question.matching
                ? t('game.student.matchSend')
                : question.ordered
                  ? t('game.student.orderSend')
                  : t('game.student.multiSend')}
          </button>
        </div>
      ) : null}

      {revealed && question.textEntry ? (
        <p className="gq-stu-verdict" data-right={mine?.right ? 'yes' : 'no'}>
          {mine?.right
            ? t('game.student.right')
            : t('game.student.textWrong', {
                answer: (question.rightBlanks ?? question.accepted ?? []).join(' · '),
              })}
        </p>
      ) : null}

      {revealed && question.ordered && question.correctOrder ? (
        <p className="gq-stu-verdict" data-right={mine?.right ? 'yes' : 'no'}>
          {mine?.right
            ? t('game.student.right')
            : t('game.student.orderWrong', {
                order: question.correctOrder
                  .map((order) => question.choices[order] ?? '')
                  .join(' → '),
              })}
        </p>
      ) : null}

      {revealed && question.matching ? (
        <p className="gq-stu-verdict" data-right={mine?.right ? 'yes' : 'no'}>
          {mine?.right ? t('game.student.right') : t('game.student.matchWrong')}
        </p>
      ) : null}

      {revealed && !question.textEntry && !question.ordered && !question.matching && question.correct !== null ? (
        <p className="gq-stu-verdict" data-right={mine?.right ? 'yes' : 'no'}>
          {mine?.right
            ? t('game.student.right')
            : t('game.student.wrong', {
                letter: rightLetters(question.correctChoices ?? [question.correct]),
              })}
        </p>
      ) : null}

      {revealed && question.rich?.explanation ? (
        <div className="gq-stu-why">
          <StudentBlocks rich={question.rich.explanation} plain={question.explanation ?? ''} />
        </div>
      ) : null}

      {openQuestion && mine?.canAnswer === false ? (
        <p className="gq-hint">{t('game.student.locked')}</p>
      ) : null}
    </section>
  )
}
