/**
 * Mappák a kérdésbankokhoz és a dolgozatokhoz.
 *
 * A mappa **nézet-rendezés**, nem a bank tartozéka: a böngésző tárolójában él
 * (`tesztpapagaj:folders`), akárcsak a bank olvasási állapota (kereső, szűrők).
 * Így nincs szükség adatbázis-migrációra, és ugyanaz a mechanizmus rendezi a
 * dolgozatokat is. A törölt mappa tartalma nem vész el: „mappa nélkül” marad.
 */

import { useSyncExternalStore } from 'react'

export type FolderKind = 'exams' | 'question-banks'

export type Folder = {
  id: string
  kind: FolderKind
  name: string
  createdAt: number
}

export type FolderState = {
  folders: Folder[]
  /** `${kind}:${id}` → mappa-azonosító. */
  places: Record<string, string>
  /** `${kind}:${id}` → `true`, ha csillagozott. */
  starred: Record<string, true>
  /** `${kind}:${id}` → mikor került a Lomtárba (ms). */
  trashed: Record<string, number>
}

export const FOLDERS_KEY = 'tesztpapagaj:folders'
/** Ennyi idő után törlődnek végleg a Lomtárban lévő elemek. */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
/** Egy gyűjteményben ennyi mappa fér el. */
export const MAX_FOLDERS = 24
/** A mappanév hossza: a kártyán és a jelvényen is elférjen. */
export const MAX_FOLDER_NAME = 40

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

const placeKey = (kind: FolderKind, id: string) => `${kind}:${id}`

const empty = (): FolderState => ({ folders: [], places: {}, starred: {}, trashed: {} })

function parse(raw: string | null): FolderState {
  if (!raw) return empty()
  try {
    const parsed = JSON.parse(raw) as Partial<FolderState>
    const folders = Array.isArray(parsed.folders)
      ? parsed.folders.filter(
          (folder): folder is Folder =>
            !!folder &&
            typeof folder.id === 'string' &&
            typeof folder.name === 'string' &&
            (folder.kind === 'exams' || folder.kind === 'question-banks'),
        )
      : []
    const places =
      parsed.places && typeof parsed.places === 'object' && !Array.isArray(parsed.places)
        ? Object.fromEntries(
            Object.entries(parsed.places).filter(
              ([, value]) => typeof value === 'string',
            ) as [string, string][],
          )
        : {}
    const starred =
      parsed.starred && typeof parsed.starred === 'object' && !Array.isArray(parsed.starred)
        ? Object.fromEntries(
            Object.entries(parsed.starred).filter(
              ([, value]) => value === true,
            ) as [string, true][],
          )
        : {}
    const trashed =
      parsed.trashed && typeof parsed.trashed === 'object' && !Array.isArray(parsed.trashed)
        ? Object.fromEntries(
            Object.entries(parsed.trashed).filter(
              ([, value]) => typeof value === 'number' && Number.isFinite(value),
            ) as [string, number][],
          )
        : {}
    return { folders, places, starred, trashed }
  } catch {
    return empty()
  }
}

/**
 * A legutóbb kiolvasott állapot. A felület ezt a **referenciát** figyeli
 * (`useSyncExternalStore`), ezért minden írás új objektumot ad — így a mappa
 * áthelyezése, átnevezése és törlése magától újrarajzol, `setStamp` nélkül.
 */
let cached: FolderState | null = null
/** A gyorsítótár alapja: ugyanarra a tárolt szövegre ugyanaz az objektum. */
let cachedRaw: string | null = null
const listeners = new Set<() => void>()

function write(state: FolderState): void {
  const serialized = JSON.stringify(state)
  cached = state
  const store = storage()
  if (store) {
    try {
      store.setItem(FOLDERS_KEY, serialized)
      cachedRaw = serialized
    } catch {
      // Betelt tároló: a rendezés elmarad, a bankok érintetlenek.
    }
  }
  for (const listener of listeners) listener()
}

/**
 * Az éppen érvényes állapot. A tárolt szöveget minden kéréskor összevetjük: ha
 * nem változott, ugyanazt az objektumot adjuk vissza (ezt várja a
 * `useSyncExternalStore`), ha viszont más fül vagy más kód írta át, újraolvassuk.
 */
export function folderState(): FolderState {
  let raw: string | null = null
  try {
    raw = storage()?.getItem(FOLDERS_KEY) ?? null
  } catch {
    raw = null
  }
  if (cached && cachedRaw === raw) return cached
  cachedRaw = raw
  cached = parse(raw)
  return cached
}

/** A tároló más fülben változott: a gyorsítótár elavult, újraolvassuk. */
export function refreshFolderState(): void {
  cached = null
  folderState()
  for (const listener of listeners) listener()
}

export function subscribeFolders(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Másik fül mappaváltása: a gyorsítótár nem érvényes többé.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === FOLDERS_KEY || event.key === null) refreshFolderState()
  })
}

/** A mappák állapota a komponensekben: írás után magától újrarajzol. */
export function useFolderState(): FolderState {
  return useSyncExternalStore(subscribeFolders, folderState)
}

/** Egy gyűjtemény mappái egy adott állapotból (létrehozás szerint). */
export function foldersIn(state: FolderState, kind: FolderKind): Folder[] {
  return state.folders
    .filter((folder) => folder.kind === kind)
    .sort((left, right) => left.createdAt - right.createdAt)
}

/** Melyik mappában van az elem egy adott állapotban; `null`, ha sehol. */
export function folderIn(state: FolderState, kind: FolderKind, resourceId: string): string | null {
  return state.places[placeKey(kind, resourceId)] ?? null
}

