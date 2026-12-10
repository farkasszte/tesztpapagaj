import { useEffect, useRef, useState } from 'react'
import { DocHyphenateProvider } from '../editor/doc-view'
import type { ClassicView } from './classic/views'
import type { View } from './views'
import type { PerilView } from './peril/views'
import type { Help } from './types'
import { cleanRoomCode, isRoomCode, type RoomCode } from './room-protocol'
import { connectRoom, relayHealthUrl, type RoomConnection } from './room-client'
import { RemoteControl } from './remote-control'
import { ClassicStudentGame } from './student-classic'
import { ChampionStudentGame } from './student-champion'
import { PerilStudentGame } from './peril-student'
import { TorpedoStudentGame } from './torpedo-student'
import type { TorpedoStudentView } from './torpedo/views'
import { FlashcardDeck } from './flashcard-view'
import type { Flashcard } from './flashcard'
// A diák lapja önálló útvonal (lustán töltött darab), ezért maga hozza a
// színpad stíluslapját: enélkül a kártyák színtelenül, a színpad nyelvétől
// idegenül jelennének meg.
import '../game.css'
import {
  loadReviewDecks,
  removeReviewDeck,
  saveReviewDeck,
  type ReviewDeck,
  type ReviewView,
} from './review-deck'
import { useT } from '../i18n/index'
import { AvatarPicker } from './avatar-picker'
import { applyAvatarStyle } from './avatar-styles'
import { randomAvatarSeed } from './avatar'

/**
 * A diák telefonja: belépés a kóddal, majd a kérdés és a válasz.
 *
 * A diák nézete a tanár gépéről jön (`ClassicView` `me`-vel), így a helyes válasz
 * a felfedésig nem is szerepel a telefonon. A helyét a böngésző tárolója őrzi:
 * újratöltés vagy kiesett wifi után ugyanazzal a játékkal tér vissza.
 */

type Seat = { playerId: string; secret: string; nickname: string }

type StudentView = ClassicView | View | PerilView | TorpedoStudentView

function seatKey(code: RoomCode): string {
  return `testparrot.game-seat.${code}`
}

/** A diák figurájának magja: a telefonon marad (szobára és következő játékokra is), a tanár csak a magot kapja meg. */
const LAST_AVATAR_KEY = 'testparrot.game-avatar.last'

function avatarKey(code: RoomCode): string {
  return `testparrot.game-avatar.${code}`
}

function readAvatarSeed(code: RoomCode): string | null {
  try {
    if (code) {
      const byRoom = localStorage.getItem(avatarKey(code))
      if (byRoom) return byRoom
    }
    return localStorage.getItem(LAST_AVATAR_KEY)
  } catch {
    return null
  }
}

function writeAvatarSeed(code: RoomCode, seed: string): void {
  try {
    localStorage.setItem(LAST_AVATAR_KEY, seed)
    if (code) localStorage.setItem(avatarKey(code), seed)
  } catch {
    // Magánböngészés: a figura akkor is megy, csak újratöltésnél új lesz.
  }
}

function readSeat(code: RoomCode): Seat | null {
  try {
    const raw = localStorage.getItem(seatKey(code))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Seat>
    if (typeof parsed.playerId !== 'string' || typeof parsed.secret !== 'string') return null
    return { playerId: parsed.playerId, secret: parsed.secret, nickname: parsed.nickname ?? '' }
  } catch {
    return null
  }
}

function writeSeat(code: RoomCode, seat: Seat): void {
  try {
    localStorage.setItem(seatKey(code), JSON.stringify(seat))
  } catch {
    // Magánböngészés: a játék ettől még megy, csak újratöltésnél nem tér vissza.
  }
}

