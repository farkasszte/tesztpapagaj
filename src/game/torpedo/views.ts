import { richShown, type RichQuestion } from '../rich-text'
import {
  coordKey,
  countHits,
  countSunkShips,
  oppositeTeam,
  TOTAL_SHIP_CELLS,
} from './board'
import {
  TORPEDO_FLEET,
  TORPEDO_GRID_SIZE,
  type Coord,
  type TorpedoBoard,
  type TorpedoPhase,
  type TorpedoReceivedShot,
  type TorpedoSession,
  type TorpedoShip,
  type TorpedoShot,
  type TorpedoTeamId,
} from './types'

export type TorpedoCellVote = {
  col: number
  row: number
  count: number
}

export type TorpedoBoardView = {
  size: number
  shots: TorpedoReceivedShot[]
  /**
   * Színpadon és ellenséges nézeten játék közben CSAK az elsüllyedt hajók látszanak;
   * a játék végén minden hajó felfedésre kerül.
   */
  ships: TorpedoShip[]
  hits: number
  sunk: number
  totalShips: number
  totalShipCells: number
  votes: TorpedoCellVote[]
}

export type TorpedoTeamView = {
  id: TorpedoTeamId
  name: string
  players: { id: string; nickname: string; connected: boolean; avatar?: string }[]
  earnedShot: boolean
  pendingShots: number
  /** Hány csapattag válaszolt jól / rosszul az aktuális kérdésre (csak REVEAL után részletezve). */
  rightInRound: number
  wrongInRound: number
  answeredInRound: number
  board: TorpedoBoardView
}

