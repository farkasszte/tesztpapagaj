import { useEffect, useReducer, useRef, useState, type CSSProperties } from 'react'
import { useT } from '../../i18n'
import type { ClassicEngine } from '../classic/engine'
import { buildClassicView } from '../classic/views'
import { mergeRanks, type Side } from './pair'
import { TextSizeControl } from '../text-size'
import { TINCTURES, useStageFocusTrap } from '../parts'
import { PlayerAvatar } from '../avatar-view'
import { DocView } from '../../editor/doc-view'
import type { PlayableWords } from '../projection'
import { recordClassicRound } from '../question-stats'
import { buildGameResult } from '../results'
import { saveResult } from '../results-store'

/**
 * A differenciált kvíz színpada (tp#45): a két bank kérdése egyszerre, bal és
 * jobb oldalon. A kör közös — a tanár egy gombbal lépteti mindkét oldalt —, a
 * ponttábla is közös: a két oldal játékosai egy listában állnak.
 */
export function SplitStage({
  engines,
  names,
  bankIds,
  words,
  onExit,
}: {
  engines: { a: ClassicEngine; b: ClassicEngine }
  names: { a: string; b: string }
  bankIds?: { a?: string; b?: string }
  /** A kérdések szavai (formázás, kép, matek) oldalanként, ahogy a bank írta. */
  words?: { a: Map<string, PlayableWords>; b: Map<string, PlayableWords> }
  onExit: () => void
}) {
  const t = useT()
  const trapRef = useStageFocusTrap<HTMLDivElement>()
  const [, bump] = useReducer((count: number) => count + 1, 0)
  // A lobbi indítja a két motort, ezért a színpad már futva nyílik meg.
  const [started, setStarted] = useState(() => engines.a.session.phase !== 'LOBBY')
  const recordedRound = useRef<{ a: number; b: number }>({ a: -1, b: -1 })
  const savedEnd = useRef(false)

  // A közös idő: mindkét oldal óráját ugyanebben az ütemben léptetjük, tehát
  // a két oldal sosem csúszik el egymástól.
  useEffect(() => {
    if (!started) return
    const timer = setInterval(() => {
      const a = engines.a.tick()
      const b = engines.b.tick()
      if (a || b) bump()
    }, 400)
    return () => clearInterval(timer)
  }, [engines, started])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onExit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onExit])

  const left = engines.a.session
  const right = engines.b.session
  const players = mergeRanks([
    ...left.players.map((player) => ({ ...player, side: 'a' as Side })),
    ...right.players.map((player) => ({ ...player, side: 'b' as Side })),
  ])
  const phase = left.phase

  useEffect(() => {
    if (phase !== 'REVEAL') return
    for (const side of ['a', 'b'] as const) {
      const session = engines[side].session
      if (recordedRound.current[side] === session.index) continue
      const current = session.questions[session.index]
      const answers = session.answers[session.index] ?? []
      if (!current || answers.length === 0) continue
      recordedRound.current[side] = session.index
      recordClassicRound(current, answers, words?.[side].get(current.id)?.authoredOrder)
    }
  }, [phase, engines, words, left.index, right.index])

  useEffect(() => {
    if ((phase !== 'REPORT' && phase !== 'ENDED') || savedEnd.current) return
    savedEnd.current = true
    for (const side of ['a', 'b'] as const) {
      const result = buildGameResult(engines[side].session, {
        mode: `split-${side}`,
        title: `${left.title} — ${names[side]}`,
        bankId: bankIds?.[side],
        words: words?.[side],
      })
      if (result) void saveResult(result)
    }
  }, [phase, engines, left.title, names, bankIds, words])

  const step = (run: () => void) => {
    run()
    bump()
  }

  return (
    <div className="gq-stage gq-split" ref={trapRef} role="dialog" aria-modal="true" aria-label={t('game.mode.split.name')}>
      <div className="gq-stage-bar">
        <span className="gq-pin">{left.title}</span>
        <span className="gq-players">{t('game.devices.joined', { count: players.filter((p) => p.connected).length })}</span>
        <span className="gq-textsize-row">
          <TextSizeControl className="gq-textsize-stage" />
        </span>
      </div>

      <div className="gq-split-panels">
        {(['a', 'b'] as const).map((side) => {
          const engine = engines[side]
          const view = buildClassicView(engine.session, { now: Date.now() })
          const question = view.question
          // A formázott szöveg (kép, matek, táblázat) a bank saját szavaiból jön:
          // a panel ugyanazt rajzolja, mint a Klasszikus színpada.
          const spoken = question ? words?.[side].get(question.id) : undefined
          return (
            <section key={side} className="gq-split-panel" data-side={side}>
              <h2 className="gq-split-name">{names[side]}</h2>
              {question ? (
                <>
                  <p className="gq-split-count">
                    {t('game.split.round', { number: question.number, total: question.total })}
                  </p>
                  <div className="gq-split-prompt">
                    {spoken?.stem?.length ? <DocView content={spoken.stem} /> : question.prompt}
                  </div>
                  {(() => {
                    const revealed = view.phase === 'REVEAL'
                    const ordered = question.ordered
                    const matching = question.matching

                    // Párosítás: két oszlop, felfedéskor a párok egymás mellett.
                    if (matching) {
                      const prompts = question.prompts ?? []
                      const matches = question.matchAnswers ?? []
                      return revealed ? (
                        <ol className="gq-split-pairs" data-revealed="true">
                          {prompts.map((prompt, index) => (
                            <li key={index} className="gq-split-pair">
                              <span className="gq-split-pair-left">
                                {spoken?.prompts?.[index]?.length ? (
                                  <DocView content={spoken.prompts[index]} />
                                ) : (
                                  prompt
                                )}
                              </span>
                              <span className="gq-split-pair-right">
                                {spoken?.choices?.[matches[index]]?.length ? (
                                  <DocView content={spoken.choices[matches[index]]} />
                                ) : (
                                  (question.choices[matches[index]] ?? '')
                                )}
                              </span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <div className="gq-split-columns">
                          <ol className="gq-split-column">
                            {prompts.map((prompt, index) => (
                              <li key={`p-${index}`} className="gq-split-concept">
                                {spoken?.prompts?.[index]?.length ? (
                                  <DocView content={spoken.prompts[index]} />
                                ) : (
                                  prompt
                                )}
                              </li>
                            ))}
                          </ol>
                          <ol className="gq-split-column">
                            {question.choices.map((choice, index) => (
                              <li
                                key={`a-${index}`}
                                className="gq-split-answer"
                                style={{ '--c': TINCTURES[index % TINCTURES.length] } as CSSProperties}
                              >
                                <span className="gq-split-letter">{'ABCD'[index] ?? index + 1}</span>
                                <span className="gq-split-text">
                                  {spoken?.choices[index]?.length ? (
                                    <DocView content={spoken.choices[index]} />
                                  ) : (
                                    choice
                                  )}
                                </span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      )
                    }

                    // Sorrendezés: felfedéskor a kártyák a helyes sorrendben,
                    // sorszámozva állnak; kérdés közben szám nélkül (nem A/B/C).
                    const order = ordered && revealed ? (question.correctOrder ?? []) : question.choices.map((_, index) => index)
                    return (
                      <ol className="gq-split-answers" data-revealed={revealed ? 'true' : undefined}>
                        {order.map((choiceIndex, position) => {
                          const choice = question.choices[choiceIndex] ?? ''
                          const right = revealed && !ordered &&
                            (question.correctChoices ?? (question.correct === null ? [] : [question.correct])).includes(choiceIndex)
                          return (
                            <li
                              key={choiceIndex}
                              className="gq-split-answer"
                              data-right={right ? 'true' : undefined}
                              data-ordered={ordered ? 'true' : undefined}
                              style={{ '--c': TINCTURES[position % TINCTURES.length] } as CSSProperties}
                            >
                              <span className="gq-split-letter">
                                {ordered ? position + 1 : ('ABCD'[choiceIndex] ?? choiceIndex + 1)}
                              </span>
                              <span className="gq-split-text">
                                {spoken?.choices?.[choiceIndex]?.length ? (
                                  <DocView content={spoken.choices[choiceIndex]} />
                                ) : (
                                  choice
                                )}
                              </span>
                            </li>
                          )
                        })}
                      </ol>
                    )
                  })()}
                  <p className="gq-split-answered">
                    {t('game.devices.answered', {
                      answered: question.answered,
                      answering: question.answering,
                    })}
                  </p>
                </>
              ) : (
                <p className="gq-hint">{t('game.split.waiting')}</p>
              )}
            </section>
          )
        })}
      </div>

      <ol className="gq-split-board" aria-label={t('game.split.board')}>
        {players.map((player) => (
          <li key={player.id} className="gq-split-row" data-side={player.side}>
            <PlayerAvatar seed={player.avatar ?? player.nickname} size={28} />
            <span className="gq-split-row-name">{player.nickname}</span>
            <span className="gq-split-row-side">{names[player.side]}</span>
            <span className="gq-split-row-points">{player.points}</span>
          </li>
        ))}
      </ol>

      <div className="gq-foot">
        {!started ? (
          <button
            type="button"
            className="gq-go"
            onClick={() =>
              step(() => {
                engines.a.start()
                engines.b.start()
                setStarted(true)
              })
            }
          >
            {t('game.split.start')}
          </button>
        ) : phase === 'QUESTION' ? (
          <button
            type="button"
            className="gq-go"
            onClick={() =>
              step(() => {
                engines.a.lock()
                engines.b.lock()
              })
            }
          >
            {t('game.stage.showAnswer')}
          </button>
        ) : phase === 'REVEAL' ? (
          <button
            type="button"
            className="gq-go"
            onClick={() =>
              step(() => {
                engines.a.next()
                engines.b.next()
              })
            }
          >
            {t('game.split.next')}
          </button>
        ) : (
          <button type="button" className="gq-go" onClick={onExit}>
            {t('game.split.finish')}
          </button>
        )}
        <button type="button" className="gq-later" onClick={onExit}>
          {t('game.devices.back')}
        </button>
      </div>
    </div>
  )
}
