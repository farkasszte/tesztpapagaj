import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Question as BankQuestion } from '../exam/exam'
import { buildBankDiagnostics, buildOverallDiagnostics } from './diagnostics'
import { loadQuestionStats, recordClassicRound } from './question-stats'
import type { GameResult } from './results'

function createStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
    clear: () => {
      data.clear()
    },
  }
}

describe('question diagnostics', () => {
  const original = globalThis.localStorage

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { value: createStorage(), configurable: true })
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { value: original, configurable: true })
  })

  test('unshuffles choice counts back to authored bank order', () => {
    // Bank order: [0: Helyes, 1: Csapda, 2: Másik]
    // Displayed order: [2, 0, 1] -> screen 0 is authored 2, screen 1 is authored 0, screen 2 is authored 1
    recordClassicRound(
      {
        id: 'q-mc',
        prompt: 'Melyik a helyes?',
        choices: ['Másik', 'Helyes', 'Csapda'],
        correct: 1,
      },
      [
        { playerId: 'p1', choice: 1, choices: [1], ms: 1000 }, // authored 0 (right)
        { playerId: 'p2', choice: 2, choices: [2], ms: 1200 }, // authored 1 (Csapda)
        { playerId: 'p3', choice: 2, choices: [2], ms: 1500 }, // authored 1 (Csapda)
        { playerId: 'p4', choice: 0, choices: [0], ms: 1800 }, // authored 2 (Másik)
      ],
      [2, 0, 1],
    )

    const stats = loadQuestionStats()
    expect(stats['q-mc']?.asked).toBe(4)
    expect(stats['q-mc']?.right).toBe(1)
    expect(stats['q-mc']?.choiceCounts).toEqual([1, 2, 1])

    const bankQuestion: BankQuestion = {
      id: 'q-mc',
      type: 'multiple-choice',
      columns: 1,
      doc: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Melyik a helyes?' }] },
          {
            type: 'multipleChoice',
            content: [
              {
                type: 'multipleChoiceChoice',
                attrs: { correct: true, id: 'a' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Helyes' }] }],
              },
              {
                type: 'multipleChoiceChoice',
                attrs: { correct: false, id: 'b' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Csapda' }] }],
              },
              {
                type: 'multipleChoiceChoice',
                attrs: { correct: false, id: 'c' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Másik' }] }],
              },
            ],
          },
        ],
      },
    }

    const summary = buildBankDiagnostics([bankQuestion], stats, [])
    expect(summary.measuredCount).toBe(1)
    expect(summary.weakCount).toBe(1)
    expect(summary.rows[0]?.percent).toBe(25)
    expect(summary.rows[0]?.distractors).toEqual([
      { label: 'A', text: 'Helyes', count: 1, percent: 25, correct: true },
      { label: 'B', text: 'Csapda', count: 2, percent: 50, correct: false },
      { label: 'C', text: 'Másik', count: 1, percent: 25, correct: false },
    ])
  })

  test('aggregates overall diagnostics across multiple games sorted weakest first', () => {
    const results: GameResult[] = [
      {
        id: 'g1',
        mode: 'classic',
        title: 'Órai kvíz 1',
        startedAt: 100,
        endedAt: 200,
        players: [],
        questions: [
          { id: 'q1', prompt: 'Könnyű kérdés', correct: 9, answered: 10 },
          { id: 'q2', prompt: 'Nehéz kérdés', correct: 2, answered: 10 },
        ],
      },
      {
        id: 'g2',
        mode: 'race',
        title: 'Órai kvíz 2',
        startedAt: 300,
        endedAt: 400,
        players: [],
        questions: [
          { id: 'q2', prompt: 'Nehéz kérdés', correct: 4, answered: 10 },
        ],
      },
    ]

    const overall = buildOverallDiagnostics(results)
    expect(overall.map((row) => row.id)).toEqual(['q2', 'q1'])
    expect(overall[0]).toMatchObject({
      id: 'q2',
      asked: 20,
      right: 6,
      percent: 30,
      gameCount: 2,
      lastTitle: 'Órai kvíz 2',
    })
  })
})
