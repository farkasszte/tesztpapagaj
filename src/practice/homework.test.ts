import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { QuestionBankRecord } from '../export/question-bank-export'
import {
  decodeHomeworkPack,
  decodeHomeworkReceipt,
  encodeHomeworkPack,
  encodeHomeworkReceipt,
  isHomeworkPackFile,
  mergeHomeworkReceiptsIntoResult,
  verifyHomeworkReceipt,
  type HomeworkChallengeMeta,
} from './homework'

function sampleRecord(): QuestionBankRecord {
  return {
    format: 'test-parrot/question-bank',
    formatVersion: '0.13.0',
    generator: { name: 'test', version: '0.1.0' },
    requiredFeatures: [],
    bank: {
      name: 'Biológia',
      questions: [
        {
          id: 'q1',
          type: 'multiple-choice',
          columns: 1,
          stem: { type: 'document', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Mi a sejt?' }] }] },
          choices: [
            { id: 'a', correct: true, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Alapegység' }] }] },
            { id: 'b', correct: false, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Atom' }] }] },
          ],
        },
        {
          id: 'q2',
          type: 'true-false',
          columns: 2,
          stem: { type: 'document', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A víz H2O?' }] }] },
          choices: [
            { id: 't', correct: true, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Igaz' }] }] },
            { id: 'f', correct: false, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hamis' }] }] },
          ],
        },
      ],
    },
    media: [],
  }
}

describe('homework challenge', () => {
  const original = globalThis.localStorage

  beforeEach(() => {
    const data = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => data.set(k, v),
        removeItem: (k: string) => data.delete(k),
        clear: () => data.clear(),
      },
      configurable: true,
    })
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { value: original, configurable: true })
  })

  test('round-trips homework pack, signs and verifies student receipts, and rejects tampering', async () => {
    const record = sampleRecord()
    const packed = await encodeHomeworkPack({
      record,
      files: new Map(),
      title: 'Heti gyakorló',
      dueAt: '2026-12-20',
      challengeId: 'hw-1234',
      checkSalt: 'secret-salt',
      now: 1000,
    })
    expect(isHomeworkPackFile(packed.file)).toBe(true)

    const decoded = await decodeHomeworkPack(packed.file)
    expect(decoded.challengeId).toBe('hw-1234')
    expect(decoded.title).toBe('Heti gyakorló')
    expect(decoded.dueAt).toBe('2026-12-20')

    const receipt = encodeHomeworkReceipt({
      challengeId: decoded.challengeId,
      checkSalt: decoded.checkSalt,
      studentName: 'Kiss Anna',
      completedAt: 2000,
      questionIds: ['q1', 'q2'],
      outcomes: ['R', 'W'],
      title: decoded.title,
    })
    expect(receipt.code.startsWith('TPP-HW1:')).toBe(true)

    const parsedFromCode = decodeHomeworkReceipt(receipt.code)
    const parsedFromJson = decodeHomeworkReceipt(receipt.json)
    expect(parsedFromCode).toEqual(parsedFromJson)

    const challenge: HomeworkChallengeMeta = {
      challengeId: 'hw-1234',
      bankId: 'bank-1',
      title: 'Heti gyakorló',
      checkSalt: 'secret-salt',
      createdAt: 1000,
      questions: [
        { id: 'q1', prompt: 'Mi a sejt?' },
        { id: 'q2', prompt: 'A víz H2O?' },
      ],
    }

    expect(verifyHomeworkReceipt(parsedFromCode, [challenge]).challengeId).toBe('hw-1234')

    const tampered = { ...parsedFromCode, o: 'RR' }
    expect(() => verifyHomeworkReceipt(tampered, [challenge])).toThrow()

    const merged = mergeHomeworkReceiptsIntoResult(undefined, challenge, [parsedFromCode])
    expect(merged.result.id).toBe('homework-hw-1234')
    expect(merged.result.players[0]).toMatchObject({
      nickname: 'Kiss Anna',
      correct: 1,
      answered: 2,
      cells: ['right', 'wrong'],
    })
    expect(merged.newPerQuestion.get('q1')).toEqual({ asked: 1, right: 1 })
    expect(merged.newPerQuestion.get('q2')).toEqual({ asked: 1, right: 0 })

    // Re-importing the same student does not double-count QuestionStats.
    const mergedAgain = mergeHomeworkReceiptsIntoResult(merged.result, challenge, [parsedFromCode])
    expect(mergedAgain.newPerQuestion.size).toBe(0)
  })
})
