// A dolgozat vázlata: a megnyitott dolgozat kérdéseinek összecsukható oldalsávja
// nyomtatási sorrendben, részek alá rendezve.
// Nem második szerkesztőfelület: a sorra kattintva a nézet a kérdésre ugrik,
// a fogantyúnál fogva áthúzható a dolgozaton belül vagy részek között.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { GripVertical, X } from 'lucide-react'
import type { Selection } from '../editor/use-selection'
import { DifficultyBadge, TopicBadge } from '../editor/badges'
import { SECTION_LABELS, topicsOf, type Arrangement, type Exam, type Question, type QuestionType } from './exam'
import { outlineOf } from './exam-outline'
import { pointsLabel, pointsOfQuestion } from './points'
import type { WorkspaceDrag } from '../editor/use-workspace-drag'
import { dropStateOf } from '../editor/workspace-drag'
import { useT } from '../i18n/index'

function edgeDrop(state: 'before' | 'after' | null, item: number, span: number) {
  if (state === 'before' && item === 0) return 'before'
  if (state === 'after' && item === span - 1) return 'after'
  return undefined
}

const FLASH_MS = 1_200
const READING_LINE = 48
const REVEAL_SETTLE_MS = 700
const DRAG_THRESHOLD = 8

function piecesOf(questionId: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(
    `.exam-question[data-question-id="${CSS.escape(questionId)}"]`,
  )]
}

function questionInView(): string | null {
  const lane = document.querySelector('.editor-output')
  const scroller = lane && /auto|scroll/.test(getComputedStyle(lane).overflowY)
    ? lane
    : document.scrollingElement
  if (!scroller) return null
  const bounds = scroller === lane
    ? lane.getBoundingClientRect()
    : { top: 0, bottom: window.innerHeight, height: window.innerHeight }
  const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
  const line = atEnd ? bounds.bottom - 24 : bounds.top + READING_LINE
  let current: string | null = null
  for (const piece of document.querySelectorAll<HTMLElement>('.exam-workspace .exam-question[data-question-id]')) {
    if (piece.getBoundingClientRect().top > line) break
    current = piece.dataset.questionId ?? current
  }
  return current ?? document.querySelector<HTMLElement>('.exam-workspace .exam-question[data-question-id]')?.dataset.questionId ?? null
}

export function QuestionLine({ question, number }: { question: Question; number: number }) {
  const t = useT()
  const points = pointsOfQuestion(question)
  const topics = topicsOf(question)
  return (
    <span className="question-line">
      <span className="question-row-number">{number}.</span>
      <span className="question-line-type">{SECTION_LABELS[question.type]}</span>
      {question.difficulty && <DifficultyBadge difficulty={question.difficulty} iconOnly />}
      {topics.length > 0 && <span className="question-line-topics">
        {topics.map((topic) => <TopicBadge topic={topic} key={topic} />)}
      </span>}
      {points !== undefined && (
        <span className="question-row-points" title={pointsLabel(points)}>
          {t(points === 1 ? 'outline.pointsShort' : 'outline.pointsShortMany', { count: points })}
        </span>
      )}
    </span>
  )
}

