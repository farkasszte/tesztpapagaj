import { describe, expect, test } from 'bun:test'
import type { Question as BankQuestion } from '../exam/exam'
import {
  buildPracticeDeck,
  formatExpectedAnswer,
  judgePracticeAnswer,
  practiceQuestionKind,
} from './practice-model'

function doc(nodes: Record<string, unknown>[]) {
  return { type: 'doc', content: nodes }
}

describe('practice model', () => {
  const questions: BankQuestion[] = [
    {
      id: 'mc-1',
      type: 'multiple-choice',
      columns: 1,
      doc: doc([
        { type: 'paragraph', content: [{ type: 'text', text: 'Főváros?' }] },
        {
          type: 'multipleChoice',
          content: [
            {
              type: 'multipleChoiceChoice',
              attrs: { correct: true, id: 'a' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Budapest' }] }],
            },
            {
              type: 'multipleChoiceChoice',
              attrs: { correct: false, id: 'b' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bécs' }] }],
            },
          ],
        },
      ]),
    },
    {
      id: 'ord-1',
      type: 'ordering',
      columns: 1,
      doc: doc([
        { type: 'paragraph', content: [{ type: 'text', text: 'Növekvő sorrend' }] },
        {
          type: 'multipleChoice',
          content: ['Első', 'Második', 'Harmadik'].map((text, index) => ({
            type: 'multipleChoiceChoice',
            attrs: { correct: false, id: `o-${index}` },
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          })),
        },
      ]),
    },
    {
      id: 'match-1',
      type: 'matching',
      columns: 1,
      doc: doc([
        { type: 'paragraph', content: [{ type: 'text', text: 'Párosítsd!' }] },
        {
          type: 'matching',
          content: [
            {
              type: 'matchingPrompt',
              attrs: { id: 'p1', answer: 'a1' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'H2O' }] }],
            },
            {
              type: 'matchingPrompt',
              attrs: { id: 'p2', answer: 'a2' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'NaCl' }] }],
            },
            {
              type: 'matchingAnswer',
              attrs: { id: 'a1' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Víz' }] }],
            },
            {
              type: 'matchingAnswer',
              attrs: { id: 'a2' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Konyhasó' }] }],
            },
          ],
        },
      ]),
    },
    {
      id: 'fill-1',
      type: 'fill-in-the-blank',
      columns: 1,
      doc: doc([
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'A víz képlete ' },
            { type: 'blank', content: [{ type: 'text', text: 'H2O' }] },
            { type: 'text', text: ', forráspontja ' },
            { type: 'blank', content: [{ type: 'text', text: '100' }] },
            { type: 'text', text: ' °C.' },
          ],
        },
      ]),
    },
  ]

  test('includes ordering, matching, and fill-in-the-blank in the practice deck', () => {
    const deck = buildPracticeDeck(questions, { shuffleAnswers: false })
    expect(deck.skipped).toBe(0)
    expect(deck.items.map((item) => item.id)).toEqual(['mc-1', 'ord-1', 'match-1', 'fill-1'])
  })

  test('judges ordering, matching, and fill-in-the-blank accurately', () => {
    const deck = buildPracticeDeck(questions, { shuffleAnswers: false })
    const ord = deck.items.find((item) => item.id === 'ord-1')!
    expect(practiceQuestionKind(ord)).toBe('order')
    expect(judgePracticeAnswer(ord, { choices: ord.correctOrder })).toBe(true)
    expect(judgePracticeAnswer(ord, { choices: [...ord.correctOrder!].reverse() })).toBe(false)
    expect(formatExpectedAnswer(ord)).toBe('Első → Második → Harmadik')

    const match = deck.items.find((item) => item.id === 'match-1')!
    expect(practiceQuestionKind(match)).toBe('match')
    expect(judgePracticeAnswer(match, { choices: match.matches })).toBe(true)
    expect(judgePracticeAnswer(match, { choices: [...match.matches!].reverse() })).toBe(false)
    expect(formatExpectedAnswer(match)).toContain('H2O → Víz')

    const fill = deck.items.find((item) => item.id === 'fill-1')!
    expect(practiceQuestionKind(fill)).toBe('text')
    expect(judgePracticeAnswer(fill, { texts: ['h2o', '100'] })).toBe(true)
    expect(judgePracticeAnswer(fill, { texts: ['CO2', '100'] })).toBe(false)
    expect(formatExpectedAnswer(fill)).toBe('H2O · 100')
  })
})
