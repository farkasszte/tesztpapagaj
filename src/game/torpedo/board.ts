import {
  TORPEDO_COLS,
  TORPEDO_FLEET,
  TORPEDO_GRID_SIZE,
  type Coord,
  type TorpedoBoard,
  type TorpedoShip,
  type TorpedoShotResult,
  type TorpedoTeamId,
} from './types'

export const TOTAL_SHIP_CELLS = TORPEDO_FLEET.reduce((sum, size) => sum + size, 0)

export function coordKey(col: number, row: number): string {
  return `${col},${row}`
}

export function coordLabel(col: number, row: number): string {
  const letter = TORPEDO_COLS[col] ?? '?'
  return `${letter}${row + 1}`
}

export function inBounds(col: number, row: number): boolean {
  return (
    Number.isInteger(col) &&
    Number.isInteger(row) &&
    col >= 0 &&
    col < TORPEDO_GRID_SIZE &&
    row >= 0 &&
    row < TORPEDO_GRID_SIZE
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

function tryRandomFleet(random: () => number): TorpedoShip[] | null {
  const ships: TorpedoShip[] = []
  const occupied: Coord[] = []

  for (let s = 0; s < TORPEDO_FLEET.length; s += 1) {
    const size = TORPEDO_FLEET[s]!
    const candidates: Coord[][] = []

    for (let horizontal = 0; horizontal <= 1; horizontal += 1) {
      const maxCol = horizontal ? TORPEDO_GRID_SIZE - size : TORPEDO_GRID_SIZE - 1
      const maxRow = horizontal ? TORPEDO_GRID_SIZE - 1 : TORPEDO_GRID_SIZE - size
      for (let row = 0; row <= maxRow; row += 1) {
        for (let col = 0; col <= maxCol; col += 1) {
          const cells: Coord[] = Array.from({ length: size }, (_, offset) => ({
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
      size,
      cells: pick,
      sunk: false,
    })
    occupied.push(...pick)
  }

  return ships
}

const FALLBACK_COORDS: readonly Coord[][] = [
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
]

export function generateFleet(random: () => number = Math.random): TorpedoShip[] {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const fleet = tryRandomFleet(random)
    if (fleet) return fleet
  }
  return FALLBACK_COORDS.map((cells, index) => ({
    id: `ship-${index + 1}`,
    size: cells.length,
    cells: cells.map((cell) => ({ ...cell })),
    sunk: false,
  }))
}

export function createTorpedoBoard(random: () => number = Math.random): TorpedoBoard {
  return {
    ships: generateFleet(random),
    shotsReceived: [],
  }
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
