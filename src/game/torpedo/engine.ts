import { MAX_PLAYERS, nicknameProblem, normalizeNickname, randomId, type Clock, type Result } from '../engine'
import { answerIsRight, MAX_TEXT_LENGTH } from '../classic/engine'
import type { Question } from '../types'
import {
  allShipsSunk,
  applyShotToBoard,
  boardSizeForQuestions,
  boardSizeOf,
  coordKey,
  countHits,
  countSunkShips,
  createTorpedoBoard,
  hasShotAt,
  inBounds,
  oppositeTeam,
} from './board'
import {
  DEFAULT_TORPEDO_SETTINGS,
  type Coord,
  type TorpedoPlayer,
  type TorpedoSession,
  type TorpedoSettings,
  type TorpedoTeamId,
} from './types'

const ok: Result = { ok: true }
const no = (message: string): Result => ({ ok: false, message })
const systemClock: Clock = { now: () => Date.now(), random: () => Math.random() }

export function createTorpedoSession(input: {
  code: string
  title: string
  questions: Question[]
  settings?: Partial<TorpedoSettings>
  noDevices?: boolean
  clock?: Clock
}): TorpedoSession {
  const clock = input.clock ?? systemClock
  const teams = {
    names: input.settings?.teams?.names ?? DEFAULT_TORPEDO_SETTINGS.teams.names,
    assign: input.settings?.teams?.assign ?? DEFAULT_TORPEDO_SETTINGS.teams.assign,
  } as TorpedoSettings['teams']

  const settings: TorpedoSettings = {
    ...DEFAULT_TORPEDO_SETTINGS,
    ...input.settings,
    teams: {
      names: [
        teams.names[0].trim() || DEFAULT_TORPEDO_SETTINGS.teams.names[0],
        teams.names[1].trim() || DEFAULT_TORPEDO_SETTINGS.teams.names[1],
      ],
      assign: teams.assign,
    },
  }

  const questions = input.questions.map((q) => ({ ...q, choices: [...q.choices] }))
  if (settings.shuffleQuestions) {
    for (let i = questions.length - 1; i > 0; i--) {
      const j = Math.floor(clock.random() * (i + 1))
      ;[questions[i], questions[j]] = [questions[j]!, questions[i]!]
    }
  }

  const boardSize = boardSizeForQuestions(questions.length)

  return {
    mode: 'torpedo',
    version: 1,
    code: input.code,
    createdAt: clock.now(),
    ...(input.noDevices ? { noDevices: true } : {}),
    title: input.title,
    settings,
    questions,
    boards: {
      a: createTorpedoBoard(boardSize, clock.random),
      b: createTorpedoBoard(boardSize, clock.random),
    },
    players: [],
    phase: 'LOBBY',
    index: 0,
    answers: [],
    shots: [],
    earnedShots: { a: false, b: false },
    pendingShots: { a: 0, b: 0 },
    aimVotes: { a: {}, b: {} },
    openedAt: null,
    deadline: null,
    paused: false,
    pausedRemainingMs: null,
    winner: null,
    seq: 0,
  }
}

export class TorpedoEngine {
  session: TorpedoSession
  readonly clock: Clock
  readonly kicked = new Set<string>()

  constructor(session: TorpedoSession, clock: Clock = systemClock) {
    this.session = session
    this.clock = clock
    for (const player of session.players) player.connected = false
  }

  private changed(): Result {
    this.session.seq += 1
    return ok
  }

  player(id: string): TorpedoPlayer | undefined {
    return this.session.players.find((p) => p.id === id)
  }

  get question(): Question | undefined {
    return this.session.questions[this.session.index]
  }

  private smallerTeam(): TorpedoTeamId {
    const countA = this.session.players.filter((p) => p.teamId === 'a').length
    const countB = this.session.players.filter((p) => p.teamId === 'b').length
    return countA <= countB ? 'a' : 'b'
  }

  // ── Csatlakozás és csapatok ────────────────────────────────────────────

