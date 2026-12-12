import { duplicateQuestion, type Question } from '../exam/exam'
import { requestPersistentStorage } from '../storage/durable-storage'
import { collectUnusedMediaAssets } from '../editor/local-images'
import { NO_FILTER, type QuestionBankFilter } from './question-bank-view'
import { examDatabaseName } from '../exam/exam-workspaces'
import { createIndexedDBAuthoringBackend } from '../storage/indexeddb-authoring'
import { upgradeStoredQuestion } from '../storage/stored-upgrade'
import { pointsOnQuestion, readPoints } from '../exam/points'
import { t } from '../i18n/index'
import {
  CANONICAL_QUESTION_STORE,
  EDITOR_WORKSPACE_STORE,
  EXAM_STORE,
  EXAM_WORKSPACE_STORE,
  QUESTION_BANK_REGISTRY_STORE,
  QUESTION_BANK_WORKSPACE_STORE,
  MEDIA_ASSET_STORE,
  STORAGE_NAME,
  STORAGE_VERSION,
  releasedOnVersionChange,
  waitWhileBlocked,
} from '../storage/storage-schema'

export const UNTITLED_QUESTION_BANK = 'Untitled Question Bank'

/** The default name a new bank gets, in the current language. The stored
 *  English name stays recognised too, so banks made before the language
 *  followed still count as untitled. */
export const untitledQuestionBank = (): string => t('bank.untitledName')

/** Whether a bank still carries the name a new one starts with. */
export const isUntitledQuestionBankName = (name: string): boolean =>
  name === UNTITLED_QUESTION_BANK || name === untitledQuestionBank()

export type QuestionBankProvenance = {
  description?: string
  author?: string
  license?: { name: string; url?: string }
}

export type QuestionBankResource = QuestionBankProvenance & {
  id: string
  name: string
  /**
   * Tanulói példány (megosztott gyakorló bank): nem szerkeszthető, nem nyitható
   * meg — csak tanulókártya és gyakorló mód indul belőle.
   */
  student?: boolean
  /**
   * A forrás bank azonosítója a tanulói fájlból: ugyanezzel a kulccsal jött
   * fájl **frissíti** ezt a bankot ahelyett, hogy újat hozna létre.
   */
  studentKey?: string
  createdAt: string
  lastUpdatedAt: string
  questions: Question[]
}

export type QuestionBankSummary = Omit<QuestionBankResource, 'questions'> & {
  questionCount: number
  topics: string[]
}

export type DeletionCascade = (questionIds: readonly string[]) => Promise<{
  rollback(): Promise<void>
  finalize(): Promise<void>
}>

/** Egy visszavonható lépés: a bank állapota a módosítás ELŐTT. */
export type BankSnapshot = {
  at: string
  label: string
  name: string
  questions: Question[]
}

/** Ennyi lépés vonható vissza bankonként (C6). */
export const HISTORY_DEPTH = 10

type StoredBank = Omit<QuestionBankResource, 'questions'> & {
  questionIds: string[]
  history?: BankSnapshot[]
}
type StoredQuestion = Question & { bankId: string }
type BankWorkspace = { key: 'active'; bankId: string }
/** Which Exam the editor was last on, so a bare `/editor` can restore it.
 *  There is one editor and it edits an Exam; a Question Bank is a page of its
 *  own and never occupies this record. */
export type EditorWorkspace = {
  key: 'active'
  mode: 'exam'
  resourceId: string
}

/** Tab state belongs to the Exam whose editor is showing it. */
export type BankWorkspaceContext = {
  examId: string
}

export type EditorPanes = {
  bankPercent: number
  bankOpen: boolean
  outlineOpen: boolean
}

const DEFAULT_PANES: EditorPanes = { bankPercent: 33, bankOpen: true, outlineOpen: false }

const copyPanes = (pane: Partial<EditorPanes> | undefined): EditorPanes => ({
  bankPercent: pane?.bankPercent ?? DEFAULT_PANES.bankPercent,
  bankOpen: pane?.bankOpen ?? DEFAULT_PANES.bankOpen,
  outlineOpen: pane?.outlineOpen ?? DEFAULT_PANES.outlineOpen,
})

export type QuestionBankTabsWorkspace = {
  openBankIds: string[]
  activeBankId: string | null
  filters: Record<string, QuestionBankFilter>
  pane: EditorPanes
}

export const DEFAULT_BANK_TABS_WORKSPACE: QuestionBankTabsWorkspace = {
  openBankIds: [],
  activeBankId: null,
  filters: {},
  pane: { ...DEFAULT_PANES },
}

type StoredTabsWorkspace = QuestionBankTabsWorkspace & {
  key: string
  examId: string
}

/** The Question Bank Pop-over's tabs belong to no Exam: there is one set,
 *  kept under a key of its own beside every Exam's (ADR-0030). */
const POP_OVER_KEY = 'pop-over'
type StoredPopOverWorkspace = QuestionBankTabsWorkspace & { key: typeof POP_OVER_KEY }

const copyFilter = (filter: QuestionBankFilter = NO_FILTER): QuestionBankFilter => ({
  search: filter.search,
  types: [...filter.types],
  difficulties: [...filter.difficulties],
  topics: [...filter.topics],
  sort: filter.sort ?? 'newest',
})

const copyTabsWorkspace = (workspace: QuestionBankTabsWorkspace): QuestionBankTabsWorkspace => ({
  openBankIds: [...workspace.openBankIds],
  activeBankId: workspace.activeBankId,
  filters: Object.fromEntries(
    Object.entries(workspace.filters).map(([id, filter]) => [id, copyFilter(filter)]),
  ),
  pane: copyPanes(workspace.pane),
})

export function openBankTab(
  workspace: QuestionBankTabsWorkspace,
  bankId: string,
): QuestionBankTabsWorkspace {
  const next = copyTabsWorkspace(workspace)
  if (!next.openBankIds.includes(bankId)) next.openBankIds.push(bankId)
  next.activeBankId = bankId
  if (!next.filters[bankId]) next.filters[bankId] = copyFilter()
  return next
}

export function closeBankTab(
  workspace: QuestionBankTabsWorkspace,
  bankId: string,
): QuestionBankTabsWorkspace {
  const index = workspace.openBankIds.indexOf(bankId)
  if (index === -1) return copyTabsWorkspace(workspace)
  const next = copyTabsWorkspace(workspace)
  next.openBankIds.splice(index, 1)
  delete next.filters[bankId]
  if (next.activeBankId === bankId) {
    next.activeBankId = next.openBankIds[Math.min(index, next.openBankIds.length - 1)] ?? null
  }
  return next
}

