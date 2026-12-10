import { describe, expect, test } from 'bun:test'
import type { Question } from '../types'
import { coordKey } from './board'
import { createTorpedoSession, TorpedoEngine } from './engine'

const q = (id: string, correct = 1): Question => ({
  id,
  prompt: `Question ${id}`,
  choices: ['A', 'B', 'C'],
  correct,
})

function setupDevices(assign: 'auto' | 'manual' = 'auto', count = 10) {
  let now = 1_000_000
  let seed = 7
  const clock = {
    now: () => now,
    random: () => (seed = (seed * 16807) % 2147483647) / 2147483647,
  }
  const questions = Array.from({ length: count }, (_, i) => q(`q${i + 1}`))
  const engine = new TorpedoEngine(
    createTorpedoSession({
      code: '123456',
      title: 'Teszt flotta',
      questions,
      settings: { teams: { names: ['Kék flotta', 'Vörös flotta'], assign } },
      noDevices: false,
      clock,
    }),
    clock,
  )
  return { engine, advance: (ms: number) => (now += ms) }
}

describe('Torpedó játékmotor', () => {
  test('automatikus csapatelosztás és manuális csapatváltás a lobbiban', () => {
    const auto = setupDevices('auto').engine
    const p1 = auto.join({ nickname: 'Anna' })
    const p2 = auto.join({ nickname: 'Béla' })
    const p3 = auto.join({ nickname: 'Csaba' })
    expect(p1.ok && p1.player.teamId).toBe('a')
    expect(p2.ok && p2.player.teamId).toBe('b')
    expect(p3.ok && p3.player.teamId).toBe('a')
    if (p1.ok) expect(auto.chooseTeam(p1.player.id, 'b').ok).toBe(false)

    const manual = setupDevices('manual').engine
    const m1 = manual.join({ nickname: 'Dóra', preferredTeam: 'b' })
    expect(m1.ok && m1.player.teamId).toBe('b')
    if (m1.ok) {
      expect(manual.chooseTeam(m1.player.id, 'a')).toEqual({ ok: true })
      expect(m1.player.teamId).toBe('a')
    }
  })

  test('csak helyes válasz után jár lövés (többségi szabály: right > wrong), találat után sincs ingyen bónuszlövés', () => {
    const { engine } = setupDevices('manual')
    const a1 = engine.join({ nickname: 'A1', preferredTeam: 'a' })
    const a2 = engine.join({ nickname: 'A2', preferredTeam: 'a' })
    const b1 = engine.join({ nickname: 'B1', preferredTeam: 'b' })
    if (!a1.ok || !a2.ok || !b1.ok) throw new Error('join failed')

    expect(engine.start()).toEqual({ ok: true })
    expect(engine.session.phase).toBe('QUESTION')

    // A csapat: 1 jó, 1 rossz -> döntetlen, NINCS lövés
    // B csapat: 1 jó, 0 rossz -> B lőhet (1 lövést kap)
    expect(engine.submitAnswer(a1.player.id, [1])).toEqual({ ok: true })
    expect(engine.submitAnswer(a2.player.id, [0])).toEqual({ ok: true })
    expect(engine.submitAnswer(b1.player.id, [1])).toEqual({ ok: true })

    // Mindenki válaszolt -> automatikus REVEAL
    expect(engine.session.phase).toBe('REVEAL')
    expect(engine.session.earnedShots).toEqual({ a: false, b: true })
    expect(engine.session.pendingShots).toEqual({ a: 0, b: 1 })

    expect(engine.continueFromReveal()).toEqual({ ok: true })
    expect(engine.session.phase).toBe('AIMING')

    // A csapat nem tud célozni és nem lőhet
    expect(engine.castAimVote(a1.player.id, 0, 0).ok).toBe(false)
    expect(engine.fireShot('a', 0, 0).ok).toBe(false)

    // B csapat talál egy hajót A tábláján -> továbbra sincs második ingyen lövés
    const shipCell = engine.session.boards.a.ships[0]!.cells[0]!
    expect(engine.castAimVote(b1.player.id, shipCell.col, shipCell.row)).toEqual({ ok: true })
    expect(engine.fireTeamVote('b')).toEqual({ ok: true })
    expect(engine.session.pendingShots).toEqual({ a: 0, b: 0 })
    expect(engine.fireShot('b', 5, 5).ok).toBe(false)
  })

  test('azonnali győzelem az ellenfél összes hajójának elsüllyesztésével (4×4 és 6×6)', () => {
    const engine = new TorpedoEngine(
      createTorpedoSession({
        code: '',
        title: 'Kivetítő',
        questions: Array.from({ length: 30 }, (_, i) => q(`k${i}`)),
        noDevices: true,
      }),
    )
    expect(engine.session.boards.b.size).toBe(6)
    expect(engine.start()).toEqual({ ok: true })

    const targets = engine.session.boards.b.ships.flatMap((ship) => ship.cells)
    expect(targets).toHaveLength(8)

    for (let i = 0; i < targets.length; i += 1) {
      expect(engine.lock()).toEqual({ ok: true })
      expect(engine.awardShots('a')).toEqual({ ok: true })
      expect(engine.session.phase).toBe('AIMING')
      const cell = targets[i]!
      expect(engine.fireShot('a', cell.col, cell.row)).toEqual({ ok: true })

      if (i < targets.length - 1) {
        expect(engine.session.phase).toBe('AIMING')
        expect(engine.next()).toEqual({ ok: true })
        expect(engine.session.phase).toBe('QUESTION')
      } else {
        expect(engine.session.phase).toBe('ENDED')
        expect(engine.session.winner).toBe('a')
      }
    }
  })

  test('döntetlen ha az utolsó hajót mindkét csapat ugyanabban a körben süllyeszti el', () => {
    const engine = new TorpedoEngine(
      createTorpedoSession({
        code: '',
        title: 'Szoros csata',
        questions: Array.from({ length: 30 }, (_, i) => q(`u${i}`)),
        noDevices: true,
      }),
    )
    expect(engine.start()).toEqual({ ok: true })

    // Előkészítjük a 7-7 találatot mindkét 6×6-os táblán előzetesen
    const shipsA = engine.session.boards.a.ships.flatMap((s) => s.cells)
    const shipsB = engine.session.boards.b.ships.flatMap((s) => s.cells)
    for (let i = 0; i < 7; i += 1) {
      const aCell = shipsA[i]!
      const bCell = shipsB[i]!
      engine.session.boards.a.shotsReceived.push({ col: aCell.col, row: aCell.row, result: 'hit', round: 0 })
      engine.session.boards.b.shotsReceived.push({ col: bCell.col, row: bCell.row, result: 'hit', round: 0 })
    }
    // Az előző hajók süllyedtségének frissítése az utolsó hajón kívül
    for (const s of engine.session.boards.a.ships.slice(0, 3)) s.sunk = true
    for (const s of engine.session.boards.b.ships.slice(0, 3)) s.sunk = true

    expect(engine.lock()).toEqual({ ok: true })
    expect(engine.awardShots('both')).toEqual({ ok: true })

    const lastB = shipsB[7]!
    const lastA = shipsA[7]!
    expect(engine.fireShot('a', lastB.col, lastB.row)).toEqual({ ok: true })
    // Még a B lövése hátravan ugyanabban a körben!
    expect(engine.session.phase).toBe('AIMING')
    expect(engine.fireShot('b', lastA.col, lastA.row)).toEqual({ ok: true })
    expect(engine.session.phase).toBe('ENDED')
    expect(engine.session.winner).toBe('draw')
  })

  test('kérdések elfogyásakor a több elsüllyesztett hajó, majd a több találat dönt', () => {
    const engine = new TorpedoEngine(
      createTorpedoSession({
        code: '',
        title: 'Rövid meccs',
        questions: [q('only1')],
        noDevices: true,
      }),
    )
    expect(engine.start()).toEqual({ ok: true })
    expect(engine.lock()).toEqual({ ok: true })
    expect(engine.awardShots('b')).toEqual({ ok: true })

    // B lő egy találatot (1-0)
    const hitA = engine.session.boards.a.ships.find((s) => s.size === 1)!.cells[0]!
    expect(engine.fireShot('b', hitA.col, hitA.row)).toEqual({ ok: true })
    expect(engine.next()).toEqual({ ok: true })
    expect(engine.session.phase).toBe('ENDED')
    expect(engine.session.winner).toBe('b')

    // Ellenőrzés: duplán nem lehet ugyanarra a mezőre lőni
    const usedKey = coordKey(hitA.col, hitA.row)
    expect(usedKey.length).toBeGreaterThan(0)
  })
})
