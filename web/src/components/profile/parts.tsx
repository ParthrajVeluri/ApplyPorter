// Small parts of the profile page: a question before something is lost, and a button for a file.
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
