import type { QuestionBankRecord } from '../export/question-bank-export'
import type { GamePlayerResult, GameQuestionResult, GameResult, ResultCell } from '../game/results'

/**
 * Aszinkron „Házi feladat” kihívás — szerver nélkül, nulla személyes adat
 * feltöltésével.
 *
 * 1. A tanár csomagot készít (`testparrot/homework-pack`): a kérdések + képek
 *    tömörítve, olvasható fejléccel és egy helyben őrzött `checkSalt`-tal.
 * 2. A diák megnyitja a fájlt (`/hazi` vagy bárhol ejtve), megadja a nevét,
 *    végigcsinálja a feladatokat, majd kap egy tömörített, ellenőrző kóddal
 *    védett nyugtát (`TPP-HW1:...`, QR-kóddal és `.json` letöltéssel).
 * 3. A tanár a `/eredmenyek` oldalon beolvassa a diákok nyugtáit; a rendszer
 *    ellenőrzi az aláírást, és összefűzi őket egy közös `GameResult` mátrixba.
 */

export const HOMEWORK_PACK_FORMAT = 'testparrot/homework-pack'
export const HOMEWORK_PACK_VERSION = 1
export const HOMEWORK_RECEIPT_FORMAT = 'testparrot/homework-receipt'
export const HOMEWORK_RECEIPT_PREFIX = 'TPP-HW1:'
export const HOMEWORK_NOTICE =
  'Tesztpapagáj házi feladat csomag — nyisd meg a Tesztpapagájban a /hazi oldalon.'

const CHALLENGES_KEY = 'tesztpapagaj:homework-challenges'
const ASSIGNED_KEY = 'tesztpapagaj:homework-assigned'

export type HomeworkPackFile = {
  format: typeof HOMEWORK_PACK_FORMAT
  version: number
  encoding: 'base64' | 'gzip+base64'
  notice: string
  challengeId: string
  title: string
  questions: number
  dueAt?: string
  createdAt: number
  checksum: string
  payload: string
}

export type HomeworkAssignedMeta = {
  bankId: string
  challengeId: string
  title: string
  dueAt?: string
  checkSalt: string
}

export type HomeworkChallengeMeta = {
  challengeId: string
  bankId: string
  title: string
  dueAt?: string
  checkSalt: string
  createdAt: number
  questions: { id: string; prompt: string }[]
}

export type HomeworkReceiptPayload = {
  v: 1
  c: string
  n: string
  t: number
  q: string[]
  o: string
  s: string
}

export type HomeworkReceiptFile = {
  format: typeof HOMEWORK_RECEIPT_FORMAT
  version: 1
  code: string
  studentName: string
  title: string
  score: number
  total: number
  completedAt: number
}