  join(input: {
    playerId?: string
    secret?: string
    nickname: string
    avatar?: string
    preferredTeam?: TorpedoTeamId
  }): { ok: true; player: TorpedoPlayer; rejoined: boolean } | { ok: false; message: string } {
    const s = this.session
    if (s.noDevices) return { ok: false, message: 'No student devices in this game.' }
    if (input.playerId && this.kicked.has(input.playerId)) {
      return { ok: false, message: 'Your teacher removed you from this game.' }
    }
    const existing = input.playerId ? this.player(input.playerId) : undefined
    if (existing) {
      if (existing.secret !== input.secret) {
        return { ok: false, message: 'That seat belongs to another device.' }
      }
      existing.connected = true
      if (input.avatar && !existing.avatar) existing.avatar = input.avatar
      this.changed()
      return { ok: true, player: existing, rejoined: true }
    }
    if (s.phase === 'ENDED') return { ok: false, message: 'This game has ended.' }
    if (s.players.length >= MAX_PLAYERS) {
      return { ok: false, message: `This game is full (${MAX_PLAYERS} players).` }
    }
    const nickname = normalizeNickname(input.nickname)
    const problem = nicknameProblem(
      nickname,
      s.players.map((p) => p.nickname),
    )
    if (problem) return { ok: false, message: problem }

    const teamId: TorpedoTeamId =
      s.settings.teams.assign === 'manual' && (input.preferredTeam === 'a' || input.preferredTeam === 'b')
        ? input.preferredTeam
        : this.smallerTeam()

    const player: TorpedoPlayer = {
      id: randomId(this.clock.random),
      secret: randomId(this.clock.random),
      nickname,
      teamId,
      connected: true,
      ...(input.avatar ? { avatar: input.avatar } : {}),
      rightAnswers: 0,
      answered: 0,
    }
    s.players.push(player)
    this.changed()
    return { ok: true, player, rejoined: false }
  }

  chooseTeam(playerId: string, teamId: string): Result {
    const s = this.session
    if (s.phase !== 'LOBBY') return no('The game has already started.')
    if (s.settings.teams.assign !== 'manual') return no('Teams are assigned automatically.')
    const player = this.player(playerId)
    if (!player) return no('Join the game first.')
    if (teamId !== 'a' && teamId !== 'b') return no('Pick a valid team.')
    player.teamId = teamId
    return this.changed()
  }

  movePlayer(playerId: string, teamId: TorpedoTeamId): Result {
    const player = this.player(playerId)
    if (!player) return no('No player with that name.')
    player.teamId = teamId
    return this.changed()
  }

  renameTeams(nameA: string, nameB: string): Result {
    const a = nameA.trim()
    const b = nameB.trim()
    if (!a || !b) return no('Give each team a name.')
    this.session.settings.teams.names = [a, b]
    return this.changed()
  }

  setAvatar(playerId: string, seed: string): Result {
    const player = this.player(playerId)
    if (!player) return no('Join the game first.')
    player.avatar = seed
    return this.changed()
  }

  setConnected(playerId: string, connected: boolean) {
    const player = this.player(playerId)
    if (!player) return
    player.connected = connected
    if (!connected && this.session.phase === 'QUESTION') this.closeIfAllIn()
    this.changed()
  }

  kick(playerId: string): Result {
    const index = this.session.players.findIndex((p) => p.id === playerId)
    if (index === -1) return no('No player with that name.')
    this.session.players.splice(index, 1)
    this.kicked.add(playerId)
    delete this.session.aimVotes.a[playerId]
    delete this.session.aimVotes.b[playerId]
    if (this.session.phase === 'QUESTION') this.closeIfAllIn()
    return this.changed()
  }

  // ── Játékmenet ─────────────────────────────────────────────────────────

  start(): Result {
    const s = this.session
    if (s.phase !== 'LOBBY') return no('The game has already started.')
    if (s.questions.length === 0) return no('There are no playable questions in this bank.')
    return this.open(0)
  }

  private open(index: number): Result {
    const s = this.session
    s.index = index
    s.answers[index] = []
    s.earnedShots = { a: false, b: false }
    s.pendingShots = { a: 0, b: 0 }
    s.aimVotes = { a: {}, b: {} }
    s.openedAt = this.clock.now()
    s.deadline = s.noDevices ? null : s.openedAt + s.settings.timerSeconds * 1000
    s.paused = false
    s.pausedRemainingMs = null
    s.phase = 'QUESTION'
    return this.changed()
  }

  submitAnswer(playerId: string, choices: number[], texts: string[] = []): Result {
    const s = this.session
    const question = this.question
    if (s.phase !== 'QUESTION' || !question) return no('Wait for the next question.')
    const player = this.player(playerId)
    if (!player) return no('Join the game first.')
    const answers = s.answers[s.index]!
    if (answers.some((a) => a.playerId === playerId)) return no('You’ve already answered.')
    const ms = Math.max(0, this.clock.now() - (s.openedAt ?? this.clock.now()))

    if (question.blanks || question.accepted) {
      const wanted = question.blanks ? question.blanks.length : 1
      const given = texts.map((text) => text.slice(0, MAX_TEXT_LENGTH).trim())
      if (given.length !== wanted || given.some((text) => !text)) return no('Write your answer first.')
      const right = answerIsRight(question, [], given)
      answers.push({ playerId, teamId: player.teamId, choice: -1, texts: given, right, ms })
      player.answered += 1
      if (right) player.rightAnswers += 1
      this.closeIfAllIn()
      return this.changed()
    }

    const sequence = !!question.correctOrder || !!question.matches
    const picked = sequence ? [...choices] : [...new Set(choices)].sort((a, b) => a - b)
    if (picked.length === 0) return no('Pick one of the answers.')
    if (question.matches && picked.length !== question.matches.length) {
      return no('Match every one of them.')
    }
    if (picked.some((choice) => !Number.isInteger(choice) || choice < 0 || choice >= question.choices.length)) {
      return no('Pick one of the answers.')
    }

    const right = answerIsRight(question, picked)
    answers.push({ playerId, teamId: player.teamId, choice: picked[0]!, choices: picked, right, ms })
    player.answered += 1
    if (right) player.rightAnswers += 1
    this.closeIfAllIn()
    return this.changed()
  }

