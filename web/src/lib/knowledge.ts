// The knowledge base: what the user's other files say about them, for tailored resumes. The files are in
// the folder "reference" of the user's folder, and what was read from them is in knowledge.json next to
// resume.json. Files are read only when the user clicks "Update knowledge base".
import { disk, pack, profile, toText } from '@shared/files.js'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { askServer } from '@/lib/api'
import { downloadBlob } from '@/lib/download'
import { session } from '@/lib/session'

export type Statement = { text: string; source: string }
export type Entry = {
  kind: string; name: string; also: string[]; role: string; where: string; start_date: string; end_date: string; link: string
  skills: string[]; facts: Statement[]; files: string[]
}
export type Joined = Entry & { id: string; hidden: boolean }
export type Correction = { id: string; hidden: boolean; values: Record<string, string>; facts: Record<string, string> }
type Read = { entries: Entry[]; other: Statement[]; private: number; unread: boolean }
type Known = Read & { fingerprint: string; changed: number; size: number; problem?: string; loose?: boolean } // loose: read without a folder, which keeps no files
type Saved = { files: Record<string, Known>; corrections: Correction[]; entries: Joined[]; other: Statement[] }
/** new and changed files are read at the next update, gone ones are taken out. */
export type FileState = { name: string; state: 'new' | 'changed' | 'read' | 'failed' | 'gone'; note: string }

type State = { files: FileState[]; entries: Joined[]; other: Statement[]; notes: string; busy: string | null }

const FILE = 'knowledge.json'
const FOLDER = 'reference'
const NOTES = 'notes.txt'
const OLD_NOTES = 'reference.txt' // where the notes were before there was a folder for files
const AT_ONCE = 3 // files that are read at the same time

const nothing = (): Saved => ({ files: {}, corrections: [], entries: [], other: [] })
let saved = nothing()
let notes = ''
let loose = new Map<string, File>() // files that were added without a folder, until this tab is closed
let inFolder = false // whether what is here came from a folder
let state: State = { files: [], entries: [], other: [], notes: '', busy: null }
const exported = { knowledge: '', notes: '' } // what was exported last
const listeners = new Set<() => void>()

export const useKnowledge = () =>
  useSyncExternalStore((tell) => { listeners.add(tell); return () => void listeners.delete(tell) }, () => state)

function show(change: Partial<State> = {}) {
  state = { ...state, entries: saved.entries, other: saved.other, notes, ...change }
  listeners.forEach((tell) => tell())
}

// ---------- Files ----------

const place = (): Promise<FileSystemDirectoryHandle> => disk.folder.getDirectoryHandle(FOLDER, { create: true })

async function write(name: string, content: Blob | string) {
  const writer = await (await (await place()).getFileHandle(name, { create: true })).createWritable()
  await writer.write(content)
  await writer.close()
}

/** The files that are there now, without hidden ones and those that Word keeps while a file is open. */
async function present(): Promise<Map<string, File>> {
  if (!disk.folder) return new Map([...loose, ...(notes.trim() ? [[NOTES, new File([notes], NOTES)] as const] : [])])
  const found = new Map<string, File>()
  for await (const [name, handle] of (await place()) as unknown as AsyncIterable<[string, FileSystemFileHandle]>) {
    if (handle.kind !== 'file' || /^[.~]/.test(name)) continue
    const file = await handle.getFile()
    if (file.size) found.set(name, file)
  }
  return found
}

