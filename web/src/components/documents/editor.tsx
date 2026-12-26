// One tailored resume with its cover letter: check, correct, look at the pages, and save.
import { useQueryClient } from '@tanstack/react-query'
import { FileDownIcon, RefreshCwIcon, SendIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Ats } from '@/components/documents/ats'
import { Changes } from '@/components/documents/changes'
import { finish, useFinished } from '@/components/documents/finished'
import { Letter } from '@/components/documents/letter'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { attempt } from '@/lib/attempt'
import { FULL, letterBlocks, resumeBlocks, unused, valuesOf } from '@/lib/documents/layout'
import { fill } from '@/lib/documents/pdf'
import { fileName, lost, rewriteLetter, save, saveFile, sendToForm, tailor, type Paper, type Tailored } from '@/lib/documents/store'
import { update, usable } from '@/lib/knowledge'
import { useProfile } from '@/lib/profile'

const asBase64 = async (blob: Blob) => btoa(Array.from(new Uint8Array(await blob.arrayBuffer()), (b) => String.fromCharCode(b)).join(''))

export default function Editor({ start }: { start: Tailored }) {
  const [doc, setDoc] = useState(start)
  const [busy, setBusy] = useState(false)
  const [unread, setUnread] = useState<string[]>([]) // what a saved file no longer shows to a program that reads it
  const { finished, problem, found, fresh } = useFinished(doc)
  const { resume: mine, facts } = useProfile()
  const queries = useQueryClient()
  const go = useNavigate()
  const change = (part: Partial<Tailored>) => setDoc((now) => ({ ...now, ...part }))

  // Every change is kept, shortly after the last one and when the page is left.
  const kept = useRef(start)
  const latest = useRef(start)
  useEffect(() => {
    latest.current = doc
    const keep = () => {
      if (kept.current === latest.current) return
      kept.current = latest.current
      void attempt(() => save(latest.current))
    }
    const timer = setTimeout(keep, 800)
    return () => clearTimeout(timer)
  }, [doc])
  useEffect(() => () => { if (kept.current !== latest.current) void attempt(() => save(latest.current)) }, [])

  const run = (action: () => Promise<void>) =>
    attempt(async () => {
      setBusy(true)
      try { await action() } finally { setBusy(false) }
    })
  const both = async () => (fresh && finished ? finished : finish(doc))
  // Reads the finished resume back. If the server cannot be reached, the file is still saved.
  const readBack = async (name: string, blob: Blob) => setUnread(await lost(name, blob, valuesOf(doc)).catch(() => []))
  const fitPage = () => run(async () => setDoc(await fill(doc)))
  const again = () =>
    run(async () => {
      if (!mine) throw new Error('Choose your resume in your profile first.')
      await update()
      const made = await tailor(doc.job, mine, facts, usable(), doc)
      void queries.invalidateQueries({ queryKey: ['documents'] })
      await go(`/tailor?open=${encodeURIComponent(made.name)}`)
    })
  const letterWith = (why: string) =>
    run(async () => {
      if (!mine) throw new Error('Choose your resume in your profile first.')
      const { letter, sentences, cents, why: earlier } = doc
      change(await rewriteLetter(doc, why, mine, facts, usable()))
      toast.success('Your letter was written again.', { action: { label: 'Undo', onClick: () => change({ letter, sentences, cents, why: earlier }) } })
    })
  const savePdf = () =>
    run(async () => {
      const { resume, letter } = await both()
      let where = await saveFile(fileName(doc, 'Resume', 'pdf'), resume.blob)
      if (letter) where = await saveFile(fileName(doc, 'Cover letter', 'pdf'), letter.blob)
      await readBack('resume.pdf', resume.blob)
      toast.success(`Saved in ${where}.`)
    })
  const saveWord = () =>
    run(async () => {
      const { word } = await import('@/lib/documents/word') // large, and not everyone needs it
      const { resume, letter } = await both()
      const name = String(doc.contact.name ?? '')
      const file = await word(resumeBlocks(doc), resume.size, doc.paper, name)
      let where = await saveFile(fileName(doc, 'Resume', 'docx'), file)
      if (letter) where = await saveFile(fileName(doc, 'Cover letter', 'docx'), await word(letterBlocks(doc), letter.size, doc.paper, name, true))
      await readBack('resume.docx', file)
      toast.success(`Saved in ${where}.`)
    })
  const use = () =>
    run(async () => {
      const { resume, letter } = await both()
      const file = async (what: string, blob: Blob) => ({ name: fileName(doc, what, 'pdf'), type: 'application/pdf', data: await asBase64(blob) })
      const sent = await sendToForm(doc, {
        resume: await file('Resume', resume.blob),
        ...(letter && { letter: await file('Cover letter', letter.blob), letterText: doc.letter }),
      })
      if (!sent) throw new Error('The extension no longer has this job open. Save the PDF and attach it yourself.')
      toast.success('Ready. Go back to the form and click “Fill this form” in the extension.')
    })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-2xl font-semibold wrap-anywhere">{doc.job.title || doc.name}</h1>
          <p className="text-muted-foreground wrap-anywhere">{doc.job.company}{doc.cents !== undefined && ` · cost ${doc.cents.toFixed(3)} cents`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="lg" disabled={busy} title="Make a new version for this job. This one stays." onClick={again}><RefreshCwIcon />Tailor again</Button>
          <Button variant="outline" size="lg" disabled={busy} onClick={savePdf}><FileDownIcon />PDF</Button>
          <Button variant="outline" size="lg" disabled={busy} onClick={saveWord}><FileDownIcon />Word</Button>
          <Button size="lg" disabled={busy} onClick={use}><SendIcon />Use in the form</Button>
        </div>
      </div>

      <div className="rounded-xl bg-card p-4 text-sm" role="status">
        {problem || (!finished ? 'Setting the page…' : finished.resume.pages <= 1
          ? `Your resume fits on one page${finished.letter ? finished.letter.pages <= 1 ? ', and so does the cover letter' : '. The cover letter is longer than one page, so shorten it' : ''}.`
          : 'Your resume is longer than one page.')}
        {finished && finished.resume.pages > 1 && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button disabled={busy || !fresh} onClick={fitPage}>Fit it on one page</Button>
            <span className="text-muted-foreground">This takes out what helps least for this job. You can put it back.</span>
          </div>
        )}
        {finished?.resume.pages === 1 && finished.resume.size.font > FULL.font && !!unused(doc).length && <Button variant="outline" className="mt-3" disabled={busy || !fresh} onClick={fitPage}>Fill the page with more statements</Button>}
        {!!unread.length && <p className="mt-2 text-interviewing">A program that read the saved file back did not find: {unread.join(', ')}. Shorten or correct it, or use the other file type.</p>}
        {!!finished?.unknown.length && <p className="mt-2 text-interviewing">The PDF cannot show these letters: {finished.unknown.join(' ')}. Use the Word file.</p>}
      </div>

      <Tabs defaultValue="resume" className="gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="resume" className="px-2 sm:px-4">Resume</TabsTrigger>
            <TabsTrigger value="ats" className="px-2 sm:px-4">Match{found && <span className="tabular-nums opacity-60">{found.found.filter((place, i) => place && doc.terms[i].state !== 'missing').length}/{doc.terms.length}</span>}</TabsTrigger>
            {!!doc.sentences.length && <TabsTrigger value="letter" className="px-2 sm:px-4">Cover letter</TabsTrigger>}
            <TabsTrigger value="preview" className="px-2 sm:px-4">Preview</TabsTrigger>
          </TabsList>
          <ToggleGroup type="single" variant="outline" aria-label="Paper" value={doc.paper} onValueChange={(paper) => paper && change({ paper: paper as Paper })}>
            <ToggleGroupItem value="A4" className="px-3">A4</ToggleGroupItem>
            <ToggleGroupItem value="LETTER" className="px-3">US Letter</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <TabsContent value="resume" className="text-base"><Changes doc={doc} onChange={change} /></TabsContent>
        <TabsContent value="ats" className="text-base"><Ats doc={doc} found={found} busy={busy} onAgain={again} /></TabsContent>
        <TabsContent value="letter" className="text-base"><Letter doc={doc} busy={busy} onChange={change} onWhy={letterWith} /></TabsContent>
        <TabsContent value="preview" className="space-y-6">
          {finished && <Sheet title="Resume" blob={finished.resume.blob} />}
          {finished?.letter && <Sheet title="Cover letter" blob={finished.letter.blob} />}
        </TabsContent>
      </Tabs>
    </div>
  )
}

/** A finished page, shown by the browser's own PDF viewer. */
function Sheet({ title, blob }: { title: string; blob: Blob }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const made = URL.createObjectURL(blob)
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [blob])
  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-medium">{title}</h3>
        <a href={url} target="_blank" rel="noreferrer" className="text-sm text-link hover:underline">Open in a new tab</a>
      </div>
      {url && <iframe title={title} src={`${url}#toolbar=0&view=FitH`} className="hidden aspect-[1/1.35] w-full rounded-xl border bg-white sm:block" />}
    </section>
  )
}
