import { describe, expect, test } from 'bun:test'
import {
  allShipsSunk,
  applyShotToBoard,
  boardSizeForQuestions,
  coordKey,
  coordLabel,
  countHits,
  countSunkShips,
  createTorpedoBoard,
  fleetForSize,
  generateFleet,
} from './board'
import type { TorpedoGridSize } from './types'

describe('Torpedó tábla és flottaelhelyezés', () => {
  test('a tábla mérete a kérdésszám tízesekre kerekítéséből jön (10→4×4, 20→5×5, 30→6×6)', () => {
    expect(boardSizeForQuestions(1)).toBe(4)
    expect(boardSizeForQuestions(10)).toBe(4)
    expect(boardSizeForQuestions(14)).toBe(4)
    expect(boardSizeForQuestions(15)).toBe(5)
    expect(boardSizeForQuestions(20)).toBe(5)
    expect(boardSizeForQuestions(24)).toBe(5)
    expect(boardSizeForQuestions(25)).toBe(6)
    expect(boardSizeForQuestions(30)).toBe(6)
    expect(boardSizeForQuestions(45)).toBe(6)
  })

  test('minden méreten (4×4, 5×5, 6×6) átfedés és érintkezés nélkül rakja le a flottát', () => {
    let seed = 42
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }

    for (const size of [4, 5, 6] as TorpedoGridSize[]) {
      const expectedFleet = fleetForSize(size)
      const totalCells = expectedFleet.reduce((sum, s) => sum + s, 0)

      for (let run = 0; run < 60; run += 1) {
        const fleet = generateFleet(size, random)
        expect(fleet.map((ship) => ship.size)).toEqual([...expectedFleet])

        const allCells = fleet.flatMap((ship) => ship.cells)
        expect(allCells).toHaveLength(totalCells)

        const unique = new Set(allCells.map((c) => coordKey(c.col, c.row)))
        expect(unique.size).toBe(totalCells)

        for (const cell of allCells) {
          expect(cell.col).toBeGreaterThanOrEqual(0)
          expect(cell.col).toBeLessThan(size)
          expect(cell.row).toBeGreaterThanOrEqual(0)
          expect(cell.row).toBeLessThan(size)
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
    }
  })

  test('lövés kiértékelése: mellé, találat, és csak az utolsó cellánál süllyedt', () => {
    const board = createTorpedoBoard(6, () => 0.1)
    const twoShip = board.ships.find((ship) => ship.size === 2)!
    const singleShip = board.ships.find((ship) => ship.size === 1)!

    const occupied = new Set(board.ships.flatMap((s) => s.cells.map((c) => coordKey(c.col, c.row))))
    let water = { col: 0, row: 0 }
    outer: for (let row = 0; row < 6; row += 1) {
      for (let col = 0; col < 6; col += 1) {
        if (!occupied.has(coordKey(col, row))) {
          water = { col, row }
          break outer
        }
      }
    }

    expect(applyShotToBoard(board, water.col, water.row, 1).result).toBe('miss')
    expect(countHits(board)).toBe(0)

    expect(applyShotToBoard(board, singleShip.cells[0]!.col, singleShip.cells[0]!.row, 1)).toMatchObject({
      result: 'sunk',
    })
    expect(singleShip.sunk).toBe(true)
    expect(countSunkShips(board)).toBe(1)

    expect(applyShotToBoard(board, twoShip.cells[0]!.col, twoShip.cells[0]!.row, 2).result).toBe('hit')
    expect(twoShip.sunk).toBe(false)
    expect(applyShotToBoard(board, twoShip.cells[1]!.col, twoShip.cells[1]!.row, 2).result).toBe('sunk')
    expect(twoShip.sunk).toBe(true)
    expect(allShipsSunk(board)).toBe(false)
    expect(coordLabel(0, 0)).toBe('A1')
    expect(coordLabel(5, 5)).toBe('F6')
  })
})
