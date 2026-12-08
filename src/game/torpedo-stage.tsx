import { useReducer, useState, type ReactNode } from 'react'
import { DocView } from '../editor/doc-view'
import { useT } from '../i18n/index'
import { PlayerAvatar } from './avatar-view'
import { gameMessage } from './messages'
import { LETTERS, TINCTURES, useExitOnEscape, useGamePersistence, useNow, useStageFocusTrap, useStageKeys } from './parts'
import type { PlayableWords } from './projection'
import { resumedTorpedoSession } from './resume'
import { Bell, Letter, Ring } from './shapes'
import { StageTools } from './stage-tools'
import type { SavedGame } from './store'
import { coordLabel, oppositeTeam } from './torpedo/board'
import { createTorpedoSession, TorpedoEngine } from './torpedo/engine'
import type { TorpedoSession, TorpedoSettings, TorpedoTeamId } from './torpedo/types'
import { buildTorpedoStageView, type TorpedoTeamView } from './torpedo/views'
import { TorpedoGrid } from './torpedo-grid'
import type { Question } from './types'

/**
 * A Torpedó kivetítője: két 6×6-os titkos flotta párharca, ahol csak a
 * helyes válasz után nyílik meg a lövés. Működik diák-eszközök nélkül (a tanár
 * jelöli ki a helyes választ adó felet és kattint a hívott mezőre), és
 * diák-eszközös szobában (`engine` átadva `TorpedoDevices`-ből).
 */