export function GameStudent({ initialCode = '' }: { initialCode?: string }) {
  const t = useT()
  const [code, setCode] = useState<RoomCode>(() => cleanRoomCode(initialCode))
  const [typedCode, setTypedCode] = useState(initialCode)
  const [nickname, setNickname] = useState('')
  /** A figura magja: ha a diák nem kért másikat, véletlen. A várakozás alatt
   *  a kockával bármikor másikat kap. */
  const [avatar, setAvatar] = useState(() => {
    const clean = cleanRoomCode(initialCode)
    const stored = readAvatarSeed(clean)
    if (stored) return stored
    const fresh = randomAvatarSeed()
    writeAvatarSeed(clean, fresh)
    return fresh
  })
  /** Differenciált szoba: a link `oldal=1`-et hoz, a diák itt választ oldalt. */
  const [splitRoom] = useState(
    () => new URLSearchParams(window.location.search).get('oldal') === '1',
  )
  const [side, setSide] = useState<'a' | 'b' | ''>('')
  const [seat, setSeat] = useState<Seat | null>(null)
  const [view, setView] = useState<StudentView | null>(null)
  const [status, setStatus] = useState<'idle' | 'connecting' | 'open' | 'denied'>('idle')
  /** A relay nem válaszolt: a hálózat blokkolhatja. A „Kapcsolódás…" magában
   *  nem mondja meg, hogy itt nem lesz kapcsolat — ezt ki kell mondani. */
  const [unreachable, setUnreachable] = useState(false)
  /** Miért nem megy: nincs hálózat, vagy a WebSocketet blokkolja a hálózat. */
  const [why, setWhy] = useState<'offline' | 'blocked' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** Amit már elküldtem: egy válasz, vagy több egy több helyes válaszos kérdésnél. */
  const [sent, setSent] = useState<number[] | null>(null)
  /**
   * Távirányító mód: a tanár a saját telefonját jelöli ki. Ilyenkor a telefon
   * nem játszik — a tanár gépe nem vár rá válaszra, nem ad neki pontot —, hanem
   * a színpad gombjait nyomja meg.
   */
  const [remote, setRemote] = useState(false)
  /** A játék végén kapott hibalista, és a telefonon megőrzött paklik. */
  const [review, setReview] = useState<{ title: string; cards: Flashcard[] } | null>(null)
  const [decks, setDecks] = useState<ReviewDeck[]>(() => loadReviewDecks())
  const [openDeck, setOpenDeck] = useState<{ title: string; cards: Flashcard[] } | null>(null)
  const connection = useRef<RoomConnection | null>(null)

  // Belépés: a kód ismeretében csatlakozunk, és vagy a régi helyünkre
  // jelentkezünk be, vagy új névvel kérünk helyet a tanártól.
  const join = (roomCode: RoomCode, name: string) => {
    if (!isRoomCode(roomCode)) {
      setProblem(t('game.student.badCode'))
      return
    }
    writeAvatarSeed(roomCode, avatar)
    const stored = readSeat(roomCode)
    setSeat(stored)
    setStatus('connecting')
    setProblem(null)
    connection.current?.leave()
    const live = connectRoom({
      code: roomCode,
      role: 'player',
      handlers: {
        status: (next) => {
          if (next === 'open') {
            setStatus('open')
            setUnreachable(false)
          }
          if (next === 'connecting') setStatus((current) => (current === 'open' ? current : 'connecting'))
          if (next === 'closed') setUnreachable(true)
        },
        denied: (reason) => {
          setStatus('denied')
          setProblem(t(`game.devices.denied.${reason}` as never))
        },
        welcome: () => {
          // A tanár dönt a helyről: a meglévő jegyünkkel vagy új névvel kérjük.
          const mine = readSeat(roomCode)
          live.sendReply({
            kind: 'join',
            nickname: mine?.nickname || name,
            // Az oldal a belépés „0. kérdése" (tp#45): a tanár gépe ez alapján
            // sorolja a diákot az egyik vagy a másik bankhoz.
            ...(splitRoom && side ? { side } : {}),
            avatar,
            ...(mine ? { playerId: mine.playerId, secret: mine.secret } : {}),
          })
        },
        // A tanár üzenetei ugyanazon a csatornán jönnek: a hely, az elutasítás
        // és a játék nézete. A `kind` mondja meg, melyik melyik.
        view: (payload) => {
          const message = payload as
            | { kind: 'seat'; playerId: string; secret: string; nickname: string }
            | { kind: 'refused'; message: string }
            | { kind: 'note'; message: string }
            | { kind: 'remote-mode'; on: boolean }
            | { kind: 'view'; view: ClassicView | View | PerilView | ReviewView }
          if (message?.kind === 'seat') {
            const next: Seat = {
              playerId: message.playerId,
              secret: message.secret,
              nickname: message.nickname,
            }
            setSeat(next)
            setNickname(next.nickname)
            writeSeat(roomCode, next)
            setProblem(null)
            return
          }
          if (message?.kind === 'refused') {
            setProblem(message.message)
            // Kitették vagy lezárult a szoba: nincs értelme újrapróbálkozni.
            setStatus('denied')
            connection.current?.leave()
            return
          }
          if (message?.kind === 'remote-mode') {
            // A tanár jelölte ki ezt az eszközt távirányítónak (vagy vette vissza).
            setRemote(message.on)
            return
          }
          if (message?.kind === 'note') {
            setProblem(message.message)
            return
          }
          if (message?.kind === 'view' && message.view) {
            // Csak azt a készletet töltjük le, amit az oktató választott.
            const style = (message.view as { avatarStyle?: string }).avatarStyle
            if (style) applyAvatarStyle(style)
            // A hibalista nem játéknnézet: nem írja felül az eredményt, hanem
            // eltárolódik a telefonon, és az eredményképernyőről nyitható meg.
            if (message.view.mode === 'review') {
              const deck = message.view
              saveReviewDeck({ id: deck.deckId, title: deck.title, cards: deck.cards })
              setReview({ title: deck.title, cards: deck.cards })
              setDecks(loadReviewDecks())
              return
            }
            setView(message.view)
            setSent(null)
          }
        },
      },
    })
    connection.current = live
  }

  useEffect(() => () => connection.current?.leave(), [])

  // A meglévő hely visszavétele (újratöltés, kiesett wifi): ez effekt, nem a
  // render mellékhatása — különben a szigorú mód kétszer nyitna kapcsolatot, és
  // a második azonnal el is zárná az elsőt.
  useEffect(() => {
    if (!isRoomCode(code)) return
    const stored = readSeat(code)
    if (!stored) return
    setNickname(stored.nickname)
    setSeat(stored)
    join(code, stored.nickname)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  // Ha a socket nem nyílik ki, megkérdezzük a relay sima HTTPS-végpontját: ha
  // az elérhető, akkor nem a hálózat halt meg, hanem a WebSocket-frissítést
  // dobja el egy szűrő — ezt a tanárnak meg kell tudnia mondani.
  useEffect(() => {
    if (!unreachable || status === 'open') return
    let live = true
    fetch(relayHealthUrl(), { mode: 'no-cors', cache: 'no-store' })
      .then(() => live && setWhy('blocked'))
      .catch(() => live && setWhy('offline'))
    return () => {
      live = false
    }
  }, [unreachable, status])

  // ── Belépő képernyők ────────────────────────────────────────────────────
  if (!isRoomCode(code)) {
    return (
      <div className="gq-stu">
        <form
          className="gq-stu-card"
          onSubmit={(event) => {
            event.preventDefault()
            const next = cleanRoomCode(typedCode)
            setCode(next)
            if (isRoomCode(next)) join(next, '')
          }}
        >
          <h1>{t('game.student.title')}</h1>
          <p className="gq-hint">{t('game.student.codeHint')}</p>
          <label className="gq-stu-field">
            {t('game.student.code')}
            <input
              inputMode="numeric"
              autoComplete="off"
              maxLength={7}
              value={typedCode}
              onChange={(event) => setTypedCode(event.target.value)}
              placeholder="482 913"
            />
          </label>
          <button type="submit" className="primary-button">
            {t('game.student.continue')}
          </button>
          {problem ? <p className="gq-stu-problem">{problem}</p> : null}
        </form>
        {decks.length > 0 ? (
          <section className="gq-stu-card gq-decks">
            <h2>{t('game.review.saved')}</h2>
            <p className="gq-hint">{t('game.review.savedHint')}</p>
            <ul className="gq-deck-list">
              {decks.map((deck) => (
                <li key={deck.id} className="gq-deck-row">
                  <button
                    type="button"
                    className="gq-deck-open"
                    onClick={() => setOpenDeck({ title: deck.title, cards: deck.cards })}
                  >
                    <strong>{deck.title}</strong>
                    <span>
                      {t(deck.cards.length === 1 ? 'game.review.cardsOne' : 'game.review.cards', {
                        count: deck.cards.length,
                      })}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="gq-deck-drop"
                    aria-label={t('game.review.forget')}
                    onClick={() => setDecks(removeReviewDeck(deck.id))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {openDeck ? (
          <FlashcardDeck
            title={openDeck.title}
            cards={openDeck.cards}
            onExit={() => setOpenDeck(null)}
          />
        ) : null}
      </div>
    )
  }

  const reply = (payload: unknown) => connection.current?.sendReply(payload)

  /** Új figura: a mag a telefonon marad, a tanár gépe azonnal megkapja. */
  const rollAvatar = () => {
    const next = randomAvatarSeed()
    setAvatar(next)
    writeAvatarSeed(code, next)
    if (seat) reply({ kind: 'avatar', seed: next })
  }

  if (!seat || !nickname) {
    return (
      <div className="gq-stu">
        <form
          className="gq-stu-card"
          onSubmit={(event) => {
            event.preventDefault()
            const name = nickname.trim()
            if (name.length < 2) {
              setProblem(t('game.student.nameTooShort'))
              return
            }
            if (splitRoom && !side) {
              setProblem(t('game.split.sideRequired'))
              return
            }
            join(code, name)
          }}
        >
          <h1>{t('game.student.joinTitle')}</h1>
          <AvatarPicker seed={avatar} onRoll={rollAvatar} />
          <p className="gq-hint">{t('game.student.joinHint', { code: code.slice(0, 3) + ' ' + code.slice(3) })}</p>
          {splitRoom ? (
            <fieldset className="gq-stu-sides">
              <legend>{t('game.split.chooseSide')}</legend>
              {(['a', 'b'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  className="gq-stu-side"
                  data-picked={side === option ? 'true' : undefined}
                  aria-pressed={side === option}
                  onClick={() => {
                    setSide(option)
                    // A hiányzó oldal miatti üzenet ne maradjon ott a választás után.
                    setProblem(null)
                  }}
                >
                  {t(`game.split.side.${option}` as never)}
                </button>
              ))}
            </fieldset>
          ) : null}
          <label className="gq-stu-field">
            {t('game.student.nickname')}
            <input
              autoComplete="off"
              maxLength={24}
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              placeholder={t('game.student.nicknamePlaceholder')}
            />
          </label>
          <button type="submit" className="primary-button">
            {t('game.student.join')}
          </button>
          {problem ? <p className="gq-stu-problem">{problem}</p> : null}
          {status === 'connecting' ? <p className="gq-hint">{t('game.student.connecting')}</p> : null}
          {unreachable && status !== 'open' ? (
            <p className="gq-stu-problem">
              {t(why === 'blocked' ? 'game.student.blocked' : 'game.student.unreachable')}
            </p>
          ) : null}
        </form>
      </div>
    )
  }


  if (remote) {
    return (
      <RemoteControl
        view={view && view.mode === 'classic' ? view : null}
        onCommand={(action) => reply({ kind: 'command', action })}
        onClose={() => {
          reply({ kind: 'remote', off: true })
          setRemote(false)
        }}
      />
    )
  }
  if (view) {
    if (view.mode === 'champion') {
      return (
        <DocHyphenateProvider>
          <ChampionStudentGame
            view={view}
            nickname={nickname}
            avatar={avatar}
            onRollAvatar={rollAvatar}
            problem={problem}
            sent={sent?.[0] ?? null}
            onAnswer={(attemptId, choice) => {
              setSent([choice])
              reply({ kind: 'answer', attemptId, choice })
            }}
            onOneAnswer={(attemptId, choice) => {
              setSent([choice])
              reply({ kind: 'one', attemptId, choice })
            }}
            onHelp={(help: Help) => reply({ kind: 'help', help })}
            onPoll={(choice) => reply({ kind: 'poll', choice })}
            onVote={(candidateId) => reply({ kind: 'vote', candidateId })}
          />
        </DocHyphenateProvider>
      )
    }
    if (view.mode === 'peril') {
      return (
        <DocHyphenateProvider>
          <PerilStudentGame
            view={view}
            nickname={nickname}
            avatar={avatar}
            onRollAvatar={rollAvatar}
            problem={problem}
            sent={sent?.[0] ?? null}
            onChooseTeam={(teamId) => reply({ kind: 'team', teamId })}
            onPick={(column, row) => reply({ kind: 'pick', column, row })}
            onBuzz={() => reply({ kind: 'buzz' })}
            onWager={(amount) => reply({ kind: 'wager', amount })}
            onAnswer={(choice) => {
              setSent([choice])
              reply({ kind: 'answer', choice })
            }}
          />
        </DocHyphenateProvider>
      )
    }
    if (view.mode === 'torpedo') {
      return (
        <DocHyphenateProvider>
          <TorpedoStudentGame
            view={view}
            sent={sent}
            nickname={nickname}
            avatar={avatar}
            onRollAvatar={rollAvatar}
            problem={problem}
            reviewCount={review?.cards.length ?? 0}
            onOpenReview={review ? () => setOpenDeck(review) : undefined}
            onTeam={(teamId) => reply({ kind: 'team', teamId })}
            onAnswer={(choices, texts) => {
              setSent(choices)
              reply({
                kind: 'answer',
                choice: choices[0],
                choices,
                ...(texts ? { texts } : {}),
              })
            }}
            onAim={(col, row) => reply({ kind: 'aim', col, row })}
          />
          {openDeck ? (
            <FlashcardDeck
              title={openDeck.title}
              cards={openDeck.cards}
              onExit={() => setOpenDeck(null)}
            />
          ) : null}
        </DocHyphenateProvider>
      )
    }
    return (
      <DocHyphenateProvider>
        <ClassicStudentGame
          view={view}
          sent={sent}
          nickname={nickname}
          avatar={avatar}
          onRollAvatar={rollAvatar}
          problem={problem}
          reviewCount={review?.cards.length ?? 0}
          onOpenReview={review ? () => setOpenDeck(review) : undefined}
          onAnswer={(choices, texts) => {
            setSent(choices)
            reply({
              kind: 'answer',
              choice: choices[0],
              choices,
              ...(texts ? { texts } : {}),
            })
          }}
        />
        {openDeck ? (
          <FlashcardDeck
            title={openDeck.title}
            cards={openDeck.cards}
            onExit={() => setOpenDeck(null)}
          />
        ) : null}
      </DocHyphenateProvider>
    )
  }

  return (
    <ClassicStudentGame
      view={null}
      sent={sent}
      nickname={nickname}
      problem={problem}
      onAnswer={() => undefined}
    />
  )
}