export class HomeworkError extends Error {}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function fnv1a32(text: string, seed = 0x811c9dc5): string {
  let hash = seed >>> 0
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** 64 bites determinisztikus MAC két független FNV-1a körrel (szinkron, Node/Bun/böngésző-kompatibilis). */
function signText(text: string, salt: string): string {
  const left = fnv1a32(`${salt}:${text}`, 0x811c9dc5)
  const right = fnv1a32(`${text}:${salt}`, 0x9e3779b9)
  return `${left}${right}`
}

function randomToken(bytes = 8): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return Array.from(buf, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/')
  const rem = padded.length % 4
  const full = rem === 0 ? padded : padded + '='.repeat(4 - rem)
  return fromBase64(full)
}

function canCompress(): boolean {
  return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export function homeworkFileName(title: string): string {
  const base = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 60)
  return `${base || 'hazi-feladat'} (hazi).json`
}

export function homeworkReceiptFileName(title: string, studentName: string): string {
  const clean = (value: string) =>
    value.trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').slice(0, 40)
  return `${clean(title) || 'hazi'} - ${clean(studentName) || 'diak'} (nyugta).json`
}

export function isHomeworkPackFile(value: unknown): value is HomeworkPackFile {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<HomeworkPackFile>
  return candidate.format === HOMEWORK_PACK_FORMAT && typeof candidate.payload === 'string'
}

export async function encodeHomeworkPack(input: {
  record: QuestionBankRecord
  files: ReadonlyMap<string, Uint8Array>
  title?: string
  dueAt?: string
  challengeId?: string
  checkSalt?: string
  now?: number
}): Promise<{
  file: HomeworkPackFile
  json: string
  challengeId: string
  checkSalt: string
}> {
  const challengeId = input.challengeId ?? `hw-${randomToken(4)}`
  const checkSalt = input.checkSalt ?? randomToken(8)
  const title = (input.title ?? input.record.bank.name).trim() || input.record.bank.name
  const createdAt = input.now ?? Date.now()
  const assets = input.record.media.map((media) => {
    const bytes = input.files.get(media.file)
    if (!bytes) throw new HomeworkError(`Hiányzó kép: ${media.file}`)
    return { ...media, data: toBase64(bytes) }
  })
  const body = JSON.stringify({
    record: input.record,
    assets,
    challengeId,
    title,
    ...(input.dueAt ? { dueAt: input.dueAt } : {}),
    checkSalt,
  })
  const raw = new TextEncoder().encode(body)
  const packed = canCompress()
  const payload = toBase64(packed ? await gzip(raw) : raw)
  const file: HomeworkPackFile = {
    format: HOMEWORK_PACK_FORMAT,
    version: HOMEWORK_PACK_VERSION,
    encoding: packed ? 'gzip+base64' : 'base64',
    notice: HOMEWORK_NOTICE,
    challengeId,
    title,
    questions: input.record.bank.questions.length,
    ...(input.dueAt ? { dueAt: input.dueAt } : {}),
    createdAt,
    checksum: fnv1a32(payload),
    payload,
  }
  return { file, json: JSON.stringify(file, null, 2), challengeId, checkSalt }
}

export async function decodeHomeworkPack(value: unknown): Promise<{
  record: QuestionBankRecord
  files: Map<string, Uint8Array>
  challengeId: string
  title: string
  dueAt?: string
  checkSalt: string
}> {
  if (!isHomeworkPackFile(value)) throw new HomeworkError('Ez nem házi feladat csomag.')
  if (value.version !== HOMEWORK_PACK_VERSION) {
    throw new HomeworkError('A házi feladat újabb változatban készült — frissítsd az oldalt.')
  }
  if (fnv1a32(value.payload) !== value.checksum) {
    throw new HomeworkError('A fájl sérült: az ellenőrző összeg nem egyezik.')
  }
  let body: Uint8Array
  try {
    const bytes = fromBase64(value.payload)
    body = value.encoding === 'gzip+base64' ? await gunzip(bytes) : bytes
  } catch {
    throw new HomeworkError('A házi feladat tartalma nem olvasható.')
  }
  let parsed: {
    record?: QuestionBankRecord
    assets?: (QuestionBankRecord['media'][number] & { data: string })[]
    challengeId?: string
    title?: string
    dueAt?: string
    checkSalt?: string
  }
  try {
    parsed = JSON.parse(new TextDecoder().decode(body)) as typeof parsed
  } catch {
    throw new HomeworkError('A házi feladat tartalma nem olvasható.')
  }
  if (!parsed.record || !Array.isArray(parsed.assets) || !parsed.challengeId || !parsed.checkSalt) {
    throw new HomeworkError('A házi feladat csomag hiányos.')
  }
  const files = new Map<string, Uint8Array>()
  for (const asset of parsed.assets) files.set(asset.file, fromBase64(asset.data))
  return {
    record: parsed.record,
    files,
    challengeId: parsed.challengeId,
    title: parsed.title || value.title || parsed.record.bank.name,
    ...(parsed.dueAt ? { dueAt: parsed.dueAt } : {}),
    checkSalt: parsed.checkSalt,
  }
}

export function listHomeworkChallenges(): HomeworkChallengeMeta[] {
  try {
    const raw = storage()?.getItem(CHALLENGES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as HomeworkChallengeMeta[]) : []
  } catch {
    return []
  }
}

export function saveHomeworkChallenge(meta: HomeworkChallengeMeta): void {
  const existing = listHomeworkChallenges().filter((one) => one.challengeId !== meta.challengeId)
  const next = [meta, ...existing].slice(0, 100)
  try {
    storage()?.setItem(CHALLENGES_KEY, JSON.stringify(next))
  } catch {
    // Tárhely korlát esetén sem áll le az export.
  }
}

export function saveAssignedHomework(meta: HomeworkAssignedMeta): void {
  let all: Record<string, HomeworkAssignedMeta> = {}
  try {
    const raw = storage()?.getItem(ASSIGNED_KEY)
    if (raw) all = JSON.parse(raw) as Record<string, HomeworkAssignedMeta>
  } catch {
    all = {}
  }
  all[meta.bankId] = meta
  try {
    storage()?.setItem(ASSIGNED_KEY, JSON.stringify(all))
  } catch {
    // Ignore storage quota errors
  }
}

export function assignedHomeworkFor(bankId: string): HomeworkAssignedMeta | null {
  try {
    const raw = storage()?.getItem(ASSIGNED_KEY)
    if (!raw) return null
    const all = JSON.parse(raw) as Record<string, HomeworkAssignedMeta>
    return all[bankId] ?? null
  } catch {
    return null
  }
}

function receiptSigningInput(payload: Omit<HomeworkReceiptPayload, 's'>): string {
  return `${payload.v}|${payload.c}|${payload.n}|${payload.t}|${payload.q.join(',')}|${payload.o}`
}

export function encodeHomeworkReceipt(input: {
  challengeId: string
  checkSalt: string
  studentName: string
  completedAt?: number
  questionIds: readonly string[]
  outcomes: readonly ('R' | 'W')[]
  title: string
}): { code: string; file: HomeworkReceiptFile; json: string } {
  const studentName = input.studentName.trim().slice(0, 48) || 'Diák'
  const completedAt = input.completedAt ?? Date.now()
  const outcomeString = input.outcomes.join('')
  const base: Omit<HomeworkReceiptPayload, 's'> = {
    v: 1,
    c: input.challengeId,
    n: studentName,
    t: completedAt,
    q: [...input.questionIds],
    o: outcomeString,
  }
  const sig = signText(receiptSigningInput(base), input.checkSalt)
  const full: HomeworkReceiptPayload = { ...base, s: sig }
  const code = `${HOMEWORK_RECEIPT_PREFIX}${toBase64Url(new TextEncoder().encode(JSON.stringify(full)))}`
  const right = input.outcomes.filter((o) => o === 'R').length
  const file: HomeworkReceiptFile = {
    format: HOMEWORK_RECEIPT_FORMAT,
    version: 1,
    code,
    studentName,
    title: input.title,
    score: right,
    total: input.outcomes.length,
    completedAt,
  }
  return { code, file, json: JSON.stringify(file, null, 2) }
}

export function decodeHomeworkReceipt(rawInput: string): HomeworkReceiptPayload {
  const trimmed = rawInput.trim()
  let code = trimmed
  if (trimmed.startsWith('{')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new HomeworkError('A nyugta JSON fájl nem olvasható.')
    }
    const candidate = parsed as Partial<HomeworkReceiptFile>
    if (candidate.format !== HOMEWORK_RECEIPT_FORMAT || typeof candidate.code !== 'string') {
      throw new HomeworkError('Ez nem házi feladat nyugta.')
    }
    code = candidate.code.trim()
  }
  if (!code.startsWith(HOMEWORK_RECEIPT_PREFIX)) {
    throw new HomeworkError('Érvénytelen eredménykód (hiányzik a TPP-HW1: előtag).')
  }
  const encoded = code.slice(HOMEWORK_RECEIPT_PREFIX.length)
  let payload: unknown
  try {
    const bytes = fromBase64Url(encoded)
    payload = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new HomeworkError('Az eredménykód sérült vagy nem olvasható.')
  }
  const candidate = payload as Partial<HomeworkReceiptPayload>
  if (
    candidate.v !== 1 ||
    typeof candidate.c !== 'string' ||
    typeof candidate.n !== 'string' ||
    typeof candidate.t !== 'number' ||
    !Array.isArray(candidate.q) ||
    typeof candidate.o !== 'string' ||
    typeof candidate.s !== 'string' ||
    candidate.q.length !== candidate.o.length
  ) {
    throw new HomeworkError('Az eredménykód szerkezete hiányos.')
  }
  return candidate as HomeworkReceiptPayload
}

