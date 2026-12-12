// The browser database is shared by normalized authoring records and immutable
// Media Assets. Keep its schema names in one small module so the two adapters
// can evolve together without depending on one another's implementation.
// Independent Exams begin a fresh browser-storage generation; the preceding
// single-workspace generation is deliberately not interpreted as an Exam.
export const STORAGE_NAME = 'test-parrot-exams-v1'
export const MEDIA_ASSET_STORE = 'media-assets'
export const EXPORT_RECORD_STORE = 'export-records'
export const STORAGE_VERSION = 8
export const EXAM_STORE = 'exams'
export const EXAM_WORKSPACE_STORE = 'exam-workspace'
export const QUESTION_BANK_REGISTRY_STORE = 'question-banks'
export const CANONICAL_QUESTION_STORE = 'canonical-questions'
export const QUESTION_BANK_WORKSPACE_STORE = 'question-bank-workspace'
export const EDITOR_WORKSPACE_STORE = 'editor-workspace'

/**
 * A registry connection that lets go when another tab needs the database
 * upgraded or deleted, as restoring an Account Backup does. Held open, it
 * would block that tab indefinitely.
 */
export function releasedOnVersionChange(database: IDBDatabase): IDBDatabase {
  database.onversionchange = () => database.close()
  return database
}

type UpgradeBlockedListener = (blocked: boolean) => void
const upgradeBlockedListeners = new Set<UpgradeBlockedListener>()
let blockedOpens = 0

/** Subscribe to whether any database open is waiting on another tab. */
export function onUpgradeBlocked(listener: UpgradeBlockedListener): () => void {
  upgradeBlockedListeners.add(listener)
  return () => {
    upgradeBlockedListeners.delete(listener)
  }
}

/**
 * Lets an open that must upgrade the database wait out a tab still holding it
 * at the older version, saying so rather than failing or leaving the page
 * blank.
 */
export function waitWhileBlocked(request: IDBOpenDBRequest): IDBOpenDBRequest {
  request.addEventListener('blocked', () => {
    blockedOpens += 1
    for (const listener of upgradeBlockedListeners) listener(true)
    const settled = () => {
      blockedOpens = Math.max(0, blockedOpens - 1)
      if (blockedOpens === 0) for (const listener of upgradeBlockedListeners) listener(false)
    }
    request.addEventListener('success', settled, { once: true })
    request.addEventListener('error', settled, { once: true })
  }, { once: true })
  return request
}
