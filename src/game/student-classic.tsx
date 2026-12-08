import type { ClassicView } from './classic/views'
import { StudentQuestionPanel } from './student-question'
import { useT } from '../i18n/index'
import { TextSizeControl } from './text-size'
import { AvatarPicker } from './avatar-picker'

/**
 * A Klasszikus mód diák-nézete: kérdés, válaszgombok, felfedés.
 *
 * Csak rajzol — a küldést a hívó végzi (`onAnswer`), hogy a hálózat egy helyen
 * legyen. A válaszom a tanár nézetéből jön vissza (`me.answer`), tehát nem a
 * helyi kattintás számít, hanem az, amit a tanár gépe rögzített.
 */
export function ClassicStudentGame({
  view,
  sent,
  nickname,
  avatar,
  onRollAvatar,
  problem,
  reviewCount = 0,
  onOpenReview,
  onAnswer,
}: {
  view: ClassicView | null
  /** Amit már elküldtem, de még nem jött vissza a tanártól. */
  sent: number[] | null
  nickname: string
  /** A figura magja; ha nincs, a becenévből képzett. */
  avatar?: string
  onRollAvatar?: () => void
  problem: string | null
  /** Hány kérdést rontott el: ennyi kártya vár a hibalistán (a játék végén). */
  reviewCount?: number
  onOpenReview?: () => void
  /** Egy válasz, vagy egy több helyes válaszos kérdésnél a megjelöltek. */
  onAnswer: (choices: number[], texts?: string[]) => void
}) {
  const t = useT()
  const question = view?.question ?? null
  const mine = view?.me ?? null
  const revealed = view?.phase === 'REVEAL'
  const ended = view?.phase === 'REPORT' || view?.phase === 'ENDED'

  return (
    <div className="gq-stu">
      <TextSizeControl />
      <header className="gq-stu-bar">
        <AvatarPicker seed={avatar ?? nickname} size={26} inHeader onRoll={onRollAvatar ?? (() => undefined)} />
        <span className="gq-stu-name">{nickname}</span>
        {/* Szavazás: nincs pont, tehát pontszámot sem mutatunk (B5). */}
        {mine && !view?.theme && view?.scoring !== false ? (
          <span className="gq-stu-points">{t('game.student.points', { points: mine.points })}</span>
        ) : null}
        {question && !ended ? (
          <span className="gq-stu-count">
            {question.number}/{question.total}
          </span>
        ) : null}
      </header>

      {!view || view.phase === 'LOBBY' ? (
        <section className="gq-stu-card">
          <h1>{t('game.student.waiting')}</h1>
          <p className="gq-hint">{t('game.student.waitingHint')}</p>
          {view ? (
            <p className="gq-stu-roster">
              {t('game.devices.joined', { count: view.roster.filter((entry) => entry.connected).length })}
            </p>
          ) : null}
          {problem ? <p className="gq-stu-problem">{problem}</p> : null}
        </section>
      ) : null}

      {ended ? (
        <section className="gq-stu-card">
          <h1>{t('game.student.over')}</h1>
          <p className="gq-stu-result">
            {t('game.student.finalPoints', {
              points: mine?.points ?? 0,
              right: mine?.correctSoFar ?? 0,
              asked: mine?.asked ?? 0,
            })}
          </p>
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

      {question && !ended ? (
        <StudentQuestionPanel
          question={question}
          openQuestion={view?.phase === 'QUESTION'}
          revealed={revealed}
          mine={mine}
          sent={sent}
          onAnswer={onAnswer}
        />
      ) : null}

      {problem ? <p className="gq-stu-problem">{problem}</p> : null}
    </div>
  )
}
