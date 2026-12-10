import type { Question } from '../types'

export type TorpedoGridSize = 4 | 5 | 6

/** Alapértelmezett rácsszélesség (30+ kérdésnél). */
export const TORPEDO_GRID_SIZE: TorpedoGridSize = 6

/** Táblaméretre szabott hajóméretek, átfedés és érintkezés nélkül elhelyezhető flották. */
export const TORPEDO_FLEETS: Record<TorpedoGridSize, readonly number[]> = {
  4: [2, 2, 1],
  5: [3, 2, 2],
  6: [3, 2, 2, 1],
}

export const TORPEDO_FLEET = TORPEDO_FLEETS[TORPEDO_GRID_SIZE]

export const TORPEDO_COLS = ['A', 'B', 'C', 'D', 'E', 'F'] as const

export type TorpedoTeamId = 'a' | 'b'

export type Coord = {
  col: number
  row: number
}

export type TorpedoShip = {
  id: string
  size: number
  cells: Coord[]
  sunk: boolean
}

export type TorpedoShotResult = 'miss' | 'hit' | 'sunk'

export type TorpedoReceivedShot = {
  col: number
  row: number
  result: TorpedoShotResult
  round: number
  shipId?: string
}

export type TorpedoBoard = {
  size?: TorpedoGridSize
  ships: TorpedoShip[]
  shotsReceived: TorpedoReceivedShot[]
}

export type TorpedoShot = {
  round: number
  shooter: TorpedoTeamId
  target: TorpedoTeamId
  col: number
  row: number
  result: TorpedoShotResult
  shipId?: string
  at: number
}

export type TorpedoPhase = 'LOBBY' | 'QUESTION' | 'REVEAL' | 'AIMING' | 'ENDED'

export type TorpedoPlayer = {
  id: string
  secret: string
  nickname: string
  teamId: TorpedoTeamId
  connected: boolean
  avatar?: string
  rightAnswers: number
  answered: number
}

export type TorpedoAnswer = {
  playerId: string
  teamId: TorpedoTeamId
  choice: number
  choices?: number[]
  texts?: string[]
  right: boolean
  ms: number
}

export type TorpedoTeamSettings = {
  names: [string, string]
  assign: 'auto' | 'manual'
}

export type TorpedoSettings = {
  timerSeconds: number
  shuffleQuestions: boolean
  teams: TorpedoTeamSettings
  avatarStyle?: string
}

export const DEFAULT_TORPEDO_SETTINGS: TorpedoSettings = {
  timerSeconds: 20,
  shuffleQuestions: false,
  teams: {
    names: ['Kék flotta', 'Vörös flotta'],
    assign: 'auto',
  },
}

export type TorpedoSession = {
  mode: 'torpedo'
  version: 1
  code: string
  createdAt: number
  noDevices?: boolean
  title: string
  settings: TorpedoSettings
  questions: Question[]
  boards: Record<TorpedoTeamId, TorpedoBoard>
  players: TorpedoPlayer[]
  phase: TorpedoPhase
  index: number
  answers: TorpedoAnswer[][]
  shots: TorpedoShot[]
  /** Melyik csapat szerzett lövést az aktuális kérdésből. */
  earnedShots: Record<TorpedoTeamId, boolean>
  /** Hány felhasználatlan lövés maradt az aktuális körben csapatonként (0 vagy 1). */
  pendingShots: Record<TorpedoTeamId, number>
  /** Diák-eszközös célzás szavazatai csapatonként (playerId -> koordináta). */
  aimVotes: Record<TorpedoTeamId, Record<string, Coord>>
  openedAt: number | null
  deadline: number | null
  paused: boolean
  pausedRemainingMs: number | null
  winner: TorpedoTeamId | 'draw' | null
  seq: number
}
