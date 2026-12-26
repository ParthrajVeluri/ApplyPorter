// Tailored resumes and cover letters: where they come from, and where they are kept. They are in the
// folder "documents" of the user's folder, or in this tab. Never on our server.
import { disk, pack, toText } from '@shared/files.js'
import filenamify from 'filenamify'
import { askServer } from '@/lib/api'
import { downloadBlob } from '@/lib/download'
import type { Entry, Fact, Resume } from '@/lib/profile'
import { session } from '@/lib/session'

/** A statement on the page, or one that could be. `rank`: 0 is the most useful for this job. `unsure`: no file
 * says that it belongs to this entry, so only the user can put it on the page. */
export type Point = { text: string; sources: string[]; note: string; follows: string[]; on: boolean; rank: number; own: boolean; unsure: boolean
  /** What came of the work: result, purpose, scale or none. */
  impact?: string
}
export type ResumeEntry = {
  id: string; kind: string; section: string; title: string; organization: string; location: string; start_date: string; end_date: string
  link: string; detail: string; courses: string[]; in_resume: boolean; on: boolean; points: Point[]
}
export type SkillGroup = { name: string; skills: { text: string; follows: boolean }[] }
/** Something the job asks for. shown: the profile names it. follows: it is certain from what the profile says. */
export type Term = { text: string; must: boolean; skill: boolean; state: 'shown' | 'follows' | 'missing'; lines: string[]; sources: string[]; before: boolean }
export type Condition = { text: string; state: 'met' | 'unmet' | 'unclear' }
export type Sentence = { text: string; sources: string[]; warning: string }
/** What the extension read on the job page. */
export type Job = { company: string; title: string; link: string; posting: string; letter: boolean; from: string; id: string }
export type Paper = 'A4' | 'LETTER'

export type Tailored = {
  version: number
  name: string
  created: string
  job: Job
  /** Name and contact details, as the resume had them then. */
  contact: Entry
  /** The job's title, without codes and places. */
  title: string
  sections: string[]
  entries: ResumeEntry[]
  skills: SkillGroup[]
  terms: Term[]
  conditions: Condition[]
  letter: string
  /** The letter as it was written, with what may be made up. */
  sentences: Sentence[]
  /** The user's own reason for this job, which the letter uses. */
  why?: string
  paper: Paper
  /** Only in dev mode. */
  cents?: number
}
const VERSION = 2 // of what is saved; older ones cannot be shown any more

// ---------- The job, from the extension ----------

type Chrome = { runtime?: { sendMessage(to: string, message: object, reply: (answer: unknown) => void): void; lastError?: unknown } }
const chrome = (globalThis as { chrome?: Chrome }).chrome

const ask = <Reply>(extension: string, message: object) =>
  new Promise<Reply | null>((done) => {
    if (!chrome?.runtime) return done(null)
    chrome.runtime.sendMessage(extension, message, (answer) => done(chrome.runtime?.lastError ? null : (answer as Reply)))
  })

/** The job that the address of the page names: #<extension>/<id>. It is kept, so that a reload does not lose it. */
export async function jobFromExtension(hash: string): Promise<Job | null> {
  const [, from, id] = /^#([a-p]{32})\/([\w-]{36})$/.exec(hash) ?? []
  if (!from) return (await session.get('job')).job ?? null
  const found = await ask<Omit<Job, 'from' | 'id'>>(from, { id })
  if (!found) throw new Error('The extension no longer has this job. Click “Tailor resume” there again.')
  const job = { ...found, from, id }
  await session.set({ job })
  return job
}

export const forgetJob = () => session.remove(['job'])

/** Gives the finished files to the extension, for the tab of the job. */
export const sendToForm = async ({ job }: Tailored, documents: object) =>
  !!(await ask(job.from, { id: job.id, documents }))

// ---------- Making one ----------

const usesLetterPaper = () => ['US', 'CA', 'MX', 'PH'].includes(new Intl.Locale(navigator.language).maximize().region ?? '')

type Reply = Pick<Tailored, 'title' | 'sections' | 'entries' | 'skills' | 'terms' | 'conditions'> & { letter: Sentence[]; spent?: { dollars: number } }

/** What the server needs to write for a job. Private facts stay here; Python and the AI get only the others. */
const request = ({ company, title, posting, letter }: Job, resume: Resume, facts: Fact[], knowledge: object) => ({
  profile: { resume, facts: facts.filter((f) => f.private === false) }, job: { company, title }, posting, letter, ...knowledge,
})

/** What was found on the job page, so that it need not be read for that again. */
const found = ({ title, terms, conditions }: Tailored) => ({ title, terms, conditions })

