// Small parts of the profile page: a question before something is lost, a button for a file, and a row.
import type { ComponentProps, ReactNode } from 'react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

export function Ask({ open, title, text, yes, no = 'Cancel', onYes, onNo }: {
  open: boolean; title: string; text: string; yes: string; no?: string; onYes: () => void; onNo: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={(on) => !on && onNo()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{no}</AlertDialogCancel>
          <AlertDialogAction onClick={onYes}>{yes}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function FileButton({ accept, onFile, disabled, children, ...props }: Omit<ComponentProps<typeof Button>, 'children'> & {
  accept: string; onFile: (file: File) => void; children: ReactNode
}) {
  return (
    <Button asChild variant="outline" {...props}>
      <label className="cursor-pointer has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:pointer-events-none has-disabled:opacity-50">
        {children}
        <input
          type="file"
          accept={accept}
          disabled={disabled}
          className="sr-only"
          onChange={({ target }) => {
            const file = target.files?.[0]
            target.value = '' // so that the same file can be chosen again
            if (file) onFile(file)
          }}
        />
      </label>
    </Button>
  )
}

export const Row = ({ icon, title, text, live, children }: { icon: ReactNode; title: string; text: string; live?: boolean; children: ReactNode }) => (
  <section className="flex flex-wrap items-center gap-x-4 gap-y-3 p-5 [&>svg]:size-5 [&>svg]:text-muted-foreground">
    {icon}
    <div className="min-w-0 flex-1 basis-60">
      <h2 className="font-medium wrap-anywhere">{title}</h2>
      <p className="text-sm text-muted-foreground" role={live ? 'status' : undefined}>{text}</p>
    </div>
    <div className="flex flex-wrap gap-2">{children}</div>
  </section>
)