export type TorpedoQuestionView = {
  id: string
  number: number
  total: number
  prompt: string
  choices: string[]
  rich: RichQuestion | null
  answered: number
  answering: number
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

export type TorpedoStageView = {
  mode: 'torpedo'
  seq: number
  code: string
  title: string
  phase: TorpedoPhase
  paused: boolean
  noDevices: boolean
  assign: 'auto' | 'manual'
  avatarStyle?: string
  teams: {
    a: TorpedoTeamView
    b: TorpedoTeamView
  }
  question: TorpedoQuestionView | null
  /** A legutóbb leadott lövések az aktuális körben. */
  roundShots: TorpedoShot[]
  winner: TorpedoTeamId | 'draw' | null
}

export type TorpedoStudentView = {
  mode: 'torpedo'
  seq: number
  code: string
  title: string
  phase: TorpedoPhase
  paused: boolean
  assign: 'auto' | 'manual'
  avatarStyle?: string
  roster: { id: string; nickname: string; teamId: TorpedoTeamId; connected: boolean; avatar?: string }[]
  teams: {
    a: { name: string; sunkEnemy: number; enemyHits: number; pendingShots: number }
    b: { name: string; sunkEnemy: number; enemyHits: number; pendingShots: number }
  }
  question: TorpedoQuestionView | null
  winner: TorpedoTeamId | 'draw' | null
  me: {
    id: string
    nickname: string
    teamId: TorpedoTeamId
    teamName: string
    canAnswer: boolean
    canAim: boolean
    myVote: Coord | null
    answer: number | null
    answers: number[] | null
    texts: string[] | null
    right: boolean | null
    rightAnswers: number
    answered: number
    /** Csak saját flotta látható; a célpont táblán SOHA nem szerepelnek az ellenséges ép hajók. */
    ownBoard: TorpedoBoardView
    targetBoard: TorpedoBoardView
  }
}

function summarizeVotes(votes: Record<string, Coord>): TorpedoCellVote[] {
  const tally = new Map<string, TorpedoCellVote>()
  for (const coord of Object.values(votes)) {
    const key = coordKey(coord.col, coord.row)
    const entry = tally.get(key)
    if (entry) entry.count += 1
    else tally.set(key, { col: coord.col, row: coord.row, count: 1 })
  }
  return [...tally.values()].sort((x, y) => y.count - x.count)
}

function buildBoardView(
  board: TorpedoBoard,
  options: { revealAll: boolean; votes: Record<string, Coord> },
): TorpedoBoardView {
  const ships = options.revealAll
    ? board.ships.map((ship) => ({
        ...ship,
        cells: ship.cells.map((c) => ({ ...c })),
      }))
    : board.ships
        .filter((ship) => ship.sunk)
        .map((ship) => ({
          ...ship,
          cells: ship.cells.map((c) => ({ ...c })),
        }))
  return {
    size: TORPEDO_GRID_SIZE,
    shots: board.shotsReceived.map((s) => ({ ...s })),
    ships,
    hits: countHits(board),
    sunk: countSunkShips(board),
    totalShips: TORPEDO_FLEET.length,
    totalShipCells: TOTAL_SHIP_CELLS,
    votes: summarizeVotes(options.votes),
  }
}

function buildQuestionView(s: TorpedoSession, now: number): TorpedoQuestionView | null {
  const q = s.questions[s.index]
  if (!q || s.phase === 'LOBBY') return null
  const revealed = s.phase === 'REVEAL' || s.phase === 'AIMING' || s.phase === 'ENDED'
  const answers = s.answers[s.index] ?? []
  const answering = s.players.filter((p) => p.connected).length
  const remainingMs = s.noDevices
    ? null
    : s.phase === 'QUESTION' && s.deadline !== null
      ? Math.max(0, s.deadline - now)
      : s.paused && s.pausedRemainingMs !== null
        ? s.pausedRemainingMs
        : null

  return {
    id: q.id,
    number: s.index + 1,
    total: s.questions.length,
    prompt: q.prompt,
    choices: q.choices,
    rich: richShown(q, true, revealed),
    answered: answers.length,
    answering,
    remainingMs,
    correct: revealed ? q.correct : null,
    correctChoices: revealed ? (q.correctChoices ?? null) : null,
    multi: (q.correctChoices?.length ?? 0) > 0,
    ordered: !!q.correctOrder,
    matching: !!q.matches,
    prompts: q.prompts ?? null,
    matchAnswers: revealed ? (q.matches ?? null) : null,
    correctOrder: revealed ? (q.correctOrder ?? null) : null,
    textEntry: !!q.blanks || !!q.accepted,
    gaps: q.blanks ? q.blanks.length : q.accepted ? 1 : 0,
    rightBlanks: revealed ? (q.blanks ?? null) : null,
    accepted: revealed ? (q.accepted ?? null) : null,
    explanation: revealed ? (q.explanation ?? null) : null,
  }
}

export function buildTorpedoStageView(s: TorpedoSession, now = Date.now()): TorpedoStageView {
  const revealed = s.phase === 'REVEAL' || s.phase === 'AIMING' || s.phase === 'ENDED'
  const ends = s.phase === 'ENDED'
  const roundAnswers = s.answers[s.index] ?? []

  const teamView = (teamId: TorpedoTeamId): TorpedoTeamView => {
    const enemyVotes = s.aimVotes[oppositeTeam(teamId)]
    const teamAnswers = roundAnswers.filter((a) => a.teamId === teamId)
    return {
      id: teamId,
      name: s.settings.teams.names[teamId === 'a' ? 0 : 1],
      players: s.players
        .filter((p) => p.teamId === teamId)
        .map((p) => ({
          id: p.id,
          nickname: p.nickname,
          connected: p.connected,
          ...(p.avatar ? { avatar: p.avatar } : {}),
        })),
      earnedShot: s.earnedShots[teamId],
      pendingShots: s.pendingShots[teamId],
      rightInRound: revealed ? teamAnswers.filter((a) => a.right).length : 0,
      wrongInRound: revealed ? teamAnswers.filter((a) => !a.right).length : 0,
      answeredInRound: teamAnswers.length,
      board: buildBoardView(s.boards[teamId], { revealAll: ends, votes: enemyVotes }),
    }
  }

  return {
    mode: 'torpedo',
    seq: s.seq,
    code: s.code,
    title: s.title,
    phase: s.phase,
    paused: s.paused,
    noDevices: !!s.noDevices,
    assign: s.settings.teams.assign,
    ...(s.settings.avatarStyle ? { avatarStyle: s.settings.avatarStyle } : {}),
    teams: {
      a: teamView('a'),
      b: teamView('b'),
    },
    question: buildQuestionView(s, now),
    roundShots: s.shots.filter((shot) => shot.round === s.index + 1),
    winner: s.winner,
  }
}

export function buildTorpedoStudentView(
  s: TorpedoSession,
  playerId: string,
  now = Date.now(),
): TorpedoStudentView | null {
  const player = s.players.find((p) => p.id === playerId)
  if (!player) return null

  const revealed = s.phase === 'REVEAL' || s.phase === 'AIMING' || s.phase === 'ENDED'
  const ends = s.phase === 'ENDED'
  const roundAnswers = s.answers[s.index] ?? []
  const mine = roundAnswers.find((a) => a.playerId === player.id)
  const enemy = oppositeTeam(player.teamId)

  return {
    mode: 'torpedo',
    seq: s.seq,
    code: s.code,
    title: s.title,
    phase: s.phase,
    paused: s.paused,
    assign: s.settings.teams.assign,
    ...(s.settings.avatarStyle ? { avatarStyle: s.settings.avatarStyle } : {}),
    roster: s.players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      teamId: p.teamId,
      connected: p.connected,
      ...(p.avatar ? { avatar: p.avatar } : {}),
    })),
    teams: {
      a: {
        name: s.settings.teams.names[0],
        sunkEnemy: countSunkShips(s.boards.b),
        enemyHits: countHits(s.boards.b),
        pendingShots: s.pendingShots.a,
      },
      b: {
        name: s.settings.teams.names[1],
        sunkEnemy: countSunkShips(s.boards.a),
        enemyHits: countHits(s.boards.a),
        pendingShots: s.pendingShots.b,
      },
    },
    question: buildQuestionView(s, now),
    winner: s.winner,
    me: {
      id: player.id,
      nickname: player.nickname,
      teamId: player.teamId,
      teamName: s.settings.teams.names[player.teamId === 'a' ? 0 : 1],
      canAnswer: s.phase === 'QUESTION' && !mine,
      canAim: s.phase === 'AIMING' && s.pendingShots[player.teamId] > 0,
      myVote: s.aimVotes[player.teamId][player.id] ?? null,
      answer: mine ? mine.choice : null,
      answers: mine ? (mine.choices ?? [mine.choice]) : null,
      texts: mine?.texts ?? null,
      right: mine ? (revealed ? mine.right : null) : null,
      rightAnswers: player.rightAnswers,
      answered: player.answered,
      ownBoard: buildBoardView(s.boards[player.teamId], { revealAll: true, votes: s.aimVotes[enemy] }),
      targetBoard: buildBoardView(s.boards[enemy], { revealAll: ends, votes: s.aimVotes[player.teamId] }),
    },
  }
}
