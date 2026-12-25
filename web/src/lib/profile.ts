// The user's resume and facts. They are in the user's folder or in this tab, never on our server.
// Reading and writing is done by extension/shared/, which the extension uses too.
import { changeFacts, classifyFacts, mergeFacts, parseFacts } from '@shared/facts.js'
import { disk, download, pack, profile, recall, remember, setUp, switchUser, toText } from '@shared/files.js'
import { loadFolder, parseResume, readAgain, readResumeFile, replaceResume, save } from '@shared/resume.js'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { askServer } from '@/lib/api'

export type Fact = {
  id: string
  topic: string
  value: string
  private?: boolean | null
  kind?: string | null
  maybe_private?: boolean | null
}
export type Entry = Record<string, string | string[] | null>
export type Resume = Record<string, unknown> & { contact: Entry }

type State = {
  /** loading, ready, or locked: Chrome wants a click before it opens the folder again. */
  phase: 'loading' | 'ready' | 'locked'
  folder: string | null
  resume: Resume | null
  file: string | null
  facts: Fact[]
  /** What to check after the resume was read. */
  notes: string[]
  /** What is being waited for, if anything. */
  busy: string | null
  /** Rises when the resume was changed by something else than the editor. */
  version: number
}

let state: State = { phase: 'loading', folder: null, resume: null, file: null, facts: [], notes: [], busy: null, version: 0 }
const listeners = new Set<() => void>()

// Tells the page what the shared code changed.
function show(change: Partial<State> = {}) {
  const version = toText(profile.resume) === toText(state.resume) ? state.version : state.version + 1
  state = { ...state, version, folder: disk.folder?.name ?? null, resume: profile.resume, file: profile.file?.name ?? null, facts: profile.facts, ...change }
  listeners.forEach((tell) => tell())
}

export const useProfile = () =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell)
      return () => void listeners.delete(tell)
    },
    () => state,
  )

// ---------- Without a folder: this tab keeps the profile until it is closed ----------

const KEPT = ['resume', 'file', 'facts'] as const
const keyOf = (name: string) => `applyporter-${name}`
const session = {
  get: async (names: string | string[]) =>
    Object.fromEntries([names].flat().flatMap((name) => {
      const text = sessionStorage.getItem(keyOf(name))
      return text === null ? [] : [[name, JSON.parse(text)]]
    })),
  set: async (values: Record<string, unknown>) => {
    try {
      for (const [name, value] of Object.entries(values)) sessionStorage.setItem(keyOf(name), JSON.stringify(value))
    } catch {
      throw new Error('This is too large to keep without a folder. Choose a folder first.')
    }
  },
  remove: async (names: string[]) => names.forEach((name) => sessionStorage.removeItem(keyOf(name))),
}

setUp({
  session,
  server: askServer,
  say: (text: string) => toast.error(text),
  notice: (text: string) => toast.warning(text, { duration: Infinity, closeButton: true }),
  accessLost: () => show({ phase: 'locked' }),
})
document.addEventListener('facts changed', () => show())

const exported = { resume: '', facts: '' } // the texts that were exported last

/** Whether something would be lost if this tab were closed now. */
export const unsaved = () =>
  !disk.folder &&
  ((!!profile.resume && toText(profile.resume) !== exported.resume) || (!!profile.facts.length && toText(profile.facts) !== exported.facts))

window.addEventListener('beforeunload', (event) => {
  if (unsaved()) event.preventDefault() // the browser asks whether to leave
})

/** Saves resume.json or facts.json among the downloads. */
export function exportPart(part: 'resume' | 'facts') {
  download(`${part}.json`, profile[part])
  exported[part] = toText(profile[part])
  show()
}

/** Exports what would be lost. */
export function exportUnsaved() {
  if (profile.resume) exportPart('resume')
  if (profile.facts.length) exportPart('facts')
}

// ---------- Starting and stopping ----------

let started: { user: string; done: Promise<void> } | null = null

/** Loads the profile of this user, once. */
export function start(user: string) {
  if (started?.user !== user) started = { user, done: load(user) }
  return started.done
}

