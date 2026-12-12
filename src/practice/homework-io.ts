import { createQuestionBankWorkspaceService, type QuestionBankResource } from '../bank/question-bank-workspaces'
import { plainTextOf, stemNodesOf } from '../editor/question-doc'
import type { Question as BankQuestion } from '../exam/exam'
import type { QuestionBankRecord } from '../export/question-bank-export'
import { prepareQuestionBankExport } from '../export/question-bank-export'
import { recordQuestionResult } from '../game/question-stats'
import { loadResult, saveResult } from '../game/results-store'
import { importedQuestionsFromRecord } from '../import/question-bank-import'
import {
  HomeworkError,
  decodeHomeworkPack,
  decodeHomeworkReceipt,
  encodeHomeworkPack,
  homeworkFileName,
  isHomeworkPackFile,
  listHomeworkChallenges,
  mergeHomeworkReceiptsIntoResult,
  saveAssignedHomework,
  saveHomeworkChallenge,
  verifyHomeworkReceipt,
  type HomeworkReceiptPayload,
} from './homework'

function downloadBlob(name: string, content: string, mime = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
}

function promptPreviewOf(question: BankQuestion): string {
  const text = stemNodesOf(question.doc).map(plainTextOf).join(' ').replace(/\s+/g, ' ').trim()
  if (!text) return '?'
  return text.length > 90 ? `${text.slice(0, 89)}…` : text
}

/**
 * Házi feladat csomag létrehozása és letöltése a tanár kérdésbankjából, a
 * helyi nyilvántartásba rögzítve, hogy a visszaküldött nyugták hitelesíthetők
 * legyenek.
 */
export async function exportHomeworkPack(input: {
  bank: QuestionBankResource
  questions?: readonly BankQuestion[]
  title: string
  dueAt?: string
}): Promise<{ challengeId: string; fileName: string }> {
  const selected = input.questions ? [...input.questions] : input.bank.questions
  if (selected.length === 0) {
    throw new HomeworkError('Nincs kiválasztott kérdés a házi feladathoz.')
  }
  const subsetBank: QuestionBankResource = {
    ...input.bank,
    name: input.title.trim() || input.bank.name,
    questions: selected,
  }
  const prepared = await prepareQuestionBankExport(subsetBank)
  const packed = await encodeHomeworkPack({
    record: prepared.record,
    files: prepared.files,
    title: subsetBank.name,
    ...(input.dueAt ? { dueAt: input.dueAt } : {}),
  })
  saveHomeworkChallenge({
    challengeId: packed.challengeId,
    bankId: input.bank.id,
    title: subsetBank.name,
    ...(input.dueAt ? { dueAt: input.dueAt } : {}),
    checkSalt: packed.checkSalt,
    createdAt: packed.file.createdAt,
    questions: selected.map((question) => ({
      id: question.id,
      prompt: promptPreviewOf(question),
    })),
  })
  const fileName = homeworkFileName(subsetBank.name)
  downloadBlob(fileName, packed.json)
  return { challengeId: packed.challengeId, fileName }
}

/**
 * Házi feladat csomag beolvasása a diák eszközén: a bank és a képek `student: true`
 * jelzéssel kerülnek a helyi tárolóba, majd a gyakorló felületre irányítunk.
 */
export async function importHomeworkPackFile(
  file: File,
): Promise<{ bankId: string; title: string; questions: number }> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await file.text())
  } catch {
    throw new HomeworkError('A fájl nem olvasható JSON.')
  }
  if (!isHomeworkPackFile(parsed)) throw new HomeworkError('Ez nem házi feladat csomag.')
  const decoded = await decodeHomeworkPack(parsed)
  const questions = importedQuestionsFromRecord(decoded.record)
  const media = decoded.record.media.map((asset: QuestionBankRecord['media'][number]) => {
    const bytes = decoded.files.get(asset.file)
    if (!bytes) throw new HomeworkError(`Hiányzó kép: ${asset.file}`)
    return {
      hash: asset.id.replace(/^sha256:/, ''),
      mimeType: asset.mimeType,
      bytes: bytes.slice().buffer,
      width: asset.width,
      height: asset.height,
    }
  })
  const bank = await createQuestionBankWorkspaceService().importStudentBank({
    name: decoded.title,
    questions,
    media,
    studentKey: `hw:${decoded.challengeId}`,
  })
  saveAssignedHomework({
    bankId: bank.id,
    challengeId: decoded.challengeId,
    title: decoded.title,
    ...(decoded.dueAt ? { dueAt: decoded.dueAt } : {}),
    checkSalt: decoded.checkSalt,
  })
  return { bankId: bank.id, title: decoded.title, questions: questions.length }
}

export function downloadHomeworkReceiptFile(name: string, json: string): void {
  downloadBlob(name, json)
}

/**
 * Tanári nyugta-visszaolvasás: egy vagy több beillesztett kód vagy JSON fájl
 * ellenőrzése és összefűzése a `results-store`-ba.
 */
export async function importHomeworkReceipts(inputs: readonly string[]): Promise<{
  importedCount: number
  errors: string[]
  challengeTitles: string[]
}> {
  const challenges = listHomeworkChallenges()
  const grouped = new Map<string, { challenge: ReturnType<typeof verifyHomeworkReceipt>; receipts: HomeworkReceiptPayload[] }>()
  const errors: string[] = []

  for (const raw of inputs) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    try {
      const receipt = decodeHomeworkReceipt(trimmed)
      const challenge = verifyHomeworkReceipt(receipt, challenges)
      const bucket = grouped.get(challenge.challengeId) ?? { challenge, receipts: [] }
      bucket.receipts.push(receipt)
      grouped.set(challenge.challengeId, bucket)
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }

  let importedCount = 0
  const challengeTitles: string[] = []
  for (const { challenge, receipts } of grouped.values()) {
    const existing = await loadResult(`homework-${challenge.challengeId}`)
    const { result, newPerQuestion } = mergeHomeworkReceiptsIntoResult(existing ?? undefined, challenge, receipts)
    await saveResult(result)
    for (const [questionId, delta] of newPerQuestion) {
      recordQuestionResult(questionId, delta.asked, delta.right)
    }
    importedCount += receipts.length
    challengeTitles.push(challenge.title)
  }

  return { importedCount, errors, challengeTitles }
}