export function verifyHomeworkReceipt(
  receipt: HomeworkReceiptPayload,
  challenges: readonly HomeworkChallengeMeta[],
): HomeworkChallengeMeta {
  const challenge = challenges.find((item) => item.challengeId === receipt.c)
  if (!challenge) {
    throw new HomeworkError(`Ismeretlen házi feladat azonosító (${receipt.c}). Csak az ezen az eszközön kiadott házi feladat nyugtái olvashatók be.`)
  }
  const expected = signText(
    receiptSigningInput({
      v: receipt.v,
      c: receipt.c,
      n: receipt.n,
      t: receipt.t,
      q: receipt.q,
      o: receipt.o,
    }),
    challenge.checkSalt,
  )
  if (expected !== receipt.s) {
    throw new HomeworkError(`A nyugta ellenőrző kódja hibás (${receipt.n}).`)
  }
  return challenge
}

/**
 * Hitelesített diák-nyugták összefűzése egy közös `GameResult` mátrixba.
 * Visszaadja az egyesített `GameResult`-ot és az újonnan bekerült válaszokat
 * kérdésenként, hogy a `QuestionStats` duplázás nélkül frissülhessen.
 */
export function mergeHomeworkReceiptsIntoResult(
  existing: GameResult | undefined,
  challenge: HomeworkChallengeMeta,
  receipts: readonly HomeworkReceiptPayload[],
): {
  result: GameResult
  newPerQuestion: Map<string, { asked: number; right: number }>
} {
  const questionOrder = challenge.questions.length > 0
    ? challenge.questions
    : (receipts[0]?.q ?? []).map((id, index) => ({ id, prompt: `${index + 1}. kérdés` }))
  const byPlayerName = new Map<string, GamePlayerResult>()
  for (const player of existing?.players ?? []) {
    byPlayerName.set(player.nickname.toLowerCase(), player)
  }

  const newPerQuestion = new Map<string, { asked: number; right: number }>()
  let latestEndedAt = existing?.endedAt ?? challenge.createdAt

  for (const receipt of receipts) {
    const key = receipt.n.trim().toLowerCase()
    const outcomeByQuestion = new Map<string, ResultCell>()
    receipt.q.forEach((qid, index) => {
      const mark = receipt.o[index]
      outcomeByQuestion.set(qid, mark === 'R' ? 'right' : 'wrong')
    })
    const cells: ResultCell[] = questionOrder.map((q) => outcomeByQuestion.get(q.id) ?? 'skipped')
    const correct = cells.filter((cell) => cell === 'right').length
    const answered = cells.filter((cell) => cell !== 'skipped').length
    const previous = byPlayerName.get(key)
    if (!previous) {
      questionOrder.forEach((q, index) => {
        const cell = cells[index]
        if (cell === 'skipped') return
        const stat = newPerQuestion.get(q.id) ?? { asked: 0, right: 0 }
        stat.asked += 1
        if (cell === 'right') stat.right += 1
        newPerQuestion.set(q.id, stat)
      })
    }
    byPlayerName.set(key, {
      nickname: receipt.n,
      points: correct * 100,
      correct,
      answered,
      cells,
    })
    if (receipt.t > latestEndedAt) latestEndedAt = receipt.t
  }

  const players = [...byPlayerName.values()]
  const questions: GameQuestionResult[] = questionOrder.map((q, index) => {
    let correct = 0
    let answered = 0
    for (const player of players) {
      const cell = player.cells[index]
      if (cell === 'right') {
        correct += 1
        answered += 1
      } else if (cell === 'wrong') {
        answered += 1
      }
    }
    return { id: q.id, prompt: q.prompt, correct, answered }
  })

  return {
    result: {
      id: `homework-${challenge.challengeId}`,
      mode: 'homework',
      title: challenge.title,
      bankId: challenge.bankId,
      startedAt: challenge.createdAt,
      endedAt: latestEndedAt,
      players,
      questions,
    },
    newPerQuestion,
  }
}