async function load(user: string) {
  show({ phase: 'loading', notes: [] })
  // Someone else may have used this browser before, without logging out.
  if (sessionStorage.getItem(keyOf('user')) !== user) empty()
  await switchUser(user).catch(() => {}) // takes out the folder that this user had before
  disk.folder = null
  Object.assign(profile, { resume: null, file: null, facts: [] }, await session.get(['resume', 'file']))
  sessionStorage.setItem(keyOf('user'), user)
  let phase: State['phase'] = 'ready'
  try {
    const known = await recall('folder').catch(() => null)
    if (known && (await known.queryPermission({ mode: 'readwrite' })) === 'granted') return await openFolder(known)
    if (known) phase = 'locked'
    await changeFacts((facts: Fact[]) => facts)
  } catch (error) {
    if (state.phase === 'locked') phase = 'locked'
    toast.error((error as Error).message)
  } finally {
    show({ phase })
  }
}

function empty() {
  for (const name of [...KEPT, 'user']) sessionStorage.removeItem(keyOf(name))
  Object.assign(profile, { resume: null, file: null, facts: [] })
  Object.assign(exported, { resume: '', facts: '' })
}

/** Removes the profile from this browser before a logout. Files in the folder stay, and a link to the
 * folder is kept for the next login. With `folderToo`, that is forgotten as well. */
export async function forget(folderToo = false) {
  empty()
  disk.folder = null
  started = null
  if (folderToo) await remember('folder', null).catch(() => {})
  await switchUser(null).catch(() => {})
  show({ phase: 'loading', notes: [] })
}

/** Reads the folder again, as the extension may have changed it. With keepResume, only the facts. */
export async function refresh(keepResume: boolean) {
  if (!disk.folder || state.phase !== 'ready' || state.busy) return
  await (keepResume ? changeFacts((facts: Fact[]) => facts) : readAgain())
  show()
}

// ---------- The folder ----------

type Folder = FileSystemDirectoryHandle & {
  requestPermission(options: { mode: string }): Promise<string>
}
export const canUseFolder = 'showDirectoryPicker' in window

async function openFolder(folder: Folder) {
  disk.folder = folder
  try {
    await loadFolder()
  } catch (error) {
    disk.folder = null
    throw error
  }
  classifyFacts().catch(() => {}) // tried again by the extension before filling
  show({ phase: 'ready' })
}

/** Starts using a folder that the user chose, and remembers it. */
export async function startFolder(folder: Folder) {
  if ((await folder.requestPermission({ mode: 'readwrite' })) !== 'granted') {
    throw new Error('Chrome was not allowed to use the folder.')
  }
  await openFolder(folder)
  await remember('folder', folder)
}

export async function pickFolder() {
  const picker = window as unknown as { showDirectoryPicker(options: object): Promise<Folder> }
  await startFolder(await picker.showDirectoryPicker({ id: 'applyporter', mode: 'readwrite' }))
}

export const reconnect = async () => startFolder(await recall('folder'))

// ---------- The resume and the facts ----------

/** Reads the resume file with AI, and notes what the user should check. */
async function readResume() {
  show({ busy: 'Reading your resume. This can take a minute.', notes: [] })
  try {
    const notes: string[] = await readResumeFile()
    show({ notes })
  } finally {
    show({ busy: null })
  }
}

/** Takes a resume file and has it read, also if it is the same one again. An imported resume.json without its file only needs the file. */
export async function chooseResume(file: File) {
  const known = profile.resume && !profile.file
  const before = profile.file
  profile.file = await pack(file)
  try {
    await save('file')
  } catch (error) {
    profile.file = before
    throw error
  }
  show()
  if (!known) await readResume()
}

/** Saves the corrected resume. Returns false if the user stopped it. */
export async function saveResume(next: Resume): Promise<boolean> {
  const saved = await replaceResume(next)
  if (saved) state = { ...state, resume: next } // so that the editor stays as it is
  show()
  return saved
}

/** Adds what is in an exported resume.json (an object) or facts.json (a list). */
export async function importFile(file: File) {
  const text = await file.text()
  let content: unknown
  try {
    content = JSON.parse(text)
  } catch {
    throw new Error(`${file.name} cannot be read. Choose a resume.json or facts.json.`)
  }
  if (Array.isArray(content)) {
    await mergeFacts(parseFacts(text))
    classifyFacts().catch(() => {})
    return
  }
  const resume = parseResume(text)
  if (profile.resume && toText(resume) !== toText(profile.resume) && !confirm('Replace the resume you see here with this file?')) return
  profile.resume = resume
  await save('resume')
  show()
}