/** Hány aktív elem van a mappában egy adott állapotban. */
export function countIn(state: FolderState, kind: FolderKind, folderId: string): number {
  const prefix = `${kind}:`
  return Object.entries(state.places).filter(
    ([key, value]) => key.startsWith(prefix) && value === folderId && state.trashed[key] === undefined,
  ).length
}

export function isStarredIn(state: FolderState, kind: FolderKind, resourceId: string): boolean {
  return state.starred[placeKey(kind, resourceId)] === true
}

export function trashedAtIn(state: FolderState, kind: FolderKind, resourceId: string): number | null {
  return state.trashed[placeKey(kind, resourceId)] ?? null
}

export function isTrashedIn(state: FolderState, kind: FolderKind, resourceId: string): boolean {
  return trashedAtIn(state, kind, resourceId) !== null
}

export function daysRemainingInTrash(trashedAt: number, now: number = Date.now()): number {
  const remaining = trashedAt + TRASH_RETENTION_MS - now
  return Math.max(1, Math.ceil(remaining / (24 * 60 * 60 * 1000)))
}

export function expiredTrashEntries(
  state: FolderState,
  now: number = Date.now(),
): { kind: FolderKind; id: string }[] {
  const result: { kind: FolderKind; id: string }[] = []
  for (const [key, trashedAt] of Object.entries(state.trashed)) {
    if (now - trashedAt < TRASH_RETENTION_MS) continue
    if (key.startsWith('exams:')) result.push({ kind: 'exams', id: key.slice('exams:'.length) })
    else if (key.startsWith('question-banks:')) {
      result.push({ kind: 'question-banks', id: key.slice('question-banks:'.length) })
    }
  }
  return result
}

/** Egy gyűjtemény mappái, létrehozás szerint. */
export function foldersOf(kind: FolderKind): Folder[] {
  return foldersIn(folderState(), kind)
}

/** Melyik mappában van az elem; `null`, ha sehol. */
export function folderOf(kind: FolderKind, resourceId: string): string | null {
  return folderIn(folderState(), kind, resourceId)
}

/** Az adott mappában lévő elemek azonosítói. */
export function itemsIn(kind: FolderKind, folderId: string): string[] {
  const { places } = folderState()
  return Object.entries(places)
    .filter(([key, value]) => key.startsWith(`${kind}:`) && value === folderId)
    .map(([key]) => key.slice(kind.length + 1))
}

/**
 * Új mappa. Üres vagy csak szóközökből álló névből nem lesz mappa, és ugyanazzal
 * a névvel (kis-nagybetűtől függetlenül) nem jön létre második.
 */
export function createFolder(
  kind: FolderKind,
  name: string,
  now: number = Date.now(),
  createId: () => string = () => crypto.randomUUID(),
): Folder | null {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, MAX_FOLDER_NAME)
  if (clean.length === 0) return null
  const state = folderState()
  const same = state.folders.filter((folder) => folder.kind === kind)
  if (same.length >= MAX_FOLDERS) return null
  if (same.some((folder) => folder.name.toLowerCase() === clean.toLowerCase())) return null
  const folder: Folder = { id: createId(), kind, name: clean, createdAt: now }
  write({ ...state, folders: [...state.folders, folder] })
  return folder
}

/** Átnevezés; üres név nem írja felül a régit. */
export function renameFolder(id: string, name: string): Folder | null {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, MAX_FOLDER_NAME)
  const state = folderState()
  const folder = state.folders.find((entry) => entry.id === id)
  if (!folder || clean.length === 0) return null
  const renamed = { ...folder, name: clean }
  write({ ...state, folders: state.folders.map((entry) => (entry.id === id ? renamed : entry)) })
  return renamed
}

/** Mappa törlése: a benne lévő elemek „mappa nélkül” maradnak, nem tűnnek el. */
export function removeFolder(id: string): void {
  const state = folderState()
  write({
    ...state,
    folders: state.folders.filter((folder) => folder.id !== id),
    places: Object.fromEntries(Object.entries(state.places).filter(([, folderId]) => folderId !== id)),
  })
}

export function toggleStar(kind: FolderKind, resourceId: string): boolean {
  const state = folderState()
  const key = placeKey(kind, resourceId)
  const starred = { ...state.starred }
  const next = !starred[key]
  if (next) starred[key] = true
  else delete starred[key]
  write({ ...state, starred })
  return next
}

export function moveToTrash(kind: FolderKind, resourceId: string, now: number = Date.now()): void {
  const state = folderState()
  const key = placeKey(kind, resourceId)
  write({
    ...state,
    trashed: { ...state.trashed, [key]: now },
  })
}

export function restoreFromTrash(kind: FolderKind, resourceId: string): void {
  const state = folderState()
  const key = placeKey(kind, resourceId)
  if (state.trashed[key] === undefined) return
  const trashed = { ...state.trashed }
  delete trashed[key]
  write({ ...state, trashed })
}

export function clearResourceMetadata(kind: FolderKind, resourceId: string): void {
  const state = folderState()
  const key = placeKey(kind, resourceId)
  const places = { ...state.places }
  const starred = { ...state.starred }
  const trashed = { ...state.trashed }
  delete places[key]
  delete starred[key]
  delete trashed[key]
  write({ ...state, places, starred, trashed })
}

/** Elem áthelyezése; `null` = mappa nélkül. */
export function placeInFolder(kind: FolderKind, resourceId: string, folderId: string | null): void {
  const state = folderState()
  const places = { ...state.places }
  if (folderId === null || !state.folders.some((folder) => folder.id === folderId && folder.kind === kind)) {
    delete places[placeKey(kind, resourceId)]
  } else {
    places[placeKey(kind, resourceId)] = folderId
  }
  write({ ...state, places })
}
