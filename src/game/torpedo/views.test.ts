import { describe, expect, test } from 'bun:test'
import type { Question } from '../types'
import { coordKey } from './board'
import { createTorpedoSession, TorpedoEngine } from './engine'
import { buildTorpedoStageView, buildTorpedoStudentView } from './views'

const sampleQuestion: Question = {
  id: 'q1',
  prompt: 'Mennyi 2 + 2?',
  choices: ['3', '4', '5'],
  correct: 1,
}

describe('Torpedó nézetek és rejtett flotta védelme', () => {
  test('diák és színpadi nézet SOHA nem szivárogtatja ki a még el nem süllyedt ellenséges hajókat játék közben', () => {
    const engine = new TorpedoEngine(
      createTorpedoSession({
        code: '123456',
        title: 'Titkos flotta',
        questions: [sampleQuestion],
        settings: { teams: { names: ['Kék', 'Vörös'], assign: 'manual' } },
      }),
    )
    const blue = engine.join({ nickname: 'KékJátékos', preferredTeam: 'a' })
    const red = engine.join({ nickname: 'VörösJátékos', preferredTeam: 'b' })
    if (!blue.ok || !red.ok) throw new Error('join failed')

    expect(engine.start()).toEqual({ ok: true })
    expect(engine.submitAnswer(blue.player.id, [1])).toEqual({ ok: true })
    expect(engine.submitAnswer(red.player.id, [0])).toEqual({ ok: true })
    expect(engine.continueFromReveal()).toEqual({ ok: true })

    // A kivetítő nézetén játék közben egyik oldal ép hajói sem látszanak.
    const stageActive = buildTorpedoStageView(engine.session)
    expect(stageActive.teams.a.board.ships).toEqual([])
    expect(stageActive.teams.b.board.ships).toEqual([])

    // A kék diák nézetén a targetBoard.ships teljesen üres (még nincs süllyedt hajó),
    // míg az ownBoard.ships csak a saját 4×4-es kék flottát tartalmazza (3 hajó).
    const blueView = buildTorpedoStudentView(engine.session, blue.player.id)!
    expect(blueView.me.targetBoard.size).toBe(4)
    expect(blueView.me.targetBoard.ships).toEqual([])
    expect(blueView.me.ownBoard.ships).toHaveLength(3)

    // Egyezésellenőrzés: a Vörös csapat ép hajóinak egyetlen koordinátája sem
    // szerepelhet a Kék játékos targetBoard nézetében játék közben.
    const redShipKeys = new Set(
      engine.session.boards.b.ships.flatMap((s) => s.cells.map((c) => coordKey(c.col, c.row))),
    )
    const leakedTargetKeys = blueView.me.targetBoard.ships.flatMap((s) =>
      s.cells.map((c) => coordKey(c.col, c.row)),
    )
    for (const k of leakedTargetKeys) {
      expect(redShipKeys.has(k)).toBe(false)
    }

    // Ha egy 1-es hajót elsüllyeszt Kék, CSAK az az egy elsüllyedt hajó válik láthatóvá.
    const redSingle = engine.session.boards.b.ships.find((s) => s.size === 1)!.cells[0]!
    expect(engine.fireShot('a', redSingle.col, redSingle.row)).toEqual({ ok: true })

    const blueAfterSunk = buildTorpedoStudentView(engine.session, blue.player.id)!
    expect(blueAfterSunk.me.targetBoard.ships).toHaveLength(1)
    expect(blueAfterSunk.me.targetBoard.ships[0]!.sunk).toBe(true)

    // A játék végén (ENDED) az összes hajó felfedésre kerül.
    expect(engine.next()).toEqual({ ok: true })
    const blueEnded = buildTorpedoStudentView(engine.session, blue.player.id)!
    const stageEnded = buildTorpedoStageView(engine.session)
    expect(blueEnded.phase).toBe('ENDED')
    expect(blueEnded.me.targetBoard.ships).toHaveLength(3)
    expect(stageEnded.teams.a.board.ships).toHaveLength(3)
    expect(stageEnded.teams.b.board.ships).toHaveLength(3)
  })
})
