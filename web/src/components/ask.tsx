// The question before something is lost or sent. Nothing happens without an answer.
import type { ReactNode } from 'react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'

/** Opens with `open`, or by a click on `trigger`. `also`: another answer between no and yes. */
export function Ask({ open, trigger, title, text, yes, no = 'Cancel', danger, also, onYes, onNo }: {
  open?: boolean; trigger?: ReactNode; title: string; text: ReactNode; yes: string; no?: string; danger?: boolean
  also?: { label: string; onClick: () => void }; onYes: () => void; onNo?: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={(on) => !on && onNo?.()}>
      {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{no}</AlertDialogCancel>
          {also && <AlertDialogAction variant="destructive" onClick={also.onClick}>{also.label}</AlertDialogAction>}
          <AlertDialogAction variant={danger ? 'destructive' : undefined} onClick={onYes}>{yes}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
