// The font of the PDF: Carlito, as wide as Calibri, which the Word file uses. A PDF must hold its own
// letters. Its font files each have a part of them, and only the parts that a text needs are loaded.
import { Font } from '@react-pdf/renderer'
import RANGES from '@fontsource/carlito/unicode.json'

const FILES = import.meta.glob<string>('/node_modules/@fontsource/carlito/files/carlito-{latin,latin-ext,vietnamese,greek}-{400,700}-normal.woff', { query: '?url', import: 'default' })

// "U+0100-02BA,U+02BD" as the pattern [\u{0100}-\u{02BA}\u{02BD}].
const PARTS = Object.entries(RANGES)
  .map(([name, range]) => [name.replace(/[[\]]/g, ''), new RegExp(`[${range.replace(/U\+/g, '').split(',').map((r) => r.split('-').map((code) => `\\u{${code}}`).join('-')).join('')}]`, 'u')] as const)
  .filter(([name]) => Object.keys(FILES).some((file) => file.includes(`carlito-${name}-`)))

const ready = new Set<string>()

/** Loads the font for a text. Returns the names of its parts, in the order in which to look for a letter. */
export async function fontsFor(text: string): Promise<string[]> {
  const needed = PARTS.filter(([name, letters]) => name === 'latin' || letters.test(text)).map(([name]) => name).sort((a, b) => Number(b === 'latin') - Number(a === 'latin'))
  await Promise.all(needed.filter((name) => !ready.has(name)).map(async (name) => {
    const fonts = [400, 700].map(async (fontWeight) => ({ src: await FILES[`/node_modules/@fontsource/carlito/files/carlito-${name}-${fontWeight}-normal.woff`](), fontWeight }))
    Font.register({ family: name, fonts: await Promise.all(fonts) })
    ready.add(name)
  }))
  return needed
}

/** Letters that the PDF cannot show, because the font does not have them. */
export const missing = (text: string) => [...new Set(text)].filter((letter) => letter.trim() && !PARTS.some(([, letters]) => letters.test(letter)))

Font.registerHyphenationCallback((word) => [word]) // words are never cut with a hyphen
