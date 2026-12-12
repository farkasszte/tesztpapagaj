import { describe, expect, test } from 'bun:test'
import { outlineOf } from './exam-outline'
import { createArrangement, type Exam, type Question } from './exam'

function mc(id: string): Question {
  return {
    id,
    type: 'multiple-choice',
    columns: 1,
    doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: id }] }] },
  }
}

function matching(id: string, promptIds: string[]): Question {
  return {
    id,
    type: 'matching',
    columns: 1,
    doc: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Match' }] },
        {
          type: 'matching',
          content: [
            ...promptIds.map((pid) => ({
              type: 'matchingPrompt',
              attrs: { id: pid, answer: 'a1' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: pid }] }],
            })),
            { type: 'matchingAnswer', attrs: { id: 'a1' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ans' }] }] },
            { type: 'matchingAnswer', attrs: { id: 'a2' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ans2' }] }] },
          ],
        },
      ],
    },
  }
}

describe('outlineOf', () => {
  test('counts continuously across sections and spans matching prompts', () => {
    const questions = [mc('q1'), matching('m1', ['p1', 'p2', 'p3']), mc('q2')]
    const exam: Exam = {
      title: 'Test',
      questions,
      sections: [
        { id: 's1', title: 'Part A', instructions: '' },
        { id: 's2', title: 'Part B', instructions: '' },
      ],
      sectionOf: { q1: 's1', m1: 's1', q2: 's2' },
    }
    const arrangement = {
      ...createArrangement('A'),
      questionOrder: questions.map((q) => q.id),
    }
    const outline = outlineOf(exam, arrangement)
    expect(outline).toHaveLength(2)
    expect(outline[0]!.entries.map((entry) => entry.numberLabel)).toEqual(['1', '2–4'])
    expect(outline[1]!.entries.map((entry) => entry.numberLabel)).toEqual(['5'])
  })
})