export function updateBankTabFilter(
  workspace: QuestionBankTabsWorkspace,
  bankId: string,
  filter: QuestionBankFilter,
): QuestionBankTabsWorkspace {
  const next = copyTabsWorkspace(workspace)
  next.filters[bankId] = copyFilter(filter)
  return next
}

function tabsKey(context: BankWorkspaceContext): string {
  return `exam:${context.examId}`
}

/** What one import made, so the caller can decide where the teacher lands. */
export type ImportResult = {
  createdBankIds: string[]
  updatedBankIds: string[]
  createdExamIds: string[]
  /** Questions added across every bank. */
  questionCount: number
}

export type BankChange =
  | { kind: 'rename'; name: string }
  | { kind: 'update-provenance'; provenance: QuestionBankProvenance }
  | { kind: 'create-question'; question: Question }
  | { kind: 'update-question'; question: Question }
  | { kind: 'duplicate-question'; questionId: string }
  /** New Questions added at the end of the bank, in order, as one change —
   *  what a paste of copied Questions brings in. */
  | { kind: 'create-questions'; questions: readonly Question[] }

/** A Question as the bank's store holds it, read into the shape the app
 *  uses. Exported for its tests. */
export function questionOf(stored: Question & { bankId?: string }): Question {
  const question: Question = {
    id: stored.id,
    type: stored.type,
    doc: stored.doc,
    ...(stored.suggestedAnswer ? { suggestedAnswer: stored.suggestedAnswer } : {}),
    ...(stored.explanation ? { explanation: stored.explanation } : {}),
    columns: stored.columns,
  }
  if (stored.difficulty) question.difficulty = stored.difficulty
  if (stored.topics) question.topics = [...stored.topics]
  // A question stored before Points existed has none, and is simply unpointed;
  // a Multipart question's worth is its Parts', never a field of its own. One
  // stored while they were called Marks has `marks` instead.
  const points = readPoints(stored.points ?? (stored as { marks?: unknown }).marks)
  if (points !== undefined && pointsOnQuestion(stored)) question.points = points
  // Written by an earlier build, perhaps: see `stored-upgrade.ts`.
  return upgradeStoredQuestion(question)
}

export function isPristineQuestionBank(bank: QuestionBankResource | null): boolean {
  return Boolean(
    bank
    && isUntitledQuestionBankName(bank.name)
    && bank.questions.length === 0,
  )
}

function requestOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function completionOf(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error(t('errors.txnFailed')))
    transaction.onabort = () => reject(transaction.error ?? new Error(t('errors.txnAborted')))
  })
}

function createGlobalStores(database: IDBDatabase) {
  if (!database.objectStoreNames.contains(EXAM_STORE)) database.createObjectStore(EXAM_STORE, { keyPath: 'id' })
  if (!database.objectStoreNames.contains(EXAM_WORKSPACE_STORE)) database.createObjectStore(EXAM_WORKSPACE_STORE, { keyPath: 'key' })
  if (!database.objectStoreNames.contains(QUESTION_BANK_REGISTRY_STORE)) database.createObjectStore(QUESTION_BANK_REGISTRY_STORE, { keyPath: 'id' })
  if (!database.objectStoreNames.contains(CANONICAL_QUESTION_STORE)) database.createObjectStore(CANONICAL_QUESTION_STORE, { keyPath: 'id' })
  if (!database.objectStoreNames.contains(QUESTION_BANK_WORKSPACE_STORE)) database.createObjectStore(QUESTION_BANK_WORKSPACE_STORE, { keyPath: 'key' })
  if (!database.objectStoreNames.contains(EDITOR_WORKSPACE_STORE)) database.createObjectStore(EDITOR_WORKSPACE_STORE, { keyPath: 'key' })
  if (!database.objectStoreNames.contains(MEDIA_ASSET_STORE)) database.createObjectStore(MEDIA_ASSET_STORE, { keyPath: 'hash' })
}

function openRegistry(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = waitWhileBlocked(indexedDB.open(STORAGE_NAME, STORAGE_VERSION))
    request.onupgradeneeded = () => createGlobalStores(request.result)
    request.onsuccess = () => resolve(releasedOnVersionChange(request.result))
    request.onerror = () => reject(request.error)
  })
}

/** Mit mond a visszavonás gomb a lépésről. */
function labelOf(change: BankChange): string {
  switch (change.kind) {
    case 'rename':
      return t('bank.step.rename')
    case 'update-provenance':
      return t('bank.step.provenance')
    case 'create-question':
    case 'create-questions':
      return t('bank.step.add')
    case 'duplicate-question':
      return t('bank.step.duplicate')
    default:
      return t('bank.step.update')
  }
}

/** A bank állapota a módosítás előtt — a visszavonás ebből dolgozik. */
async function snapshotOf(
  transaction: IDBTransaction,
  bank: StoredBank,
  label: string,
  at: string,
): Promise<BankSnapshot> {
  const questions = transaction.objectStore(CANONICAL_QUESTION_STORE)
  const stored = await Promise.all(
    bank.questionIds.map((id) => requestOf(questions.get(id)) as Promise<StoredQuestion | undefined>),
  )
  return {
    at,
    label,
    name: bank.name,
    questions: stored
      .filter((question): question is StoredQuestion => Boolean(question))
      .map((question) => questionOf(question)),
  }
}

/** A pillanatkép a tetejére kerül, és legfeljebb `HISTORY_DEPTH` lépés marad. */
const withSnapshot = (bank: StoredBank, snapshot: BankSnapshot): BankSnapshot[] =>
  [...(bank.history ?? []), snapshot].slice(-HISTORY_DEPTH)