async function fingerprint(file: File) {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Whether a file is the same as when it was read. Its content is only looked at if its date or size changed. */
async function same(file: File, known: Known) {
  if (file.size === known.size && file.lastModified === known.changed) return true
  return file.size === known.size && (await fingerprint(file)) === known.fingerprint
}

const noteOf = ({ entries, other, private: left, unread }: Known) =>
  [`${entries.length === 1 ? '1 entry' : `${entries.length} entries`}${other.length ? `, ${other.length} more ${other.length === 1 ? 'fact' : 'facts'}` : ''}`,
    left && `${left === 1 ? '1 private line was' : `${left} private lines were`} not sent`, unread && 'the end was not read, as the file is very long'].filter(Boolean).join('; ')

/** Compares the files with what was read from them. */
export async function look() {
  const there = await present()
  const files: FileState[] = []
  for (const [name, file] of there) {
    const known = saved.files[name]
    if (!known) files.push({ name, state: 'new', note: '' })
    else if (!(await same(file, known))) files.push({ name, state: 'changed', note: '' })
    else files.push({ name, state: known.problem ? 'failed' : 'read', note: known.problem ?? noteOf(known) })
  }
  for (const [name, known] of Object.entries(saved.files)) {
    if (there.has(name)) continue
    files.push(known.loose && name !== NOTES ? { name, state: 'read', note: noteOf(known) } : { name, state: 'gone', note: '' })
  }
  show({ files: files.sort((a, b) => a.name.localeCompare(b.name)) })
}

/** Whether an update would change something. */
export const outdated = (files: FileState[]) => files.some((f) => ['new', 'changed', 'gone'].includes(f.state))

export async function addFiles(files: File[]) {
  const there = await present()
  for (const file of files) {
    const old = there.get(file.name) ?? (saved.files[file.name] && null)
    if (old !== undefined && !confirm(`Replace the ${file.name} that is already in your reference files?`)) continue
    if (disk.folder) await write(file.name, file)
    else loose.set(file.name, file)
  }
  await look()
}

/** Deletes a reference file. What was read from it goes at the next update. */
export async function removeFile(name: string) {
  if (name === NOTES) return saveNotes('')
  loose.delete(name)
  if (disk.folder) await (await place()).removeEntry(name).catch((error: Error) => { if (error.name !== 'NotFoundError') throw error })
  if (saved.files[name]?.loose) {
    delete saved.files[name]
    await rejoin()
  }
  await look()
}

export async function saveNotes(text: string) {
  if (disk.folder) await write(NOTES, text)
  else await session.set({ notes: text })
  notes = text
  await look()
}

/** Adds something that the user has done to their notes. */
export const addNote = (text: string) => saveNotes([notes.trimEnd(), text.trim()].filter(Boolean).join('\n'))

// ---------- Reading and joining ----------

async function read(name: string, file: File): Promise<Known> {
  const about = { fingerprint: await fingerprint(file), changed: file.lastModified, size: file.size, ...(!disk.folder && { loose: true }) }
  try {
    const { data } = await pack(file)
    const found = (await askServer('/knowledge/read', { name, data, person: String(profile.resume?.contact?.name ?? '') })) as unknown as Read
    const { entries, other, private: left, unread } = found
    return { ...about, entries, other, private: left, unread }
  } catch (error) {
    return { ...about, entries: [], other: [], private: 0, unread: false, problem: (error as Error).message }
  }
}

/** Reads new and changed files with AI, takes out what is gone, and joins everything. */
export async function update() {
  if (state.busy) return
  show({ busy: 'Looking at your files…' })
  try {
    await look()
    const there = await present()
    const todo = state.files.filter((f) => ['new', 'changed', 'failed'].includes(f.state)).map((f) => f.name)
    for (const { name } of state.files.filter((f) => f.state === 'gone')) delete saved.files[name]
    const work = async () => {
      for (let name = todo.shift(); name; name = todo.shift()) {
        saved.files[name] = await read(name, there.get(name)!)
      }
    }
    show({ busy: todo.length === 1 ? `Reading ${todo[0]}…` : todo.length ? `Reading ${todo.length} files…` : 'Joining what is known…' })
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    await rejoin()
  } finally {
    show({ busy: null })
    await look()
  }
}

async function rejoin() {
  const files = Object.entries(saved.files).map(([name, { changed, entries, other }]) => ({ name, changed, entries, other }))
  const { entries, other } = (await askServer('/knowledge/join', { files, corrections: saved.corrections })) as unknown as Pick<Saved, 'entries' | 'other'>
  saved = { ...saved, entries, other }
  await save()
  show()
}

async function save() {
  if (disk.folder) await disk.write(FILE, toText(saved))
  else await session.set({ knowledge: saved })
}

/** Changes an entry. The correction is kept apart, so that reading the files again does not undo it. */
export async function correct(id: string, change: Partial<Omit<Correction, 'id'>>) {
  const old = saved.corrections.find((c) => c.id === id) ?? { id, hidden: false, values: {}, facts: {} }
  const next = { ...old, ...change, values: { ...old.values, ...change.values }, facts: { ...old.facts, ...change.facts } }
  saved = { ...saved, corrections: [...saved.corrections.filter((c) => c.id !== id), next] }
  await rejoin()
}

/** A statement can be corrected more than once, but a correction names it as it was read. */
export function correctFact(id: string, now: string, text: string) {
  const facts = saved.corrections.find((c) => c.id === id)?.facts ?? {}
  const read = Object.keys(facts).find((key) => facts[key] === now) ?? now
  return correct(id, { facts: { [read]: text } })
}

/** What a tailored resume may use. */
export const usable = () => ({ entries: saved.entries.filter((e) => !e.hidden), other: saved.other })

// ---------- Opening, exporting and forgetting ----------

const fits = (value: Partial<Saved> | null): value is Saved => !!value && !!value.files && Array.isArray(value.entries) && Array.isArray(value.corrections)

/** Loads the knowledge base of the folder, and adds what was there before the folder was opened. */
export async function open() {
  const mine = inFolder ? { saved: nothing(), notes: '', loose: new Map<string, File>() } : { saved, notes, loose }
  inFolder = true
  const text: string | undefined = await (await disk.read(FILE))?.text()
  saved = nothing()
  if (text) {
    try {
      const found = JSON.parse(text)
      if (!fits(found)) throw new Error('not a knowledge base')
      saved = found
    } catch {
      const name = `knowledge.damaged-${Date.now()}.json`
      await disk.write(name, text)
      toast.warning(`${FILE} is damaged. It was kept as ${name}. Click “Update knowledge base” to make it again.`, { duration: Infinity, closeButton: true })
    }
  }
  const read = async (from: FileSystemDirectoryHandle, name: string) => (await (await from.getFileHandle(name).catch(() => null))?.getFile())?.text()
  notes = (await read(await place(), NOTES)) ?? ''
  const before = [await read(disk.folder, OLD_NOTES), mine.notes].filter((t): t is string => !!t?.trim() && !notes.includes(t.trim()))
  if (before.length) {
    notes = [notes.trim(), ...before.map((t) => t.trim())].filter(Boolean).join('\n\n')
    await write(NOTES, notes)
  }
  await disk.folder.removeEntry(OLD_NOTES).catch(() => {}) // its text is in the notes now
  for (const [name, file] of mine.loose) await write(name, file)
  loose = new Map()
  if (!Object.keys(saved.files).length && mine.saved.entries.length) {
    saved = mine.saved
    await save()
  }
  await session.remove(['notes', 'knowledge'])
  await look()
}

/** What this tab kept without a folder. */
export async function recallTab() {
  const kept = await session.get(['notes', 'knowledge'])
  notes = kept.notes ?? ''
  saved = fits(kept.knowledge) ? kept.knowledge : nothing()
  await look()
}

export function forgetAll() {
  saved = nothing()
  notes = ''
  loose = new Map()
  inFolder = false
  Object.assign(exported, { knowledge: '', notes: '' })
  show({ files: [], busy: null })
}

/** Whether something would be lost if this tab were closed now. */
export const unsavedKnowledge = () => [...loose.keys()].some((name) => !saved.files[name]) || notes !== exported.notes || (!!Object.keys(saved.files).length && toText(saved) !== exported.knowledge)
export const hasKnowledge = () => !!loose.size || !!notes || !!Object.keys(saved.files).length

export function exportKnowledge() {
  if (notes) downloadBlob(NOTES, new Blob([notes], { type: 'text/plain' }))
  if (Object.keys(saved.files).length) downloadBlob(FILE, new Blob([toText(saved)], { type: 'application/json' }))
  Object.assign(exported, { knowledge: toText(saved), notes })
  show()
}

/** Takes an exported knowledge.json. Returns false if the content is something else. */
export async function importKnowledge(content: Partial<Saved>) {
  if (!fits(content)) return false
  if (Object.keys(saved.files).length && !confirm('Replace the knowledge base you see here with this file?')) return true
  saved = content
  await save()
  await look()
  return true
}
