// The tab Fill: the job, the button that fills in the form, and what happened to each field.
import { openPortal } from '@extension/panel/account.js'
import { fill, stop } from '@extension/panel/filling.js'
import { forgetJob, readJob } from '@extension/panel/job.js'
import { learnFrom } from '@extension/panel/learning.js'
import { openTab, show } from '@extension/panel/state.js'
import { dropDocuments, tailorResume } from '@extension/panel/tailor.js'
import { ChevronRightIcon, FileTextIcon, UserIcon } from 'lucide-react'
import { Learned } from '@/panel/learned'
import { Action, Banner, Card, Fold, ROW, Rows, SMALL, SwitchRow, usePanel } from '@/panel/parts'
import { Results } from '@/panel/results'
import { Submitted } from '@/panel/submitted'

const MAIN = 'h-auto min-h-[46px] w-full rounded-xl text-[15px] font-semibold whitespace-normal'

/** What the user sees from the job's title to the learned answers. */
export function FillView() {
  const { page, step, job, attach, profile, reading, documents, filling, allow, portal, waiting, progress, results, learned, learnProblem, submitted, info, costs } = usePanel()
  const count = profile?.facts.length
  return (
    <>
      <Card>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="rounded-full bg-link/13 px-2.5 py-0.5 text-xs font-medium text-link">This page</span>
          <span id="step" className={SMALL}>{step}</span>
        </div>
        <h2 id="page-title" className="text-xl leading-tight font-semibold wrap-anywhere">{page?.title || 'Job application'}</h2>
        <p id="page-host" className="mt-1.5 mb-2.5 text-muted-foreground">{page?.host}</p>
        <Fold id="job-box" title={job ? 'Drafts will fit another page’s job' : 'Job described on another page?'} open={!!job}>
          <p id="job" className={SMALL}>{job ? `Drafts will fit this job: ${job.title}` : 'Open that page and click here first, so that drafts fit the job.'}</p>
          <div className="flex gap-3.5">
            <Action id="read-job" onClick={readJob}>{job ? 'Read another job' : 'Read this job'}</Action>
            {job && <Action id="forget-job" onClick={forgetJob}>Forget it</Action>}
          </div>
        </Fold>
      </Card>
      <Rows>
        <SwitchRow id="attach" icon={<FileTextIcon />} title="Attach my resume" hint={profile?.file?.name || 'No file chosen yet'} on={attach} onChange={(on) => show({ attach: on })} />
        <button type="button" id="open-facts" className={ROW} onClick={() => openTab('profile')}>
          <UserIcon /><span className="flex-1">Facts</span><span id="facts-count" className="text-muted-foreground">{count ? `${count} saved` : 'Add some'}</span><ChevronRightIcon />
        </button>
      </Rows>
      {documents && (
        <Card id="tailored" className="space-y-1.5">
          <h3 className="font-semibold">Tailored for this job</h3>
          <p id="tailored-names" className={SMALL}>{[documents.resume, documents.letter].filter(Boolean).map((file) => file.name).join(', ')}</p>
          <p className={SMALL}>Attached when you click “Fill this form”.</p>
          <Action id="tailored-drop" onClick={dropDocuments}>Use my own resume</Action>
        </Card>
      )}
      {!filling && <Action id="fill" variant="default" className={MAIN} disabled={!profile?.resume || reading !== null} onClick={fill}>Fill this form</Action>}
      {portal && <Action id="tailor" variant="outline" onClick={tailorResume}>Tailor resume</Action>}
      {allow && <Action id="allow" variant="outline" className="h-auto whitespace-normal" onClick={allow.action}>Allow access to the form from {allow.hosts}</Action>}
      {filling && (
        <Card id="working" className="space-y-1.5">
          <div className="bar" aria-hidden />
          <div className="flex items-center justify-between gap-2"><span id="waiting" className={SMALL}>{waiting}</span><Action id="stop" onClick={stop}>Stop</Action></div>
        </Card>
      )}
      <p id="progress" role="status" className="scroll-mt-3 font-medium empty:hidden">{progress}</p>
      {!results && <p className={SMALL}>Some sites upload the resume to the company as soon as it is attached. ApplyPorter never submits for you.</p>}
      {results && <Results results={results} />}
      {submitted && <Submitted {...submitted} openPortal={openPortal} />}
      {(!!learned.length || learnProblem) && (
        <section id="learned" className="space-y-3">
          <h3 className="font-semibold">Learned from your answers</h3>
          {learnProblem && <Banner id="learn-problem" warn>{learnProblem} <Action id="learn-again" onClick={() => learnFrom([])}>Try again</Action></Banner>}
          <Learned entries={learned} facts={profile?.facts ?? []} />
        </section>
      )}
      {info?.mode === 'dev' && (
        <Fold card id="developer" title="Developer"><p id="cost">{costs?.cost ?? 'Nothing asked yet.'}</p><p id="usage" className={SMALL}>{costs?.usage}</p></Fold>
      )}
    </>
  )
}