async function readBank(database: IDBDatabase, id: string): Promise<QuestionBankResource | null> {
  const transaction = database.transaction(
    [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE],
    'readonly',
  )
  const bankRequest = transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).get(id)
  const questionsRequest = transaction.objectStore(CANONICAL_QUESTION_STORE).getAll()
  const [bank, questions] = await Promise.all([
    requestOf(bankRequest) as Promise<StoredBank | undefined>,
    requestOf(questionsRequest) as Promise<StoredQuestion[]>,
    completionOf(transaction),
  ])
  if (!bank) return null
  const byId = new Map(
    questions
      .filter((question) => question.bankId === bank.id)
      .map((question) => [question.id, question]),
  )
  return {
    id: bank.id,
    name: bank.name,
    ...(bank.description !== undefined ? { description: bank.description } : {}),
    ...(bank.author !== undefined ? { author: bank.author } : {}),
    ...(bank.license !== undefined ? { license: { ...bank.license } } : {}),
    ...(bank.student ? { student: true } : {}),
    ...(bank.studentKey ? { studentKey: bank.studentKey } : {}),
    createdAt: bank.createdAt,
    lastUpdatedAt: bank.lastUpdatedAt,
    questions: bank.questionIds.flatMap((questionId) => {
      const stored = byId.get(questionId)
      if (!stored) return []
      return [questionOf(stored)]
    }),
  }
}

