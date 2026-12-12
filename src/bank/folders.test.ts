import { beforeEach, describe, expect, test } from 'bun:test'
import {
  TRASH_RETENTION_MS,
  clearResourceMetadata,
  daysRemainingInTrash,
  expiredTrashEntries,
  folderState,
  isStarredIn,
  isTrashedIn,
  moveToTrash,
  refreshFolderState,
  restoreFromTrash,
  toggleStar,
} from './folders'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value) },
    removeItem: (key: string) => { memory.delete(key) },
    clear: () => { memory.clear() },
  },
})

describe('folders trash & starred state', () => {
  beforeEach(() => {
    memory.clear()
    refreshFolderState()
  })

  test('toggles starred items cleanly', () => {
    expect(isStarredIn(folderState(), 'exams', 'e1')).toBe(false)
    expect(toggleStar('exams', 'e1')).toBe(true)
    expect(isStarredIn(folderState(), 'exams', 'e1')).toBe(true)
    expect(toggleStar('exams', 'e1')).toBe(false)
    expect(isStarredIn(folderState(), 'exams', 'e1')).toBe(false)
  })

  test('moves items to trash, reports remaining days, restores, and finds 30-day expired entries', () => {
    const t0 = 1_700_000_000_000
    moveToTrash('exams', 'e1', t0)
    moveToTrash('question-banks', 'b1', t0 + 10 * 24 * 60 * 60 * 1000)

    expect(isTrashedIn(folderState(), 'exams', 'e1')).toBe(true)
    expect(daysRemainingInTrash(t0, t0 + 24 * 60 * 60 * 1000)).toBe(29)
    expect(expiredTrashEntries(folderState(), t0 + TRASH_RETENTION_MS)).toEqual([
      { kind: 'exams', id: 'e1' },
    ])

    restoreFromTrash('exams', 'e1')
    expect(isTrashedIn(folderState(), 'exams', 'e1')).toBe(false)
    clearResourceMetadata('question-banks', 'b1')
    expect(isTrashedIn(folderState(), 'question-banks', 'b1')).toBe(false)
  })
})
