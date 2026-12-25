// Runs something the user asked for, and says so if it fails.
import { toast } from 'sonner'

export async function attempt(action: () => unknown) {
  try {
    await action()
  } catch (error) {
    if ((error as Error).name !== 'AbortError') toast.error((error as Error).message) // closing the folder dialog is no error
  }
}