/** Global durable ownership for independent Question Banks and their Questions. */
export function createQuestionBankWorkspaceService(
  options: { now?: () => Date; createId?: () => string } = {},
) {
  const now = options.now ?? (() => new Date())
  const createId = options.createId ?? (() => crypto.randomUUID())
  const registry = openRegistry()

  const transact = async <T>(
    stores: string | string[],
    mode: IDBTransactionMode,
    operation: (transaction: IDBTransaction) => Promise<T> | T,
  ) => {
    const transaction = (await registry).transaction(stores, mode)
    const completed = completionOf(transaction)
    try {
      const result = await operation(transaction)
      await completed
      return result
    } catch (error) {
      try { transaction.abort() } catch { /* already settled */ }
      await completed.catch(() => undefined)
      throw error
    }
  }

  let workspaceWrites: Promise<void> = Promise.resolve()
  const queueWorkspaceWrite = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = workspaceWrites.then(operation)
    workspaceWrites = result.then(() => undefined, () => undefined)
    return result
  }

  const removeBankFromWorkspaceTransaction = async (
    transaction: IDBTransaction,
    bankId: string,
  ) => {
    transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).delete(bankId)
    const workspaces = transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE)
    const stored = await requestOf(workspaces.getAll()) as (StoredTabsWorkspace | BankWorkspace)[]
    for (const record of stored) {
      if (record.key === 'active') continue
      workspaces.put({ ...record, ...closeBankTab(record as StoredTabsWorkspace, bankId) })
    }
    const active = stored.find((record) => record.key === 'active') as BankWorkspace | undefined
    if (active?.bankId === bankId) workspaces.delete('active')
  }

  const mutateWorkspace = (
    context: BankWorkspaceContext,
    change: (workspace: QuestionBankTabsWorkspace) => QuestionBankTabsWorkspace,
  ) => queueWorkspaceWrite(() =>
    transact(QUESTION_BANK_WORKSPACE_STORE, 'readwrite', async (transaction) => {
      const store = transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE)
      const stored = await requestOf(store.get(tabsKey(context))) as StoredTabsWorkspace | undefined
      const next = change(stored ?? DEFAULT_BANK_TABS_WORKSPACE)
      store.put({ key: tabsKey(context), examId: context.examId, ...next } satisfies StoredTabsWorkspace)
      return next
    }),
  )

  const service = {
    async activeId(): Promise<string | null> {
      return transact(QUESTION_BANK_WORKSPACE_STORE, 'readonly', async (transaction) => {
        const workspace = await requestOf(
          transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).get('active'),
        ) as BankWorkspace | undefined
        return workspace?.bankId ?? null
      })
    },
    async activeEditor(): Promise<EditorWorkspace | null> {
      return transact(EDITOR_WORKSPACE_STORE, 'readonly', async (transaction) => {
        return await requestOf(
          transaction.objectStore(EDITOR_WORKSPACE_STORE).get('active'),
        ) as EditorWorkspace | undefined ?? null
      })
    },
    async workspace(context: BankWorkspaceContext): Promise<QuestionBankTabsWorkspace> {
      await workspaceWrites
      return transact(QUESTION_BANK_WORKSPACE_STORE, 'readonly', async (transaction) => {
        const stored = await requestOf(
          transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).get(tabsKey(context)),
        ) as StoredTabsWorkspace | undefined
        return stored ? copyTabsWorkspace(stored) : copyTabsWorkspace(DEFAULT_BANK_TABS_WORKSPACE)
      })
    },
    async saveWorkspace(
      context: BankWorkspaceContext,
      workspace: QuestionBankTabsWorkspace,
    ): Promise<QuestionBankTabsWorkspace> {
      const saved = copyTabsWorkspace(workspace)
      return queueWorkspaceWrite(async () => {
        await transact(QUESTION_BANK_WORKSPACE_STORE, 'readwrite', (transaction) => {
          transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).put({
            key: tabsKey(context), examId: context.examId, ...saved,
          } satisfies StoredTabsWorkspace)
        })
        return saved
      })
    },
    async openTab(context: BankWorkspaceContext, bankId: string) {
      return queueWorkspaceWrite(async () => {
        const bank = await readBank(await registry, bankId)
        if (!bank) return null
        const workspace = await transact(
          [QUESTION_BANK_WORKSPACE_STORE, EDITOR_WORKSPACE_STORE],
          'readwrite',
          async (transaction) => {
            const workspaces = transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE)
            const stored = await requestOf(workspaces.get(tabsKey(context))) as StoredTabsWorkspace | undefined
            const next = openBankTab(stored ?? DEFAULT_BANK_TABS_WORKSPACE, bankId)
            workspaces.put({
              key: tabsKey(context), examId: context.examId, ...next,
            } satisfies StoredTabsWorkspace)
            transaction.objectStore(EDITOR_WORKSPACE_STORE).put({
              key: 'active', mode: 'exam', resourceId: context.examId,
            } satisfies EditorWorkspace)
            return next
          },
        )
        return { bank, workspace }
      })
    },
    async closeTab(context: BankWorkspaceContext, bankId: string) {
      return queueWorkspaceWrite(() => transact(
        [QUESTION_BANK_WORKSPACE_STORE, EDITOR_WORKSPACE_STORE],
        'readwrite',
        async (transaction) => {
          const workspaces = transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE)
          const stored = await requestOf(workspaces.get(tabsKey(context))) as StoredTabsWorkspace | undefined
          const next = closeBankTab(stored ?? DEFAULT_BANK_TABS_WORKSPACE, bankId)
          workspaces.put({
            key: tabsKey(context), examId: context.examId, ...next,
          } satisfies StoredTabsWorkspace)
          return next
        },
      ))
    },
    async updateFilter(
      context: BankWorkspaceContext,
      bankId: string,
      filter: QuestionBankFilter,
    ) {
      return mutateWorkspace(context, (workspace) => updateBankTabFilter(workspace, bankId, filter))
    },
    async updatePane(context: BankWorkspaceContext, bankPercent: number) {
      return mutateWorkspace(context, (workspace) => ({
        ...copyTabsWorkspace(workspace),
        pane: { ...copyPanes(workspace.pane), bankPercent: Math.min(80, Math.max(20, bankPercent)) },
      }))
    },
    async updatePanes(
      context: BankWorkspaceContext,
      change: Partial<Pick<EditorPanes, 'bankOpen' | 'outlineOpen'>>,
    ) {
      return mutateWorkspace(context, (workspace) => ({
        ...copyTabsWorkspace(workspace),
        pane: { ...copyPanes(workspace.pane), ...change },
      }))
    },
    async carryWorkspace(from: BankWorkspaceContext, to: BankWorkspaceContext) {
      return service.saveWorkspace(to, await service.workspace(from))
    },
    /** The Question Bank Pop-over's tabs and their filters. Deleting a bank
     *  closes its tab here as it does in every Exam's. */
    async popOverWorkspace(): Promise<QuestionBankTabsWorkspace> {
      await workspaceWrites
      return transact(QUESTION_BANK_WORKSPACE_STORE, 'readonly', async (transaction) => {
        const stored = await requestOf(
          transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).get(POP_OVER_KEY),
        ) as StoredPopOverWorkspace | undefined
        return copyTabsWorkspace(stored ?? DEFAULT_BANK_TABS_WORKSPACE)
      })
    },
    async savePopOverWorkspace(workspace: QuestionBankTabsWorkspace): Promise<void> {
      const saved = copyTabsWorkspace(workspace)
      await queueWorkspaceWrite(() => transact(QUESTION_BANK_WORKSPACE_STORE, 'readwrite', (transaction) => {
        transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).put({
          key: POP_OVER_KEY, ...saved,
        } satisfies StoredPopOverWorkspace)
      }))
    },
    /**
     * Apply one import: create or append to banks, store Media Assets, and
     * create each allowed Exam, all or nothing.
     *
     * Each Exam lives in its own database, so those are written first and are
     * invisible until the one registry transaction below lists them. If that
     * transaction fails — an existing target bank gone, storage full — it
     * aborts every bank, Question and Exam entry together, and the Exam
     * databases written ahead of it are deleted before the failure is
     * reported.
     */
    async commitImport(
      proposal: import('../import/package-import').ImportProposal,
      selection: import('../import/import-selection').ImportSelection,
      options: {
        /** Pending Images resolved in Resolve Images. */
        resolution?: import('../editor/pending-images').PendingImageResolution
        /** Measures a Word Bank answer, so a Matching position the record
         *  does not place takes the layout that fits (`wordBankLayoutFor`). */
        bankAnswerWidth?: import('../export/export-plan').BankAnswerWidth
        /** What the import history records once it lands: the file, and the
         *  waiting import it finishes — whose Source Document is then deleted
         *  — when it was paired with one. */
        history?: {
          fileName: string
          kind: import('../import/import-history').ImportFileKind
          waitingImportId?: string
        }
      } = {},
    ): Promise<ImportResult> {
      const { planImport } = await import('../import/package-commit')
      const plan = planImport(proposal, selection, createId, options.resolution, options.bankAnswerWidth)
      const timestamp = now().toISOString()
      const written: string[] = []
      const bankNames = new Map(plan.banks.flatMap(({ bankId, created }) => (created ? [[bankId, created.name] as const] : [])))
      try {
        for (const exam of plan.exams) {
          written.push(exam.examId)
          const backend = createIndexedDBAuthoringBackend(examDatabaseName(exam.examId))
          try {
            await backend.initialize(exam.saved, { ...exam.saved, dirty: false })
          } finally {
            await backend.close()
          }
        }
        await transact(
          [
            QUESTION_BANK_REGISTRY_STORE,
            CANONICAL_QUESTION_STORE,
            MEDIA_ASSET_STORE,
            QUESTION_BANK_WORKSPACE_STORE,
            EXAM_STORE,
          ],
          'readwrite',
          async (transaction) => {
            const registryStore = transaction.objectStore(QUESTION_BANK_REGISTRY_STORE)
            const questionStore = transaction.objectStore(CANONICAL_QUESTION_STORE)
            for (const bank of plan.banks) {
              if (bank.created) {
                registryStore.add({
                  id: bank.bankId,
                  ...bank.created,
                  createdAt: timestamp,
                  lastUpdatedAt: timestamp,
                  questionIds: bank.questions.map(({ id }) => id),
                } satisfies StoredBank)
              } else {
                const existing = await requestOf(registryStore.get(bank.bankId)) as StoredBank | undefined
                if (!existing) throw new Error(t('errors.targetBankGone'))
                bankNames.set(bank.bankId, existing.name)
                registryStore.put({
                  ...existing,
                  lastUpdatedAt: timestamp,
                  questionIds: [...existing.questionIds, ...bank.questions.map(({ id }) => id)],
                } satisfies StoredBank)
              }
              for (const question of bank.questions) {
                questionStore.add({ ...question, bankId: bank.bankId } satisfies StoredQuestion)
              }
            }
            const mediaStore = transaction.objectStore(MEDIA_ASSET_STORE)
            for (const asset of plan.media) {
              mediaStore.put({
                hash: asset.id.slice('sha256:'.length),
                mimeType: asset.mimeType,
                bytes: asset.bytes.slice().buffer,
                width: asset.width,
                height: asset.height,
              })
            }
            const workspaces = transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE)
            const firstBank = plan.banks[0]
            if (firstBank) workspaces.put({ key: 'active', bankId: firstBank.bankId } satisfies BankWorkspace)
            for (const exam of plan.exams) {
              transaction.objectStore(EXAM_STORE).add({
                id: exam.examId,
                createdAt: timestamp,
                lastOpenedAt: timestamp,
              })
              // An imported Exam opens with the banks it was built from as
              // its tabs, the first of them active.
              const tabs = exam.bankIds.reduce(openBankTab, DEFAULT_BANK_TABS_WORKSPACE)
              workspaces.put({
                key: tabsKey({ examId: exam.examId }),
                examId: exam.examId,
                ...tabs,
                activeBankId: exam.bankIds[0] ?? null,
              } satisfies StoredTabsWorkspace)
            }
          },
        )
      } catch (error) {
        await Promise.all(written.map((id) => new Promise<void>((resolve) => {
          const request = indexedDB.deleteDatabase(examDatabaseName(id))
          request.onsuccess = request.onblocked = request.onerror = () => resolve()
        })))
        throw error
      }
      void requestPersistentStorage()
      if (options.history) {
        const [{ recordImport }, { pendingImagesOfQuestions }] = await Promise.all([
          import('../import/import-history'),
          import('../editor/pending-images'),
        ])
        await recordImport(options.history, {
          banks: plan.banks.map(({ bankId }) => ({ id: bankId, name: bankNames.get(bankId) ?? '' })),
          exams: plan.exams.map(({ examId, saved }) => ({ id: examId, name: saved.workingCopy.title })),
          questions: plan.banks.reduce((total, { questions }) => total + questions.length, 0),
          picturesNeeded: plan.banks.reduce((total, { questions }) => total + pendingImagesOfQuestions(questions).length, 0),
        }).catch(() => undefined)
      }
      return {
        createdBankIds: plan.banks.filter(({ created }) => created).map(({ bankId }) => bankId),
        updatedBankIds: plan.banks.filter(({ created }) => !created).map(({ bankId }) => bankId),
        createdExamIds: plan.exams.map(({ examId }) => examId),
        questionCount: plan.banks.reduce((total, { questions }) => total + questions.length, 0),
      }
    },
    async create(): Promise<QuestionBankResource> {
      const timestamp = now().toISOString()
      const bank: QuestionBankResource = {
        id: createId(),
        name: untitledQuestionBank(),
        createdAt: timestamp,
        lastUpdatedAt: timestamp,
        questions: [],
      }
      await transact(
        [QUESTION_BANK_REGISTRY_STORE, QUESTION_BANK_WORKSPACE_STORE],
        'readwrite',
        (transaction) => {
          transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).add({
            id: bank.id,
            name: bank.name,
            createdAt: bank.createdAt,
            lastUpdatedAt: bank.lastUpdatedAt,
            questionIds: [],
          } satisfies StoredBank)
          transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).put({ key: 'active', bankId: bank.id } satisfies BankWorkspace)
        },
      )
      return bank
    },
    /**
     * Tanulói példány importja: a bank és a képei egy tranzakcióban kerülnek a
     * tárolóba, `student: true` jelzéssel. Ez a bank nem szerkeszthető.
     */
    async importStudentBank(input: {
      name: string
      questions: Question[]
      media: { hash: string; mimeType: string; bytes: ArrayBuffer; width: number; height: number }[]
      /** A forrás bank kulcsa: ha már van ilyen, azt frissítjük. */
      studentKey?: string
    }): Promise<QuestionBankResource> {
      const timestamp = now().toISOString()
      // Ugyanaz a tanulói példány újra: a bank azonosítója marad, tehát a
      // mentett gyakorló-eredmények nem szakadnak el.
      if (input.studentKey) {
        const database = await registry
        const scan = database.transaction(QUESTION_BANK_REGISTRY_STORE, 'readonly')
        const stored = (await requestOf(scan.objectStore(QUESTION_BANK_REGISTRY_STORE).getAll())) as StoredBank[]
        await completionOf(scan)
        const existing = stored.find((bank) => bank.student === true && bank.studentKey === input.studentKey)
        if (existing) {
          await transact(
            [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE, MEDIA_ASSET_STORE],
            'readwrite',
            (transaction) => {
              const questionStore = transaction.objectStore(CANONICAL_QUESTION_STORE)
              for (const questionId of existing.questionIds) questionStore.delete(questionId)
              for (const question of input.questions) {
                questionStore.put({ ...question, bankId: existing.id } satisfies StoredQuestion)
              }
              const mediaStore = transaction.objectStore(MEDIA_ASSET_STORE)
              for (const asset of input.media) mediaStore.put(asset)
              transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).put({
                ...existing,
                name: input.name,
                lastUpdatedAt: timestamp,
                questionIds: input.questions.map((question) => question.id),
              } satisfies StoredBank)
            },
          )
          return (
            (await readBank(database, existing.id)) ?? {
              id: existing.id,
              name: input.name,
              student: true,
              ...(existing.studentKey ? { studentKey: existing.studentKey } : {}),
              createdAt: existing.createdAt,
              lastUpdatedAt: timestamp,
              questions: input.questions,
            }
          )
        }
      }
      const bank: QuestionBankResource = {
        id: createId(),
        name: input.name,
        student: true,
        ...(input.studentKey ? { studentKey: input.studentKey } : {}),
        createdAt: timestamp,
        lastUpdatedAt: timestamp,
        questions: input.questions,
      }
      await transact(
        [
          QUESTION_BANK_REGISTRY_STORE,
          CANONICAL_QUESTION_STORE,
          MEDIA_ASSET_STORE,
          QUESTION_BANK_WORKSPACE_STORE,
        ],
        'readwrite',
        (transaction) => {
          transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).add({
            id: bank.id,
            name: bank.name,
            student: true,
            ...(input.studentKey ? { studentKey: input.studentKey } : {}),
            createdAt: bank.createdAt,
            lastUpdatedAt: bank.lastUpdatedAt,
            questionIds: bank.questions.map((question) => question.id),
          } satisfies StoredBank)
          const questionStore = transaction.objectStore(CANONICAL_QUESTION_STORE)
          for (const question of bank.questions) {
            questionStore.add({ ...question, bankId: bank.id } satisfies StoredQuestion)
          }
          const mediaStore = transaction.objectStore(MEDIA_ASSET_STORE)
          for (const asset of input.media) mediaStore.put(asset)
          transaction
            .objectStore(QUESTION_BANK_WORKSPACE_STORE)
            .put({ key: 'active', bankId: bank.id } satisfies BankWorkspace)
        },
      )
      return bank
    },
    async read(id: string) {
      return readBank(await registry, id)
    },
    /**
     * Másolat egy kérdésbankról: ugyanazok a kérdések **új azonosítóval** (a
     * másolat önálló bank, a kérdései nem ütközhetnek az eredetivel), a neve
     * „(másolat)" végű, a szerzői adatok átjönnek.
     */
    async duplicate(id: string): Promise<QuestionBankResource | null> {
      const source = await service.read(id)
      if (!source) return null
      const copy = await service.create()
      await service.commit(copy.id, { kind: 'rename', name: t('bank.copyName', { name: source.name }) })
      if (source.description || source.author) {
        await service.commit(copy.id, {
          kind: 'update-provenance',
          provenance: { description: source.description, author: source.author },
        })
      }
      if (source.questions.length > 0) {
        await service.commit(copy.id, {
          kind: 'create-questions',
          questions: source.questions.map((question) => duplicateQuestion(question)),
        })
      }
      return (await service.read(copy.id)) ?? copy
    },
    async ownerOfQuestion(questionId: string): Promise<QuestionBankResource | null> {
      const database = await registry
      const transaction = database.transaction(CANONICAL_QUESTION_STORE, 'readonly')
      const stored = await requestOf(
        transaction.objectStore(CANONICAL_QUESTION_STORE).get(questionId),
      ) as StoredQuestion | undefined
      await completionOf(transaction)
      return stored ? readBank(database, stored.bankId) : null
    },
    /** The Questions these ids name, wherever they live, each with the bank
     *  that owns it, in the order asked for. An id nothing owns any more is
     *  left out. */
    async locateQuestions(questionIds: readonly string[]): Promise<{ bankId: string; question: Question }[]> {
      const database = await registry
      const transaction = database.transaction(CANONICAL_QUESTION_STORE, 'readonly')
      const store = transaction.objectStore(CANONICAL_QUESTION_STORE)
      const stored = await Promise.all(
        questionIds.map((id) => requestOf(store.get(id)) as Promise<StoredQuestion | undefined>),
      )
      await completionOf(transaction)
      return stored.flatMap((question) =>
        question ? [{ bankId: question.bankId, question: questionOf(question) }] : [])
    },
    async open(id: string): Promise<QuestionBankResource | null> {
      const bank = await readBank(await registry, id)
      if (!bank) return null
      await transact([QUESTION_BANK_WORKSPACE_STORE], 'readwrite', (transaction) => {
        transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).put({ key: 'active', bankId: id } satisfies BankWorkspace)
      })
      return bank
    },
    async permanentlyDeleteQuestion(
      bankId: string,
      questionId: string,
      cascade: DeletionCascade,
    ): Promise<QuestionBankResource | null> {
      const before = await readBank(await registry, bankId)
      if (!before) throw new Error(t('errors.bankUnavailable'))
      if (!before.questions.some(({ id }) => id === questionId)) throw new Error(t('errors.questionNotInBank'))
      const exams = await cascade([questionId])
      const timestamp = now().toISOString()
      try {
        const remainingIds = before.questions.map(({ id }) => id).filter((id) => id !== questionId)
        const removeBank = isUntitledQuestionBankName(before.name) && remainingIds.length === 0
        await transact(
          [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE, QUESTION_BANK_WORKSPACE_STORE, EDITOR_WORKSPACE_STORE],
          'readwrite',
          async (transaction) => {
            transaction.objectStore(CANONICAL_QUESTION_STORE).delete(questionId)
            if (!removeBank) {
              const registryStore = transaction.objectStore(QUESTION_BANK_REGISTRY_STORE)
              const stored = await requestOf(registryStore.get(bankId)) as StoredBank | undefined
              const history = [...(stored?.history ?? []), {
                at: timestamp,
                label: t('bank.step.delete'),
                name: before.name,
                questions: before.questions,
              } as BankSnapshot].slice(-HISTORY_DEPTH)
              registryStore.put({
                id: before.id, name: before.name, createdAt: before.createdAt,
                history,
                ...(before.description !== undefined ? { description: before.description } : {}),
                ...(before.author !== undefined ? { author: before.author } : {}),
                ...(before.license !== undefined ? { license: before.license } : {}),
                lastUpdatedAt: timestamp, questionIds: remainingIds,
              } satisfies StoredBank)
              return
            }
            await removeBankFromWorkspaceTransaction(transaction, bankId)
          },
        )
        await exams.finalize().catch((error) => console.error('Could not clean up a pristine Exam after deletion', error))
        await collectUnusedMediaAssets().catch((error) => console.error('Could not collect unused media', error))
        void requestPersistentStorage()
        return removeBank ? null : {
          ...before,
          lastUpdatedAt: timestamp,
          questions: before.questions.filter(({ id }) => id !== questionId),
        }
      } catch (error) {
        await exams.rollback()
        throw error
      }
    },
    async permanentlyDeleteBank(bankId: string, cascade: DeletionCascade): Promise<void> {
      const before = await readBank(await registry, bankId)
      if (!before) throw new Error(t('errors.bankUnavailable'))
      const exams = await cascade(before.questions.map(({ id }) => id))
      try {
        await transact(
          [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE, QUESTION_BANK_WORKSPACE_STORE, EDITOR_WORKSPACE_STORE],
          'readwrite',
          async (transaction) => {
            const questions = transaction.objectStore(CANONICAL_QUESTION_STORE)
            for (const question of before.questions) questions.delete(question.id)
            await removeBankFromWorkspaceTransaction(transaction, bankId)
          },
        )
        await exams.finalize().catch((error) => console.error('Could not clean up a pristine Exam after deletion', error))
        await collectUnusedMediaAssets().catch((error) => console.error('Could not collect unused media', error))
        void requestPersistentStorage()
      } catch (error) {
        await exams.rollback()
        throw error
      }
    },
    /** A legutóbbi lépés visszavonása (legfeljebb `HISTORY_DEPTH` lépés). */
    async undo(id: string): Promise<{ bank: QuestionBankResource; label: string } | null> {
      const timestamp = now().toISOString()
      const label = await transact(
        [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE],
        'readwrite',
        async (transaction) => {
          const banks = transaction.objectStore(QUESTION_BANK_REGISTRY_STORE)
          const questions = transaction.objectStore(CANONICAL_QUESTION_STORE)
          const bank = await requestOf(banks.get(id)) as StoredBank | undefined
          if (!bank) return null
          const history = bank.history ?? []
          const snapshot = history[history.length - 1]
          if (!snapshot) return null

          const keep = new Set(snapshot.questions.map((question) => question.id))
          for (const questionId of bank.questionIds) {
            if (!keep.has(questionId)) questions.delete(questionId)
          }
          // Ha egy áthelyezést vonunk vissza, a kérdés ne maradjon a másik
          // bankban is: a visszaállított azonosítók máshonnan kikerülnek.
          const restored = new Set(snapshot.questions.map((question) => question.id))
          const otherBanks = await requestOf(banks.getAll()) as StoredBank[]
          for (const other of otherBanks) {
            if (other.id === id) continue
            const left = other.questionIds.filter((questionId) => !restored.has(questionId))
            if (left.length === other.questionIds.length) continue
            banks.put({ ...other, questionIds: left, lastUpdatedAt: timestamp })
          }
          for (const question of snapshot.questions) {
            questions.put({ ...question, bankId: id } satisfies StoredQuestion)
          }
          banks.put({
            ...bank,
            name: snapshot.name,
            questionIds: snapshot.questions.map((question) => question.id),
            lastUpdatedAt: timestamp,
            history: history.slice(0, -1),
          })
          return snapshot.label
        },
      )
      if (label === null) return null
      const bank = await readBank(await registry, id)
      return bank ? { bank, label } : null
    },
    /**
     * Kérdések áthelyezése másik bankba (C7): a kérdés **azonosítója marad**
     * (a statisztika és a hozzá tartozó kép is hozzátartozik), csak a bankja
     * változik. Mindkét bank kap előzmény-lépést, tehát mindkét oldalon
     * visszavonható.
     */
    async moveQuestions(
      fromBankId: string,
      questionIds: readonly string[],
      toBankId: string,
    ): Promise<{ from: QuestionBankResource; to: QuestionBankResource } | null> {
      if (fromBankId === toBankId) return null
      const timestamp = now().toISOString()
      const moved = await transact(
        [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE],
        'readwrite',
        async (transaction) => {
          const banks = transaction.objectStore(QUESTION_BANK_REGISTRY_STORE)
          const questions = transaction.objectStore(CANONICAL_QUESTION_STORE)
          const fromRecord = await requestOf(banks.get(fromBankId)) as StoredBank | undefined
          const toRecord = await requestOf(banks.get(toBankId)) as StoredBank | undefined
          if (!fromRecord || !toRecord) return null
          const moving = fromRecord.questionIds.filter((id) => questionIds.includes(id))
          if (moving.length === 0) return null

          for (const id of moving) {
            const stored = await requestOf(questions.get(id)) as StoredQuestion | undefined
            if (stored) questions.put({ ...stored, bankId: toBankId })
          }
          const step = t('bank.step.move')
          banks.put({
            ...fromRecord,
            history: withSnapshot(fromRecord, await snapshotOf(transaction, fromRecord, step, timestamp)),
            questionIds: fromRecord.questionIds.filter((id) => !moving.includes(id)),
            lastUpdatedAt: timestamp,
          })
          banks.put({
            ...toRecord,
            history: withSnapshot(toRecord, await snapshotOf(transaction, toRecord, step, timestamp)),
            questionIds: [...toRecord.questionIds, ...moving],
            lastUpdatedAt: timestamp,
          })
          return { count: moving.length }
        },
      )
      if (!moved) return null
      const [from, to] = await Promise.all([
        readBank(await registry, fromBankId),
        readBank(await registry, toBankId),
      ])
      return from && to ? { from, to } : null
    },
    /** Hány lépés vonható vissza — a gomb állapotához. */
    async historyLength(id: string): Promise<number> {
      const database = await registry
      const transaction = database.transaction(QUESTION_BANK_REGISTRY_STORE, 'readonly')
      const stored = await requestOf(transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).get(id)) as StoredBank | undefined
      await completionOf(transaction)
      return stored?.history?.length ?? 0
    },
    async commitCanonicalQuestion(
      id: string,
      question: Question,
      propagate: (question: Question) => Promise<void>,
    ): Promise<QuestionBankResource> {
      const before = await readBank(await registry, id)
      if (!before) throw new Error(t('errors.bankUnavailable'))
      const previous = before.questions.find((candidate) => candidate.id === question.id)
      if (!previous) throw new Error(t('errors.questionNotInBank'))
      try {
        const updated = await service.commit(id, { kind: 'update-question', question }, false)
        await propagate(question)
        void requestPersistentStorage()
        return updated
      } catch (error) {
        // Exam projection handles its own compensation. Restore the exact
        // canonical record and bank timestamp so a failed multi-resource save
        // is observationally identical to no save at all.
        await transact(
          [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE],
          'readwrite',
          (transaction) => {
            const stored = transaction.objectStore(CANONICAL_QUESTION_STORE)
            stored.put({ ...previous, bankId: id } satisfies StoredQuestion)
            const { questions: previousQuestions, ...storedBank } = before
            transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).put({
              ...storedBank,
              questionIds: previousQuestions.map((candidate) => candidate.id),
            } satisfies StoredBank)
          },
        ).catch(() => undefined)
        throw error
      }
    },
    async commit(
      id: string,
      change: BankChange,
      requestDurability = true,
    ): Promise<QuestionBankResource> {
      const timestamp = now().toISOString()
      await transact(
        [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE],
        'readwrite',
        async (transaction) => {
          const banks = transaction.objectStore(QUESTION_BANK_REGISTRY_STORE)
          const questions = transaction.objectStore(CANONICAL_QUESTION_STORE)
          const bank = await requestOf(banks.get(id)) as StoredBank | undefined
          if (!bank) throw new Error(t('errors.bankUnavailable'))
          const history = withSnapshot(bank, await snapshotOf(transaction, bank, labelOf(change), timestamp))

          if (change.kind === 'rename') {
            if (change.name === bank.name) return
            banks.put({ ...bank, history, name: change.name, lastUpdatedAt: timestamp })
            return
          }

          if (change.kind === 'update-provenance') {
            const next = {
              ...bank,
              description: change.provenance.description?.trim() || undefined,
              author: change.provenance.author?.trim() || undefined,
              license: change.provenance.license?.name.trim()
                ? {
                    name: change.provenance.license.name.trim(),
                    ...(change.provenance.license.url?.trim()
                      ? { url: change.provenance.license.url.trim() }
                      : {}),
                  }
                : undefined,
            }
            if (JSON.stringify(next) === JSON.stringify(bank)) return
            banks.put({ ...next, history, lastUpdatedAt: timestamp })
            return
          }

          if (change.kind === 'create-questions') {
            for (const question of change.questions) {
              const existing = await requestOf(questions.get(question.id)) as StoredQuestion | undefined
              if (existing) throw new Error(t('errors.questionAlreadyInBank'))
              questions.add({ ...question, bankId: id } satisfies StoredQuestion)
            }
            if (change.questions.length === 0) return
            banks.put({
              ...bank,
              history,
              questionIds: [...bank.questionIds, ...change.questions.map(({ id }) => id)],
              lastUpdatedAt: timestamp,
            })
            return
          }

          if (change.kind === 'create-question') {
            const existing = await requestOf(questions.get(change.question.id)) as StoredQuestion | undefined
            if (existing) throw new Error(t('errors.questionAlreadyInBank'))
            questions.add({ ...change.question, bankId: id } satisfies StoredQuestion)
            banks.put({ ...bank, history, questionIds: [...bank.questionIds, change.question.id], lastUpdatedAt: timestamp })
            return
          }

          const questionId = change.kind === 'update-question'
            ? change.question.id
            : change.questionId
          const existing = await requestOf(questions.get(questionId)) as StoredQuestion | undefined
          if (!existing || existing.bankId !== id || !bank.questionIds.includes(questionId)) {
            throw new Error(t('errors.questionNotInBank'))
          }
          if (change.kind === 'update-question') {
            if (change.question.type !== existing.type) {
              throw new Error(t('errors.typeFixed'))
            }
            if (JSON.stringify(questionOf(existing)) === JSON.stringify(change.question)) return
            questions.put({ ...change.question, bankId: id } satisfies StoredQuestion)
            banks.put({ ...bank, history, lastUpdatedAt: timestamp })
          } else if (change.kind === 'duplicate-question') {
            const copy = duplicateQuestion(questionOf(existing))
            questions.add({ ...copy, bankId: id } satisfies StoredQuestion)
            const at = bank.questionIds.indexOf(questionId)
            const questionIds = [...bank.questionIds]
            questionIds.splice(at + 1, 0, copy.id)
            banks.put({ ...bank, history, questionIds, lastUpdatedAt: timestamp })
          }
        },
      )
      const updated = await readBank(await registry, id)
      if (!updated) throw new Error(t('errors.bankUnavailable'))
      if (requestDurability) void requestPersistentStorage()
      return updated
    },
    /** Minden bank kérdés-azonosítói egyetlen olvasással — a gyűjtemény
     * felépítéséhez, hogy ne kelljen bankonként újraolvasni a teljes táblát. */
    async questionIds(): Promise<Map<string, string[]>> {
      const database = await registry
      const transaction = database.transaction(CANONICAL_QUESTION_STORE, 'readonly')
      const [questions] = await Promise.all([
        requestOf(transaction.objectStore(CANONICAL_QUESTION_STORE).getAll()) as Promise<StoredQuestion[]>,
        completionOf(transaction),
      ])
      const byBank = new Map<string, string[]>()
      for (const question of questions) {
        if (!question.bankId) continue
        const owned = byBank.get(question.bankId)
        if (owned) owned.push(question.id)
        else byBank.set(question.bankId, [question.id])
      }
      return byBank
    },
    async recent(): Promise<QuestionBankSummary[]> {
      const database = await registry
      const transaction = database.transaction(
        [QUESTION_BANK_REGISTRY_STORE, CANONICAL_QUESTION_STORE],
        'readonly',
      )
      const [banks, questions] = await Promise.all([
        requestOf(transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).getAll()) as Promise<StoredBank[]>,
        requestOf(transaction.objectStore(CANONICAL_QUESTION_STORE).getAll()) as Promise<StoredQuestion[]>,
        completionOf(transaction),
      ])
      return banks.map((bank) => {
        const owned = questions.filter((question) => question.bankId === bank.id)
        return {
          id: bank.id,
          name: bank.name,
          ...(bank.description !== undefined ? { description: bank.description } : {}),
          ...(bank.author !== undefined ? { author: bank.author } : {}),
          ...(bank.license !== undefined ? { license: { ...bank.license } } : {}),
          createdAt: bank.createdAt,
          lastUpdatedAt: bank.lastUpdatedAt,
          questionCount: owned.length,
          topics: [...new Set(owned.flatMap((question) => question.topics ?? []))],
        }
      }).sort((left, right) => right.lastUpdatedAt.localeCompare(left.lastUpdatedAt))
    },
    async removePristine(id: string): Promise<boolean> {
      const bank = await readBank(await registry, id)
      if (!isPristineQuestionBank(bank)) return false
      await transact(
        [QUESTION_BANK_REGISTRY_STORE, QUESTION_BANK_WORKSPACE_STORE],
        'readwrite',
        async (transaction) => {
          transaction.objectStore(QUESTION_BANK_REGISTRY_STORE).delete(id)
          const bankWorkspace = await requestOf(transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).get('active')) as BankWorkspace | undefined
          if (bankWorkspace?.bankId === id) transaction.objectStore(QUESTION_BANK_WORKSPACE_STORE).delete('active')
        },
      )
      return true
    },
    async cleanupPristine({ includeActive = false }: { includeActive?: boolean } = {}) {
      const active = await service.activeId()
      const banks = await service.recent()
      await Promise.all(
        banks
          // Egy bank csak akkor lehet eldobható, ha még nem nevezték el: a
          // nevesített bankokhoz nem nyúlunk, és a teljes rekordjukat sem
          // olvassuk ki (ez száznál több banknál másodperceket vitt el).
          .filter((bank) => isUntitledQuestionBankName(bank.name))
          .filter((bank) => includeActive || bank.id !== active)
          .map((bank) => service.removePristine(bank.id)),
      )
    },
  }
  return service
}

export type QuestionBankWorkspaceService = ReturnType<typeof createQuestionBankWorkspaceService>

/** React-facing commit boundary. State changes only after the durable operation succeeds. */
export function createQuestionBankResourceStore(
  initial: QuestionBankResource,
  commit: (change: BankChange) => Promise<QuestionBankResource>,
) {
  let state = initial
  const listeners = new Set<() => void>()
  const apply = async (change: BankChange) => {
    const durable = await commit(change)
    state = durable
    for (const listener of listeners) listener()
  }
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    rename: (name: string) => apply({ kind: 'rename', name }),
    updateProvenance: (provenance: QuestionBankProvenance) =>
      apply({ kind: 'update-provenance', provenance }),
    createQuestion: (question: Question) => apply({ kind: 'create-question', question }),
    updateQuestion: (question: Question) => apply({ kind: 'update-question', question }),
    duplicateQuestion: (questionId: string) => apply({ kind: 'duplicate-question', questionId }),
  }
}

export type QuestionBankResourceStore = ReturnType<typeof createQuestionBankResourceStore>
