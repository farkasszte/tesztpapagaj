import { useT } from '../i18n/index'
import { AvatarPicker } from './avatar-picker'
import { StudentQuestionPanel } from './student-question'
import { TextSizeControl } from './text-size'
import { coordLabel, oppositeTeam } from './torpedo/board'
import type { TorpedoTeamId } from './torpedo/types'
import type { TorpedoStudentView } from './torpedo/views'
import { TorpedoGrid } from './torpedo-grid'

/**
 * A Torpedó diák-nézete: csapatválasztás a lobbiban, kérdésmegválaszolás,
 * majd helyes csapat-eredmény esetén 6×6-os célzás az ellenfél flottájára.
 */
export function TorpedoStudentGame({
  view,
  sent,
  nickname,
  avatar,
  onRollAvatar,
  problem,
  reviewCount = 0,
  onOpenReview,
  onTeam,
  onAnswer,
  onAim,
}: {
  view: TorpedoStudentView
  sent: number[] | null
  nickname: string
  avatar?: string
  onRollAvatar?: () => void
  problem: string | null
  reviewCount?: number
  onOpenReview?: () => void
  onTeam: (teamId: TorpedoTeamId) => void
  onAnswer: (choices: number[], texts?: string[]) => void
  onAim: (col: number, row: number) => void
}) {
  const t = useT()
  const me = view.me
  const enemyTeamId = oppositeTeam(me.teamId)
  const enemyTeam = view.teams[enemyTeamId]
  const ownTeam = view.teams[me.teamId]
  const question = view.question

  return (
    <div className="gq-stu gq-torpedo-stu">
      <TextSizeControl />
      <header className="gq-stu-bar">
        <AvatarPicker seed={avatar ?? nickname} size={26} inHeader onRoll={onRollAvatar ?? (() => undefined)} />
        <span className="gq-stu-name">{nickname}</span>
        <span className="gq-torpedo-stu-team" data-team={me.teamId}>
          {me.teamName}
        </span>
        {question && view.phase !== 'ENDED' ? (
          <span className="gq-stu-count">
            {question.number}/{question.total}
          </span>
        ) : null}
      </header>

      {view.phase === 'LOBBY' ? (
        <section className="gq-stu-card">
          <h1>{t('game.student.waiting')}</h1>
          <p className="gq-hint">{t('game.torpedo.student.yourTeam', { team: me.teamName })}</p>
          {view.assign === 'manual' ? (
            <div className="gq-torpedo-team-pick">
              <p className="gq-hint">{t('game.torpedo.student.pickTeam')}</p>
              <div className="gq-torpedo-team-btns">
                {(['a', 'b'] as const).map((teamId) => (
                  <button
                    key={teamId}
                    type="button"
                    className="gq-torpedo-team-btn"
                    data-team={teamId}
                    aria-pressed={me.teamId === teamId}
                    onClick={() => onTeam(teamId)}
                  >
                    {view.teams[teamId].name} (
                    {view.roster.filter((p) => p.teamId === teamId && p.connected).length})
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <p className="gq-stu-roster">
            {t('game.devices.joined', { count: view.roster.filter((entry) => entry.connected).length })}
          </p>
          {problem ? <p className="gq-stu-problem">{problem}</p> : null}
        </section>
      ) : null}

      {(view.phase === 'QUESTION' || view.phase === 'REVEAL') && question ? (
        <>
          <StudentQuestionPanel
            question={question}
            openQuestion={view.phase === 'QUESTION'}
            revealed={view.phase === 'REVEAL'}
            mine={me}
            sent={sent}
            onAnswer={onAnswer}
          />
          {view.phase === 'REVEAL' ? (
            <section className="gq-stu-card">
              <p className="gq-torpedo-stu-shot" data-earned={ownTeam.pendingShots > 0 ? 'yes' : 'no'}>
                {ownTeam.pendingShots > 0
                  ? t('game.torpedo.student.teamShot')
                  : t('game.torpedo.student.noTeamShot')}
              </p>
            </section>
          ) : null}
        </>
      ) : null}

      {view.phase === 'AIMING' ? (
        <section className="gq-stu-card gq-torpedo-stu-aim">
          {me.canAim ? (
            <>
              <h2>{t('game.torpedo.student.aimTitle', { team: enemyTeam.name })}</h2>
              <p className="gq-hint">{t('game.torpedo.student.aimHint')}</p>
              <TorpedoGrid
                board={me.targetBoard}
                tone={enemyTeamId}
                interactive={true}
                selectedCoord={me.myVote}
                onSelectCell={onAim}
                label={enemyTeam.name}
              />
              {me.myVote ? (
                <p className="gq-torpedo-stu-voted">
                  {t('game.torpedo.student.votedAt', { coord: coordLabel(me.myVote.col, me.myVote.row) })}
                </p>
              ) : null}
            </>
          ) : (
            <>
              <h2>
                {enemyTeam.pendingShots > 0
                  ? t('game.torpedo.student.waitAim')
                  : t('game.torpedo.nextQuestion')}
              </h2>
              <div className="gq-torpedo-stu-boards">
                <div>
                  <p className="gq-hint">{t('game.torpedo.student.enemyFleet')}</p>
                  <TorpedoGrid board={me.targetBoard} tone={enemyTeamId} label={enemyTeam.name} />
                </div>
                <div>
                  <p className="gq-hint">{t('game.torpedo.student.ownFleet')}</p>
                  <TorpedoGrid board={me.ownBoard} tone={me.teamId} label={me.teamName} />
                </div>
              </div>
            </>
          )}
        </section>
      ) : null}

      {view.phase === 'ENDED' ? (
        <section className="gq-stu-card">
          <h1>
            {view.winner === 'draw'
              ? t('game.torpedo.winnerDraw')
              : t('game.torpedo.winnerTeam', {
                  team: view.winner === 'a' ? view.teams.a.name : view.teams.b.name,
                })}
          </h1>
          <div className="gq-torpedo-stu-boards">
            <div>
              <p className="gq-hint">{t('game.torpedo.student.enemyFleet')}</p>
              <TorpedoGrid board={me.targetBoard} tone={enemyTeamId} label={enemyTeam.name} />
            </div>
            <div>
              <p className="gq-hint">{t('game.torpedo.student.ownFleet')}</p>
              <TorpedoGrid board={me.ownBoard} tone={me.teamId} label={me.teamName} />
            </div>
          </div>
          {onOpenReview && reviewCount > 0 ? (
            <>
              <button type="button" className="gq-stu-review" onClick={onOpenReview}>
                {t('game.review.open', { count: reviewCount })}
              </button>
              <p className="gq-hint">{t('game.review.kept')}</p>
            </>
          ) : null}
        </section>
      ) : null}

      {problem ? <p className="gq-stu-problem">{problem}</p> : null}
    </div>
  )
}