export function TorpedoStage({
  title,
  questions,
  words,
  settings,
  onExit,
  restored,
  engine: given,
  status,
}: {
  title: string
  questions: Question[]
  words: Map<string, PlayableWords>
  settings?: Partial<TorpedoSettings>
  onExit: () => void
  restored?: SavedGame
  engine?: TorpedoEngine
  status?: ReactNode
}) {
  const t = useT()
  const trapRef = useStageFocusTrap<HTMLDivElement>()
  const [engine] = useState(() => {
    if (given) return given
    if (restored) {
      return new TorpedoEngine(resumedTorpedoSession(restored))
    }
    const session = createTorpedoSession({
      code: '',
      title,
      questions,
      settings,
      noDevices: true,
    })
    const created = new TorpedoEngine(session)
    created.start()
    return created
  })

  const [notice, setNotice] = useState<string | null>(null)
  const [, bump] = useReducer((count: number) => count + 1, 0)
  const now = useNow()
  useExitOnEscape(onExit)

  const run = (action: () => { ok: boolean; message?: string }) => {
    const result = action()
    setNotice(result.ok ? null : gameMessage(result.message) || null)
    bump()
  }

  const session: TorpedoSession = engine.session
  const view = buildTorpedoStageView(session, now)
  const asked = session.questions[session.index]
  const shown = asked ? words.get(asked.id) : undefined
  const question = view.question

  const totalMs = session.settings.timerSeconds * 1000
  const remaining = session.paused
    ? Math.max(0, session.pausedRemainingMs ?? 0)
    : session.deadline === null
      ? 0
      : Math.max(0, session.deadline - now)
  const timeUp = view.phase === 'QUESTION' && session.deadline !== null && now >= session.deadline

  useGamePersistence({
    mode: 'torpedo',
    title,
    session,
    words,
    finished: view.phase === 'ENDED',
    enabled: view.phase !== 'LOBBY',
  })

  useStageKeys({
    next: () => {
      if (view.phase === 'QUESTION') run(() => engine.lock())
      else if (view.phase === 'REVEAL' && !view.noDevices) run(() => engine.continueFromReveal())
      else if (view.phase === 'AIMING' && view.teams.a.pendingShots === 0 && view.teams.b.pendingShots === 0) {
        run(() => engine.next())
      }
    },
  })

  const teamPanel = (team: TorpedoTeamView) => {
    const attackerId: TorpedoTeamId = oppositeTeam(team.id)
    const attacker = view.teams[attackerId]
    const canShootHere = view.phase === 'AIMING' && attacker.pendingShots > 0
    const topVote = canShootHere ? engine.topVotedCoord(attackerId) : null

    return (
      <div className="gq-torpedo-side" data-team={team.id}>
        <div className="gq-torpedo-side-head">
          <div className="gq-torpedo-team-title">
            <span className="gq-torpedo-badge" data-team={team.id}>
              {team.name}
            </span>
            {attacker.pendingShots > 0 && view.phase === 'AIMING' ? (
              <span className="gq-torpedo-shot-pill" data-active="yes">
                {t('game.torpedo.shotsLeft', { count: attacker.pendingShots })} ({attacker.name})
              </span>
            ) : null}
          </div>
          <div className="gq-torpedo-stats">
            <span>{t('game.torpedo.sunkCount', { sunk: team.board.sunk, total: team.board.totalShips })}</span>
            <span>{t('game.torpedo.hitsCount', { hits: team.board.hits, total: team.board.totalShipCells })}</span>
          </div>
        </div>

        {team.players.length > 0 ? (
          <div className="gq-torpedo-roster">
            {team.players.map((player) => (
              <span key={player.id} className="gq-torpedo-chip" data-connected={player.connected ? 'yes' : 'no'}>
                <PlayerAvatar seed={player.avatar ?? player.nickname} size={18} />
                <span>{player.nickname}</span>
              </span>
            ))}
          </div>
        ) : null}

        <TorpedoGrid
          board={team.board}
          tone={team.id}
          label={team.name}
          interactive={canShootHere}
          onSelectCell={(col, row) => run(() => engine.fireShot(attackerId, col, row))}
        />

        <div className="gq-torpedo-side-foot">
          {view.phase === 'REVEAL' && !view.noDevices ? (
            <span className="gq-torpedo-round-stat" data-earned={team.earnedShot ? 'yes' : 'no'}>
              {t('game.torpedo.roundOutcome', { right: team.rightInRound, wrong: team.wrongInRound })}
              {' · '}
              {team.earnedShot ? t('game.torpedo.earnedShot') : t('game.torpedo.noShot')}
            </span>
          ) : null}
          {canShootHere && topVote ? (
            <button
              type="button"
              className="gq-go gq-torpedo-fire-btn"
              onClick={() => run(() => engine.fireTeamVote(attackerId))}
            >
              {t('game.torpedo.fireVote', { team: attacker.name, coord: coordLabel(topVote.col, topVote.row) })}
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      className="gq-stage gq-torpedo-stage"
      ref={trapRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('game.mode.torpedo.name')}
    >
      <div className="gq-stage-bar">
        {status ?? <span className="gq-pin">{t('game.stage.noDevices')}</span>}
        {!view.noDevices && question && view.phase === 'QUESTION' ? (
          <span className="gq-players">
            {t('game.devices.answered', {
              answered: question.answered,
              answering: question.answering,
            })}
          </span>
        ) : null}
        <span className="gq-where">
          {question
            ? t('game.stage.questionOf', { number: question.number, total: question.total })
            : view.title}
        </span>
        <span className="gq-bar-end">
          <StageTools />
          {view.phase === 'QUESTION' && session.deadline !== null ? (
            <button type="button" className="gq-quiet" onClick={() => run(() => engine.pause())}>
              {t('game.stage.pause')}
            </button>
          ) : null}
          {session.paused ? (
            <button type="button" className="gq-go" onClick={() => run(() => engine.resume())}>
              {t('game.stage.resume')}
            </button>
          ) : null}
          {view.phase !== 'ENDED' ? (
            <button type="button" className="gq-quiet" onClick={() => run(() => engine.endSession())}>
              {t('game.torpedo.endEarly')}
            </button>
          ) : null}
          <button type="button" className="gq-quiet" onClick={onExit}>
            {t('game.stage.endGame')}
          </button>
        </span>
      </div>

      {notice ? <p className="gq-notice">{notice}</p> : null}

      <div className="gq-torpedo-arena">
        {teamPanel(view.teams.a)}
        {teamPanel(view.teams.b)}
      </div>

      {view.phase === 'ENDED' ? (
        <section className="gq-torpedo-panel gq-torpedo-ended">
          <h1 className="gq-big">
            {view.winner === 'draw'
              ? t('game.torpedo.winnerDraw')
              : t('game.torpedo.winnerTeam', {
                  team: view.winner === 'a' ? view.teams.a.name : view.teams.b.name,
                })}
          </h1>
          <p className="gq-torpedo-summary">
            {view.teams.a.name}: {t('game.torpedo.sunkCount', { sunk: view.teams.b.board.sunk, total: view.teams.b.board.totalShips })} ·{' '}
            {view.teams.b.name}: {t('game.torpedo.sunkCount', { sunk: view.teams.a.board.sunk, total: view.teams.a.board.totalShips })}
          </p>
          <button type="button" className="gq-go" onClick={onExit}>
            {t('game.stage.endGame')}
          </button>
        </section>
      ) : null}

      {view.phase === 'AIMING' ? (
        <section className="gq-torpedo-panel gq-torpedo-aiming">
          {view.teams.a.pendingShots > 0 || view.teams.b.pendingShots > 0 ? (
            <p className="gq-torpedo-aim-msg">{t('game.torpedo.aimPrompt')}</p>
          ) : (
            <div className="gq-torpedo-aim-done">
              <div className="gq-torpedo-shot-feed">
                {view.roundShots.map((shot, idx) => {
                  const coord = coordLabel(shot.col, shot.row)
                  const shooterName = view.teams[shot.shooter].name
                  return (
                    <span key={idx} className="gq-torpedo-feed-item" data-result={shot.result}>
                      <strong>{shooterName}:</strong>{' '}
                      {shot.result === 'sunk'
                        ? t('game.torpedo.shotSunk', { coord })
                        : shot.result === 'hit'
                          ? t('game.torpedo.shotHit', { coord })
                          : t('game.torpedo.shotMiss', { coord })}
                    </span>
                  )
                })}
              </div>
              <button type="button" className="gq-go" onClick={() => run(() => engine.next())}>
                {question && question.number >= question.total
                  ? t('game.torpedo.finishGame')
                  : t('game.torpedo.nextQuestion')}
              </button>
            </div>
          )}
        </section>
      ) : null}

      {(view.phase === 'QUESTION' || view.phase === 'REVEAL') && question && shown ? (
        <section className="gq-torpedo-panel gq-torpedo-question">
          <div className="gq-head">
            <h2 className="gq-prompt">
              <DocView content={shown.stem} />
            </h2>
            {!view.noDevices && view.phase === 'QUESTION' && session.deadline !== null ? (
              <Ring
                remaining={remaining}
                total={totalMs}
                unit={t('game.stage.seconds')}
              />
            ) : null}
          </div>

          {question.matching && shown.prompts ? (
            <ol className="gq-match">
              {shown.prompts.map((promptWords, index) => {
                const pair = question.matchAnswers?.[index] ?? null
                return (
                  <li key={index}>
                    <span className="gq-match-prompt">
                      <DocView content={promptWords} />
                    </span>
                    <span className="gq-match-letter">
                      {pair === null ? '·' : LETTERS[pair]}
                    </span>
                  </li>
                )
              })}
            </ol>
          ) : null}

          {question.textEntry ? (
            <div className="gq-match-answers">
              {view.phase === 'QUESTION' ? (
                <p className="gq-status">
                  {view.noDevices ? t('game.stage.writeOnPaper') : t('game.stage.writeOnPhones')}
                </p>
              ) : (
                <ol className="gq-match">
                  {question.rightBlanks ? (
                    question.rightBlanks.map((answer, index) => (
                      <li key={index}>
                        <span className="gq-match-prompt">{index + 1}.</span>
                        <span className="gq-match-letter gq-written-answer">{answer}</span>
                      </li>
                    ))
                  ) : (
                    <li>
                      <span className="gq-match-prompt">{t('game.stage.rightAnswer')}</span>
                      <span className="gq-match-letter gq-written-answer">
                        {(question.accepted ?? []).join(' · ')}
                      </span>
                    </li>
                  )}
                </ol>
              )}
            </div>
          ) : (
            <div className="gq-choices" data-count={shown.choices.length}>
              {shown.choices.map((choiceWords, index) => {
                const right = question.correctChoices ?? (question.correct !== null ? [question.correct] : null)
                const order = question.correctOrder
                const state =
                  order !== null || question.matching || view.phase === 'QUESTION' || right === null
                    ? 'idle'
                    : right.includes(index)
                      ? 'correct'
                      : 'faded'
                return (
                  <div
                    key={index}
                    className="gq-answer"
                    data-state={state}
                    data-tint={index}
                    style={{ ['--c' as string]: TINCTURES[index] ?? TINCTURES[0] }}
                  >
                    <Letter letter={LETTERS[index]} />
                    <DocView content={choiceWords} />
                    {state === 'correct' ? (
                      <span className="gq-tick" aria-hidden="true">
                        <Bell />
                      </span>
                    ) : null}
                    {order !== null && order.includes(index) ? (
                      <span className="gq-order" aria-hidden="true">
                        {order.indexOf(index) + 1}
                      </span>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}

          <div className="gq-foot">
            <p className="gq-status">
              {view.phase === 'QUESTION'
                ? timeUp
                  ? t('game.stage.timeUp')
                  : t('game.torpedo.stageHint')
                : shown.explanation
                  ? <DocView content={shown.explanation} />
                  : null}
            </p>
            {view.phase === 'QUESTION' ? (
              <button type="button" className="gq-go" onClick={() => run(() => engine.lock())}>
                {t('game.stage.showAnswer')}
              </button>
            ) : (
              <div className="gq-torpedo-award-bar">
                {view.noDevices ? (
                  <>
                    <span className="gq-torpedo-award-label">{t('game.torpedo.awardTitle')}</span>
                    <button
                      type="button"
                      className="gq-go gq-torpedo-award-a"
                      onClick={() => run(() => engine.awardShots('a'))}
                    >
                      {t('game.torpedo.awardTeam', { team: view.teams.a.name })}
                    </button>
                    <button
                      type="button"
                      className="gq-go gq-torpedo-award-b"
                      onClick={() => run(() => engine.awardShots('b'))}
                    >
                      {t('game.torpedo.awardTeam', { team: view.teams.b.name })}
                    </button>
                    <button
                      type="button"
                      className="gq-go"
                      onClick={() => run(() => engine.awardShots('both'))}
                    >
                      {t('game.torpedo.awardBoth')}
                    </button>
                    <button
                      type="button"
                      className="gq-quiet"
                      onClick={() => run(() => engine.awardShots('none'))}
                    >
                      {t('game.torpedo.awardNone')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="gq-go"
                    onClick={() => run(() => engine.continueFromReveal())}
                  >
                    {view.teams.a.pendingShots + view.teams.b.pendingShots > 0
                      ? t('game.torpedo.startAiming')
                      : question.number >= question.total
                        ? t('game.torpedo.finishGame')
                        : t('game.torpedo.nextQuestion')}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      ) : null}
    </div>
  )
}
