// The tab Profile: the resume, the folder and the facts.
import { chooseResume, importFacts, importResume, pickFolder } from '@extension/panel/profile.js'
import { FileTextIcon, FolderIcon } from 'lucide-react'
import { Facts } from '@/panel/facts'
import { Action, Card, Choose, exportPart, Fold, ROW, Rows, SMALL, usePanel } from '@/panel/parts'

const RESUMES = '.pdf,.doc,.docx,.odt,.rtf,.txt,.md,.html,.tex,.png,.jpg,.jpeg'

/** The resume and the folder, then the facts. */
export function ProfileView() {
  const { profile, folder, reading, notes } = usePanel()
  const { resume, file } = profile ?? {}
  const name = resume?.contact.name || 'no name found'
  const read = reading !== null ? `Reading your resume… ${reading}`
    : resume ? (file ? `${file.name}, read as ${name}` : `Read as ${name}. Choose the original file too, so it can be attached.`)
    : file ? `${file.name} was not read yet. Choose it again.` : 'None yet'
  return (
    <>
      <Rows>
        <div className={ROW}>
          <FileTextIcon />
          <div className="min-w-0 flex-1">Resume<p id="resume-state" className={`wrap-anywhere ${SMALL}`}>{profile && read}</p></div>
          <Choose link accept={RESUMES} id="resume-file" label="Choose your resume" onFile={chooseResume}>{file && resume ? 'Replace' : 'Choose'}</Choose>
        </div>
        <div className={ROW}>
          <FolderIcon />
          <div className="min-w-0 flex-1">Saved in
            <p id="place" className={`wrap-anywhere ${SMALL}`}>{profile && (folder ? `“${folder}” on this device` : 'The browser, until Chrome closes. Choose a folder to keep it.')}</p>
          </div>
          <Action id="pick-folder" aria-label="Choose a folder" onClick={pickFolder}>{folder ? 'Change' : 'Choose'}</Action>
        </div>
      </Rows>
      {!!notes.length && (
        <Fold card id="resume-check" title={`${notes.length} things to check in resume.json`}>
          <ul className="text-[13px]">{notes.map((note: string, i: number) => <li key={i} className="py-1 wrap-anywhere">{note}</li>)}</ul>
        </Fold>
      )}
      <Facts facts={profile?.facts ?? []} />
      {profile && !folder && (
        <Card id="transfer" className="space-y-1.5">
          <h3 className="font-semibold">Export and import</h3>
          <p className={SMALL}>Your profile is not saved to a folder. Anything you do not export is lost when Chrome closes.</p>
          <div className="flex flex-wrap gap-2">
            <Action variant="outline" id="export-resume" disabled={!resume} onClick={() => exportPart('resume')}>Export resume.json</Action>
            <Action variant="outline" id="export-facts" onClick={() => exportPart('facts')}>Export facts.json</Action>
            <Choose accept=".json" id="import-resume" onFile={importResume}>Import resume.json</Choose>
            <Choose accept=".json" id="import-facts" onFile={importFacts}>Import facts.json</Choose>
          </div>
        </Card>
      )}
    </>
  )
}
