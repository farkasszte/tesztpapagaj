import {
  TORPEDO_COLS,
  TORPEDO_FLEETS,
  TORPEDO_GRID_SIZE,
  type Coord,
  type TorpedoBoard,
  type TorpedoGridSize,
  type TorpedoShip,
  type TorpedoShotResult,
  type TorpedoTeamId,
} from './types'

export const TOTAL_SHIP_CELLS = TORPEDO_FLEETS[TORPEDO_GRID_SIZE].reduce((sum, size) => sum + size, 0)

/**
 * A kérdésszámból tízesekre kerekítéssel határozza meg a tábla oldalhosszát:
 * ~10 kérdés (0–14) -> 4×4, ~20 kérdés (15–24) -> 5×5, ~30+ kérdés (25+) -> 6×6.
 */
export function boardSizeForQuestions(questionCount: number): TorpedoGridSize {
  const tens = Math.round(questionCount / 10)
  if (tens <= 1) return 4
  if (tens === 2) return 5
  return 6
}

export function fleetForSize(size: TorpedoGridSize): readonly number[] {
  return TORPEDO_FLEETS[size]
}

export function coordKey(col: number, row: number): string {
  return `${col},${row}`
}

export function coordLabel(col: number, row: number): string {
  const letter = TORPEDO_COLS[col] ?? '?'
  return `${letter}${row + 1}`
}

export function inBounds(col: number, row: number, size: number = TORPEDO_GRID_SIZE): boolean {
  return (
    Number.isInteger(col) &&
    Number.isInteger(row) &&
    col >= 0 &&
    col < size &&
    row >= 0 &&
    row < size
  )
}

export function oppositeTeam(teamId: TorpedoTeamId): TorpedoTeamId {
  return teamId === 'a' ? 'b' : 'a'
}

/**
 * Igaz, ha a két cella megegyezik vagy oldal/átló szerint szomszédos:
 * így a hajók nem érnek össze még sarkukkal sem.
 */
function touchesOrOverlaps(a: Coord, b: Coord): boolean {
  return Math.abs(a.col - b.col) <= 1 && Math.abs(a.row - b.row) <= 1
}

function tryRandomFleet(size: TorpedoGridSize, random: () => number): TorpedoShip[] | null {
  const fleet = fleetForSize(size)
  const ships: TorpedoShip[] = []
  const occupied: Coord[] = []

  for (let s = 0; s < fleet.length; s += 1) {
    const shipSize = fleet[s]!
    const candidates: Coord[][] = []

    for (let horizontal = 0; horizontal <= 1; horizontal += 1) {
      const maxCol = horizontal ? size - shipSize : size - 1
      const maxRow = horizontal ? size - 1 : size - shipSize
      for (let row = 0; row <= maxRow; row += 1) {
        for (let col = 0; col <= maxCol; col += 1) {
          const cells: Coord[] = Array.from({ length: shipSize }, (_, offset) => ({
            col: col + (horizontal ? offset : 0),
            row: row + (horizontal ? 0 : offset),
          }))
          const clear = cells.every((cell) => !occupied.some((used) => touchesOrOverlaps(cell, used)))
          if (clear) candidates.push(cells)
        }
      }
    }

    if (candidates.length === 0) return null
    const pick = candidates[Math.floor(random() * candidates.length)]!
    ships.push({
      id: `ship-${s + 1}`,
      size: shipSize,
      cells: pick,
      sunk: false,
    })
    occupied.push(...pick)
  }

  return ships
}

const FALLBACK_COORDS: Record<TorpedoGridSize, readonly Coord[][]> = {
  4: [
    [
      { col: 0, row: 0 },
      { col: 1, row: 0 },
    ],
    [
      { col: 0, row: 3 },
      { col: 1, row: 3 },
    ],
    [{ col: 3, row: 3 }],
  ],
  5: [
    [
      { col: 0, row: 0 },
      { col: 1, row: 0 },
      { col: 2, row: 0 },
    ],
    [
      { col: 4, row: 0 },
      { col: 4, row: 1 },
    ],
    [
      { col: 0, row: 4 },
      { col: 1, row: 4 },
    ],
  ],
  6: [
    [
      { col: 0, row: 0 },
      { col: 1, row: 0 },
      { col: 2, row: 0 },
    ],
    [
      { col: 4, row: 0 },
      { col: 5, row: 0 },
    ],
    [
      { col: 0, row: 2 },
      { col: 1, row: 2 },
    ],
    [{ col: 5, row: 5 }],
  ],
}

export function generateFleet(
  sizeOrRandom: TorpedoGridSize | (() => number) = TORPEDO_GRID_SIZE,
  maybeRandom: () => number = Math.random,
): TorpedoShip[] {
  const size: TorpedoGridSize = typeof sizeOrRandom === 'number' ? sizeOrRandom : TORPEDO_GRID_SIZE
  const random = typeof sizeOrRandom === 'function' ? sizeOrRandom : maybeRandom

  for (let attempt = 0; attempt < 200; attempt += 1) {
    const fleet = tryRandomFleet(size, random)
    if (fleet) return fleet
  }
  return FALLBACK_COORDS[size].map((cells, index) => ({
    id: `ship-${index + 1}`,
    size: cells.length,
    cells: cells.map((cell) => ({ ...cell })),
    sunk: false,
  }))
}

export function createTorpedoBoard(
  sizeOrRandom: TorpedoGridSize | (() => number) = TORPEDO_GRID_SIZE,
  maybeRandom: () => number = Math.random,
): TorpedoBoard {
  const size: TorpedoGridSize = typeof sizeOrRandom === 'number' ? sizeOrRandom : TORPEDO_GRID_SIZE
  const random = typeof sizeOrRandom === 'function' ? sizeOrRandom : maybeRandom
  return {
    size,
    ships: generateFleet(size, random),
    shotsReceived: [],
  }
}

export function boardSizeOf(board: TorpedoBoard): TorpedoGridSize {
  return board.size ?? TORPEDO_GRID_SIZE
}

export function hasShotAt(board: TorpedoBoard, col: number, row: number): boolean {
  return board.shotsReceived.some((shot) => shot.col === col && shot.row === row)
}

export function applyShotToBoard(
  board: TorpedoBoard,
  col: number,
  row: number,
  round: number,
): { result: TorpedoShotResult; ship?: TorpedoShip } {
  const hitShip = board.ships.find((ship) => ship.cells.some((cell) => cell.col === col && cell.row === row))
  if (!hitShip) {
    board.shotsReceived.push({ col, row, result: 'miss', round })
    return { result: 'miss' }
  }

  const hitKeys = new Set(
    board.shotsReceived
      .filter((shot) => shot.result !== 'miss')
      .map((shot) => coordKey(shot.col, shot.row)),
  )
  hitKeys.add(coordKey(col, row))

  const allHit = hitShip.cells.every((cell) => hitKeys.has(coordKey(cell.col, cell.row)))
  const result: TorpedoShotResult = allHit ? 'sunk' : 'hit'
  if (allHit) {
    hitShip.sunk = true
  }

  board.shotsReceived.push({ col, row, result, round, shipId: hitShip.id })
  return { result, ship: hitShip }
}

export function countHits(board: TorpedoBoard): number {
  return board.shotsReceived.filter((shot) => shot.result !== 'miss').length
}

export function countSunkShips(board: TorpedoBoard): number {
  return board.ships.filter((ship) => ship.sunk).length
}

export function allShipsSunk(board: TorpedoBoard): boolean {
  return board.ships.length > 0 && board.ships.every((ship) => ship.sunk)
}