/** Has a resume built for a job, and fills one page with it. With an earlier one for the same job, the job page is not analyzed again. */
export async function tailor(job: Job, resume: Resume, facts: Fact[], knowledge: object, earlier?: Tailored): Promise<Tailored> {
  const reply = (await askServer('/tailor', { ...request(job, resume, facts, knowledge), ...(earlier && { before: found(earlier) }) })) as unknown as Reply
  const { fill } = await import('./pdf') // large, and only needed now
  const made = await fill({
    version: VERSION,
    name: await freeName([job.title, job.company].filter(Boolean).join(' - ') || 'Resume'),
    created: new Date().toISOString(),
    job,
    contact: resume.contact,
    title: reply.title,
    sections: reply.sections,
    entries: reply.entries,
    skills: reply.skills,
    terms: reply.terms,
    conditions: reply.conditions,
    letter: reply.letter.map((s) => s.text).join(''),
    sentences: reply.letter,
    paper: usesLetterPaper() ? 'LETTER' : 'A4',
    ...(reply.spent && { cents: reply.spent.dollars * 100 }),
  })
  await save(made)
  return made
}

/** Has only the letter written again, with the user's own reason for this job. */
export async function rewriteLetter(doc: Tailored, why: string, resume: Resume, facts: Fact[], knowledge: object): Promise<Partial<Tailored>> {
  const { letter, spent } = (await askServer('/letter', { ...request(doc.job, resume, facts, knowledge), before: found(doc), why })) as unknown as Pick<Reply, 'letter' | 'spent'>
  return { why, letter: letter.map((s) => s.text).join(''), sentences: letter, ...(spent && { cents: (doc.cents ?? 0) + spent.dollars * 100 }) }
}

export type Match = { score: number; found: ('proven' | 'listed' | '')[] }

/** Where each term of the job stands in the resume as it is now. Our server compares the words, without AI. */
export async function match(doc: Tailored): Promise<Match> {
  const on = doc.entries.filter((e) => e.on)
  const points = on.flatMap((e) => [[e.title, e.organization, e.detail].filter(Boolean).join(', '), ...e.points.filter((p) => p.on).map((p) => p.text)])
  const rest = [...doc.skills.flatMap((g) => g.skills.map((s) => s.text))]
  return (await askServer('/score', { terms: doc.terms, points, rest })) as unknown as Match
}

/** Reads a finished file back, as an employer's system does. Returns what it does not find. */
export async function lost(name: string, blob: Blob, values: string[]): Promise<string[]> {
  const { data } = await pack(new File([blob], name))
  return ((await askServer('/check-file', { name, data, values })) as unknown as { lost: string[] }).lost
}

// ---------- Keeping them ----------

const place = (): Promise<FileSystemDirectoryHandle> => disk.folder.getDirectoryHandle('documents', { create: true })

const kept = async (): Promise<Record<string, Tailored>> => (await session.get('documents')).documents ?? {}

async function write(name: string, content: Blob | string) {
  const writer = await (await (await place()).getFileHandle(name, { create: true })).createWritable()
  await writer.write(content)
  await writer.close()
}

/** The names of all tailored resumes, the latest first. */
export async function list(): Promise<{ name: string; changed: number }[]> {
  if (!disk.folder) return Object.values(await kept()).map((d) => ({ name: d.name, changed: Date.parse(d.created) }))
  const found = []
  for await (const [file, handle] of (await place()) as unknown as AsyncIterable<[string, FileSystemFileHandle]>) {
    if (file.endsWith('.json') && handle.kind === 'file') found.push({ name: file.slice(0, -5), changed: (await handle.getFile()).lastModified })
  }
  return found.sort((a, b) => b.changed - a.changed)
}

async function freeName(wanted: string) {
  const base = filenamify(wanted, { replacement: ' ', maxLength: 90 }).trim()
  const taken = new Set((await list()).map((d) => d.name))
  let name = base
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
  return name
}

export async function open(name: string): Promise<Tailored> {
  const found = disk.folder
    ? JSON.parse(await (await (await (await place()).getFileHandle(`${name}.json`)).getFile()).text())
    : (await kept())[name]
  if (found?.resume && Array.isArray(found.lines)) throw new Error('This resume was made with an earlier version of ApplyPorter, which worked differently. Its file is untouched. Open the job again and click “Tailor resume” for a new one.')
  if (found?.version !== VERSION || !Array.isArray(found.entries)) throw new Error('This tailored resume cannot be read.')
  return found
}

export async function save(doc: Tailored) {
  if (disk.folder) await write(`${doc.name}.json`, toText(doc))
  else await session.set({ documents: { ...(await kept()), [doc.name]: doc } })
}

/** The name of a finished file, as the company sees it. */
export const fileName = (doc: Tailored, what: string, ending: string) =>
  `${filenamify([doc.contact.name, what, doc.job.company].filter(Boolean).join(' - '), { replacement: ' ', maxLength: 100 })}.${ending}`

/** Saves a finished file in the folder, or among the downloads. Returns where it is. */
export async function saveFile(name: string, blob: Blob) {
  if (!disk.folder) {
    downloadBlob(name, blob)
    return 'your downloads'
  }
  await write(name, blob)
  return `“${disk.folder.name}/documents”`
}
