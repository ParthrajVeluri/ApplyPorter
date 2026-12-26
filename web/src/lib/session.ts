// Without a folder, this tab keeps the user's files until it is closed.
export const KEPT = ['resume', 'file', 'facts', 'notes', 'knowledge', 'documents', 'job'] as const
export const keyOf = (name: string) => `applyporter-${name}`

export const session = {
  get: async (names: string | string[]) =>
    Object.fromEntries([names].flat().flatMap((name) => {
      const text = sessionStorage.getItem(keyOf(name))
      return text === null ? [] : [[name, JSON.parse(text)]]
    })),
  set: async (values: Record<string, unknown>) => {
    try {
      for (const [name, value] of Object.entries(values)) sessionStorage.setItem(keyOf(name), JSON.stringify(value))
    } catch {
      throw new Error('This is too large to keep without a folder. Choose a folder first.')
    }
  },
  remove: async (names: string[]) => names.forEach((name) => sessionStorage.removeItem(keyOf(name))),
}
