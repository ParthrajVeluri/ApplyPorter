// Where the profile is kept, and how to keep it.
import { DownloadIcon, FolderIcon, UploadIcon } from 'lucide-react'
import { FileButton, Row } from '@/components/profile/parts'
import { Button } from '@/components/ui/button'
import { attempt } from '@/lib/attempt'
import { hasKnowledge, useKnowledge } from '@/lib/knowledge'
import { canUseFolder, exportPart, importFile, pickFolder, reconnect, unsaved, useProfile } from '@/lib/profile'

export function Place() {
  const { phase, folder, resume, facts } = useProfile()
  useKnowledge() // shows this again when it changes
  if (phase === 'locked') {
    return (
      <Row icon={<FolderIcon />} title="Open your folder again" text="Chrome needs your permission after a while.">
        <Button onClick={() => attempt(reconnect)}>Reconnect folder</Button>
        <Button variant="ghost" onClick={() => attempt(pickFolder)}>Choose another</Button>
      </Row>
    )
  }
  if (folder) {
    return (
      <Row icon={<FolderIcon />} title={`Saved in “${folder}”`} text="Choose the same folder in the extension, and both use the same profile.">
        <Button variant="outline" onClick={() => attempt(pickFolder)}>Change folder</Button>
      </Row>
    )
  }
  const text = !resume && !facts.length && !hasKnowledge() ? 'Without a folder, your profile is lost when you close this tab.'
    : unsaved() ? 'Not saved. What you do not export or put in a folder is lost when you close this tab.' : 'You exported everything. This tab still has a copy until you close it.'
  return (
    <Row icon={<FolderIcon />} title={canUseFolder ? 'Keep your profile in a folder' : 'This browser cannot save to a folder'} text={canUseFolder ? text : `${text} Chrome can use a folder.`}>
      {canUseFolder && <Button onClick={() => attempt(pickFolder)}>Choose folder</Button>}
      <FileButton accept=".json" onFiles={([file]) => attempt(() => importFile(file))}><UploadIcon />Import</FileButton>
      {resume && <Button variant="outline" onClick={() => exportPart('resume')}><DownloadIcon />resume.json</Button>}
      {!!facts.length && <Button variant="outline" onClick={() => exportPart('facts')}><DownloadIcon />facts.json</Button>}
      {hasKnowledge() && <Button variant="outline" onClick={() => exportPart('knowledge')}><DownloadIcon />knowledge.json</Button>}
    </Row>
  )
}