export function ExamOutline({
  exam,
  arrangement,
  drag,
  selection,
  onReveal,
  onRemove,
}: {
  exam: Exam
  arrangement: Arrangement
  drag: WorkspaceDrag
  selection: Selection
  onReveal: (questionId: string) => void
  onRemove: (questionIds: readonly string[]) => void
}) {
  const t = useT()
  const outline = outlineOf(exam, arrangement)
  const orderedIds = outline.flatMap(({ entries }) => entries.map(({ question }) => question.id))
  const [inView, setInView] = useState<string | null>(null)
  const chosen = useRef<{ questionId: string; until: number } | null>(null)
  const flashes = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    let frame: number | null = null
    const update = () => {
      frame = null
      setInView(chosen.current?.questionId ?? questionInView())
    }
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(update)
    }
    const onScroll = (event: Event) => {
      if ((event.target as Element | null)?.closest?.('.exam-outline')) return
      if (chosen.current && performance.now() > chosen.current.until) chosen.current = null
      schedule()
    }
    schedule()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', schedule)
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', schedule)
    }
  }, [exam, arrangement])

  useEffect(() => {
    const timers = flashes.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const reveal = (questionId: string) => {
    chosen.current = { questionId, until: performance.now() + REVEAL_SETTLE_MS }
    setInView(questionId)
    onReveal(questionId)
    clearTimeout(flashes.current.get(questionId))
    for (const piece of piecesOf(questionId)) piece.dataset.outlineFlash = 'true'
    flashes.current.set(questionId, setTimeout(() => {
      flashes.current.delete(questionId)
      for (const piece of piecesOf(questionId)) delete piece.dataset.outlineFlash
    }, FLASH_MS))
  }

  const gesture = useRef<{
    id: number
    questionId: string
    type: QuestionType
    startX: number
    startY: number
    dragging: boolean
  } | null>(null)
  const suppressClick = useRef<string | null>(null)

  const release = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const dragHandlers = (questionId: string, type: QuestionType) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      gesture.current = {
        id: event.pointerId,
        questionId,
        type,
        startX: event.clientX,
        startY: event.clientY,
        dragging: false,
      }
      suppressClick.current = null
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const held = gesture.current
      if (!held || held.id !== event.pointerId) return
      if (!held.dragging) {
        if (Math.hypot(event.clientX - held.startX, event.clientY - held.startY) < DRAG_THRESHOLD) return
        held.dragging = true
        suppressClick.current = held.questionId
        const questionIds = selection.isSelected(held.questionId)
          ? orderedIds.filter((id) => selection.isSelected(id))
          : [held.questionId]
        const item = event.currentTarget.closest<HTMLElement>('.exam-outline-item') ?? event.currentTarget
        const elements = [...(item.closest('.exam-outline')?.querySelectorAll<HTMLElement>('.exam-outline-item') ?? [])]
          .filter((element) => questionIds.includes(element.dataset.outlineQuestionId ?? ''))
        drag.begin(
          { pane: 'exam-draft', questionIds, type: held.type },
          {
            elements: elements.length > 0 ? elements : [item],
            bounds: item.getBoundingClientRect(),
            point: { x: held.startX, y: held.startY },
          },
        )
      }
      event.preventDefault()
      drag.move({ x: event.clientX, y: event.clientY })
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      const held = gesture.current
      if (!held || held.id !== event.pointerId) return
      gesture.current = null
      release(event)
      if (!held.dragging) return
      event.preventDefault()
      drag.drop()
      setTimeout(() => { suppressClick.current = null }, 0)
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => {
      const held = gesture.current
      if (!held || held.id !== event.pointerId) return
      gesture.current = null
      release(event)
      if (held.dragging) drag.cancel()
    },
    onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => {
      const held = gesture.current
      if (!held || held.id !== event.pointerId) return
      gesture.current = null
      if (held.dragging) drag.cancel()
    },
  })

  return (
    <nav className="exam-outline" aria-label={t('outline.aria')} data-outline-drop-zone="">
      <header className="exam-outline-header">
        <h2 className="sr-only">{t('editor.outline')}</h2>
      </header>
      {outline.length === 0 ? (
        <p className="exam-outline-empty">{t('outline.emptyExam')}</p>
      ) : (
        <ol className="exam-outline-sections">
          {outline.map(({ section, entries }) => (
            <li className="exam-outline-section" key={section.id}>
              <h3 className="exam-outline-heading">{section.title || t('outline.untitledSection')}</h3>
              {entries.length === 0 ? (
                <p className="exam-outline-empty" data-outline-empty-section={section.id}>
                  {t('outline.emptySection')}
                </p>
              ) : (
                <ol className="exam-outline-list">
                  {entries.flatMap(({ question, number, span }) => Array.from(
                    { length: span },
                    (_, item) => (
                      <li
                        key={`${question.id}-${item}`}
                        className="exam-outline-item"
                        data-outline-question-id={question.id}
                        data-section-id={section.id}
                        data-question-type={question.type}
                        data-drop={edgeDrop(dropStateOf(drag.intent, question.id), item, span)}
                        data-dragging={drag.draggedQuestionIds.has(question.id) ? 'true' : undefined}
                        data-selected={selection.isSelected(question.id) ? 'true' : undefined}
                      >
                        <button
                          type="button"
                          className="exam-outline-row"
                          aria-current={inView === question.id ? 'location' : undefined}
                          onClick={(event) => {
                            if (suppressClick.current === question.id) {
                              suppressClick.current = null
                              return
                            }
                            if (event.shiftKey || event.metaKey || event.ctrlKey) {
                              selection.selectOne(question.id, orderedIds, {
                                shiftKey: event.shiftKey,
                                metaKey: event.metaKey,
                                ctrlKey: event.ctrlKey,
                              })
                              return
                            }
                            reveal(question.id)
                          }}
                        >
                          <QuestionLine question={question} number={number + item} />
                        </button>
                        <button
                          type="button"
                          className="exam-outline-remove"
                          aria-label={t('outline.removeQuestion', { number: number + item })}
                          title={t('outline.removeFromExam')}
                          onClick={() => onRemove(
                            selection.isSelected(question.id)
                              ? orderedIds.filter((id) => selection.isSelected(id))
                              : [question.id],
                          )}
                        >
                          <X aria-hidden="true" />
                        </button>
                        <span
                          className="exam-outline-grip"
                          title={t('outline.dragToMove')}
                          aria-hidden="true"
                          {...dragHandlers(question.id, question.type)}
                        >
                          <GripVertical />
                        </span>
                      </li>
                    ),
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ol>
      )}
    </nav>
  )
}
