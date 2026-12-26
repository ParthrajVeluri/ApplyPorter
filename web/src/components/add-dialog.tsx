// The window for adding an application by hand.
import { useState } from 'react'
import { toast } from 'sonner'
import { ApplicationForm, type Entered } from '@/components/application-form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAdd, type Application } from '@/lib/api'
import { fullDate } from '@/lib/dates'

export default function AddDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (number: string) => void }) {
  const add = useAdd()
  const [same, setSame] = useState<Application | null>(null)

  const save = async (entered: Entered) => {
    try {
      const reply = await add.mutateAsync({ ...entered, link: entered.link || null, status: 'applied', source: 'manual', again: !!same })
      if (reply.same_link) return setSame(reply.same_link)
      toast.success(`Added ${entered.title} at ${entered.company}`)
      onClose()
    } catch (error) {
      toast.error((error as Error).message)
    }
  }
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add an application</DialogTitle>
          <DialogDescription>For jobs you applied to without the extension.</DialogDescription>
        </DialogHeader>
        <div onChange={() => setSame(null)}>
          <ApplicationForm onSave={save}>
            {({ busy }) => (
              <>
                {same && (
                  <p role="alert" className="rounded-lg border bg-card p-3 text-sm">
                    You already track this link: {same.title} at {same.company}, applied {fullDate(same.applied_on)}.{' '}
                    <button type="button" className="text-link hover:underline" onClick={() => onOpen(same.id)}>Open it</button>
                  </p>
                )}
                <Button type="submit" className="h-10 w-full" disabled={busy}>{same ? 'Add it anyway' : 'Add application'}</Button>
              </>
            )}
          </ApplicationForm>
        </div>
      </DialogContent>
    </Dialog>
  )
}