  private closeIfAllIn() {
    const s = this.session
    const answered = new Set(s.answers[s.index]!.map((a) => a.playerId))
    const connected = s.players.filter((p) => p.connected)
    if (connected.length > 0 && connected.every((p) => answered.has(p.id))) {
      this.reveal()
    }
  }

  lock(): Result {
    if (this.session.phase !== 'QUESTION') return no('No question is open.')
    this.reveal()
    return this.changed()
  }

  private reveal() {
    const s = this.session
    s.phase = 'REVEAL'
    s.deadline = null
    s.paused = false
    s.pausedRemainingMs = null

    if (s.noDevices) {
      s.earnedShots = { a: false, b: false }
      s.pendingShots = { a: 0, b: 0 }
      return
    }

    const roundAnswers = s.answers[s.index] ?? []
    for (const teamId of ['a', 'b'] as const) {
      const teamAnswers = roundAnswers.filter((a) => a.teamId === teamId)
      const right = teamAnswers.filter((a) => a.right).length
      const wrong = teamAnswers.filter((a) => !a.right).length
      const earned = right > wrong
      s.earnedShots[teamId] = earned
      s.pendingShots[teamId] = earned ? 1 : 0
    }
  }

  /**
   * Kivetítőn (vagy tanári felülbírálásként): a tanár kijelöli, melyik csapat(ok)
   * válaszoltak helyesen. Ha legalább az egyik fél lőhet, azonnal a célzásba lép;
   * ha egyik sem, a következő kérdésre (vagy a játék végére) lép.
   */
  awardShots(choice: 'a' | 'b' | 'both' | 'none'): Result {
    const s = this.session
    if (s.phase !== 'REVEAL') return no('Show the answer first.')
    if (choice === 'none') {
      s.earnedShots = { a: false, b: false }
      s.pendingShots = { a: 0, b: 0 }
      return this.advanceOrEnd()
    }
    const aEarned = choice === 'a' || choice === 'both'
    const bEarned = choice === 'b' || choice === 'both'
    s.earnedShots = { a: aEarned, b: bEarned }
    s.pendingShots = { a: aEarned ? 1 : 0, b: bEarned ? 1 : 0 }
    s.aimVotes = { a: {}, b: {} }
    s.phase = 'AIMING'
    return this.changed()
  }

  /** Diák-eszközös módban a felfedés után vagy továbblép a lövésbe, vagy a következő kérdésre. */
  continueFromReveal(): Result {
    const s = this.session
    if (s.phase !== 'REVEAL') return no('Show the answer first.')
    if (s.pendingShots.a + s.pendingShots.b > 0) {
      s.aimVotes = { a: {}, b: {} }
      s.phase = 'AIMING'
      return this.changed()
    }
    return this.advanceOrEnd()
  }

  // ── Célzás és lövés ────────────────────────────────────────────────────

  castAimVote(playerId: string, col: number, row: number): Result {
    const s = this.session
    if (s.phase !== 'AIMING') return no('Wait for the aiming phase.')
    const player = this.player(playerId)
    if (!player) return no('Join the game first.')
    if (s.pendingShots[player.teamId] <= 0) return no('Your team has no shot this round.')
    const targetBoard = s.boards[oppositeTeam(player.teamId)]
    if (!inBounds(col, row, boardSizeOf(targetBoard))) return no('Pick a square on the grid.')
    if (hasShotAt(targetBoard, col, row)) return no('That square has already been shot.')

    s.aimVotes[player.teamId][playerId] = { col, row }
    return this.changed()
  }

  topVotedCoord(teamId: TorpedoTeamId): Coord | null {
    const s = this.session
    const targetBoard = s.boards[oppositeTeam(teamId)]
    const size = boardSizeOf(targetBoard)
    const counts = new Map<string, { coord: Coord; count: number; order: number }>()
    let order = 0
    for (const coord of Object.values(s.aimVotes[teamId])) {
      if (!inBounds(coord.col, coord.row, size) || hasShotAt(targetBoard, coord.col, coord.row)) continue
      const key = coordKey(coord.col, coord.row)
      const entry = counts.get(key)
      if (entry) {
        entry.count += 1
      } else {
        counts.set(key, { coord, count: 1, order })
        order += 1
      }
    }
    if (counts.size === 0) return null
    const sorted = [...counts.values()].sort((x, y) => y.count - x.count || x.order - y.order)
    return sorted[0]!.coord
  }

