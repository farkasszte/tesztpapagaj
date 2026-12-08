import { describe, expect, test } from 'bun:test'
import {
  allShipsSunk,
  applyShotToBoard,
  coordKey,
  coordLabel,
  countHits,
  countSunkShips,
  createTorpedoBoard,
  generateFleet,
  TOTAL_SHIP_CELLS,
} from './board'
import { TORPEDO_FLEET, TORPEDO_GRID_SIZE } from './types'

describe('Torpedó tábla és flottaelhelyezés', () => {
  test('6×6-os rácsra pontosan 4 hajót (3, 2, 2, 1 = 8 cella) tesz átfedés és érintkezés nélkül', () => {
    let seed = 42
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }

    for (let run = 0; run < 100; run += 1) {
      const fleet = generateFleet(random)
      expect(fleet.map((ship) => ship.size)).toEqual([...TORPEDO_FLEET])

      const allCells = fleet.flatMap((ship) => ship.cells)
      expect(allCells).toHaveLength(TOTAL_SHIP_CELLS)

      const unique = new Set(allCells.map((c) => coordKey(c.col, c.row)))
      expect(unique.size).toBe(TOTAL_SHIP_CELLS)

      for (const cell of allCells) {
        expect(cell.col).toBeGreaterThanOrEqual(0)
        expect(cell.col).toBeLessThan(TORPEDO_GRID_SIZE)
        expect(cell.row).toBeGreaterThanOrEqual(0)
        expect(cell.row).toBeLessThan(TORPEDO_GRID_SIZE)
      }

      // Különböző hajók még átlósan sem érhetnek össze.
      for (let i = 0; i < fleet.length; i += 1) {
        for (let j = i + 1; j < fleet.length; j += 1) {
          for (const a of fleet[i]!.cells) {
            for (const b of fleet[j]!.cells) {
              const touching = Math.abs(a.col - b.col) <= 1 && Math.abs(a.row - b.row) <= 1
              expect(touching).toBe(false)
            }
          }
        }
      }
    }
  })

  test('lövés kiértékelése: mellé, találat, és csak az utolsó cellánál süllyedt', () => {
    const board = createTorpedoBoard(() => 0.1)
    const twoShip = board.ships.find((ship) => ship.size === 2)!
    const singleShip = board.ships.find((ship) => ship.size === 1)!

    // Üres mező keresése a táblán
    const occupied = new Set(board.ships.flatMap((s) => s.cells.map((c) => coordKey(c.col, c.row))))
    let water = { col: 0, row: 0 }
    outer: for (let row = 0; row < TORPEDO_GRID_SIZE; row += 1) {
      for (let col = 0; col < TORPEDO_GRID_SIZE; col += 1) {
        if (!occupied.has(coordKey(col, row))) {
          water = { col, row }
          break outer
        }
      }
    }

    expect(applyShotToBoard(board, water.col, water.row, 1).result).toBe('miss')
    expect(countHits(board)).toBe(0)

    // Egyes hajó első lövésre süllyed
    expect(applyShotToBoard(board, singleShip.cells[0]!.col, singleShip.cells[0]!.row, 1)).toMatchObject({
      result: 'sunk',
    })
    expect(singleShip.sunk).toBe(true)
    expect(countSunkShips(board)).toBe(1)

    // Kettes hajó: előbb hit, majd sunk
    expect(applyShotToBoard(board, twoShip.cells[0]!.col, twoShip.cells[0]!.row, 2).result).toBe('hit')
    expect(twoShip.sunk).toBe(false)
    expect(applyShotToBoard(board, twoShip.cells[1]!.col, twoShip.cells[1]!.row, 2).result).toBe('sunk')
    expect(twoShip.sunk).toBe(true)
    expect(allShipsSunk(board)).toBe(false)
    expect(coordLabel(0, 0)).toBe('A1')
    expect(coordLabel(5, 5)).toBe('F6')
  })
})