  fireTeamVote(teamId: TorpedoTeamId): Result {
    const coord = this.topVotedCoord(teamId)
    if (!coord) return no('No target selected yet.')
    return this.fireShot(teamId, coord.col, coord.row)
  }

  fireShot(shooter: TorpedoTeamId, col: number, row: number): Result {
    const s = this.session
    if (s.phase !== 'AIMING') return no('Wait for the aiming phase.')
    if (s.pendingShots[shooter] <= 0) return no('This team has no shot left in this round.')
    const target = oppositeTeam(shooter)
    const targetBoard = s.boards[target]
    if (!inBounds(col, row, boardSizeOf(targetBoard))) return no('Pick a square on the grid.')
    if (hasShotAt(targetBoard, col, row)) return no('That square has already been shot.')

    const applied = applyShotToBoard(targetBoard, col, row, s.index + 1)
    s.shots.push({
      round: s.index + 1,
      shooter,
      target,
      col,
      row,
      result: applied.result,
      ...(applied.ship ? { shipId: applied.ship.id } : {}),
      at: this.clock.now(),
    })

    s.pendingShots[shooter] = 0
    s.aimVotes[shooter] = {}

    if (s.pendingShots.a === 0 && s.pendingShots.b === 0) {
      const aLostAll = allShipsSunk(s.boards.a)
      const bLostAll = allShipsSunk(s.boards.b)
      if (aLostAll && bLostAll) {
        s.winner = 'draw'
        s.phase = 'ENDED'
      } else if (bLostAll) {
        s.winner = 'a'
        s.phase = 'ENDED'
      } else if (aLostAll) {
        s.winner = 'b'
        s.phase = 'ENDED'
      }
    }

    return this.changed()
  }

  next(): Result {
    const s = this.session
    if (s.phase === 'REVEAL') return this.continueFromReveal()
    if (s.phase !== 'AIMING') return no('Show the answer first.')
    if (s.pendingShots.a > 0 || s.pendingShots.b > 0) return no('Finish firing the earned shots first.')
    return this.advanceOrEnd()
  }

  private advanceOrEnd(): Result {
    const s = this.session
    if (s.index + 1 < s.questions.length) {
      return this.open(s.index + 1)
    }

    const aSunk = countSunkShips(s.boards.b)
    const bSunk = countSunkShips(s.boards.a)
    if (aSunk !== bSunk) {
      s.winner = aSunk > bSunk ? 'a' : 'b'
    } else {
      const aHits = countHits(s.boards.b)
      const bHits = countHits(s.boards.a)
      if (aHits !== bHits) {
        s.winner = aHits > bHits ? 'a' : 'b'
      } else {
        s.winner = 'draw'
      }
    }
    s.phase = 'ENDED'
    s.deadline = null
    return this.changed()
  }

  // ── Időzítő és befejezés ──────────────────────────────────────────────

  pause(): Result {
    const s = this.session
    if (s.phase !== 'QUESTION' || s.deadline === null) return no('You can pause while a question is open.')
    s.pausedRemainingMs = Math.max(0, s.deadline - this.clock.now())
    s.deadline = null
    s.paused = true
    return this.changed()
  }

  resume(): Result {
    const s = this.session
    if (!s.paused) return no('The game isn’t paused.')
    const remaining = Math.max(3000, s.pausedRemainingMs ?? 0)
    s.deadline = s.phase === 'QUESTION' ? this.clock.now() + remaining : null
    s.pausedRemainingMs = null
    s.paused = false
    return this.changed()
  }

  tick(): boolean {
    const s = this.session
    if (s.noDevices || s.phase !== 'QUESTION' || s.deadline === null || this.clock.now() < s.deadline) {
      return false
    }
    this.reveal()
    this.changed()
    return true
  }

  endSession(): Result {
    const s = this.session
    if (s.winner === null) {
      const aSunk = countSunkShips(s.boards.b)
      const bSunk = countSunkShips(s.boards.a)
      if (aSunk !== bSunk) {
        s.winner = aSunk > bSunk ? 'a' : 'b'
      } else {
        const aHits = countHits(s.boards.b)
        const bHits = countHits(s.boards.a)
        s.winner = aHits === bHits ? 'draw' : aHits > bHits ? 'a' : 'b'
      }
    }
    s.phase = 'ENDED'
    s.deadline = null
    return this.changed()
  }
}
