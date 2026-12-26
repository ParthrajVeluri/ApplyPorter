// Makes the PDF, and finds the size at which it fits on one page.
import { Document, Page, pdf, StyleSheet, Text, View } from '@react-pdf/renderer'
import { fontsFor } from './fonts'
import { airy, FULL, headsFit, resumeBlocks, SIZES, spare, unused, withMore, without, type Block, type Size } from './layout'
import type { Paper, Tailored } from './store'

const styles = StyleSheet.create({
  name: { fontWeight: 700, textAlign: 'center' },
  contact: { textAlign: 'center' },
  heading: { fontWeight: 700, borderBottom: '0.75pt solid #000' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  bold: { fontWeight: 700 },
})

const SURE = 11 // points at the end of a line that stay free: the PDF moves words closer together to fit one more in, and Word does not

// A line's height does not grow with its letters by itself, so larger lines set their own.
const large = (fontSize: number, lineHeight: number) => ({ fontSize, lineHeight })

function Show({ block, size: { font, space, line } }: { block: Block; size: Size }) {
  const gap = font * space
  switch (block.kind) {
    case 'name': return <Text style={[styles.name, large(font * 1.7, line)]}>{block.text}</Text>
    case 'contact': return <Text style={[styles.contact, { marginBottom: gap * 0.4 }]}>{block.text}</Text>
    case 'heading': return <Text minPresenceAhead={font * 3} style={[styles.heading, large(font * 1.1, line), { marginTop: gap * 0.7, marginBottom: gap * 0.3 }]}>{block.text}</Text>
    case 'entry': return (
      <View style={[styles.row, { marginTop: gap * 0.3 }]} wrap={false}>
        <Text style={{ flex: 1, paddingRight: 12 }}><Text style={styles.bold}>{block.bold}</Text>{block.bold && block.text ? ', ' : ''}{block.text}</Text>
        <Text>{block.right}</Text>
      </View>
    )
    case 'bullet': return (
      <View style={{ flexDirection: 'row', paddingLeft: 4, marginTop: gap * 0.1 }}>
        <Text style={{ width: 9 }}>•</Text><Text style={{ flex: 1, paddingRight: SURE }}>{block.text}</Text>
      </View>
    )
    case 'skills': return <Text style={{ marginTop: gap * 0.1, paddingRight: SURE }}><Text style={styles.bold}>{block.bold}: </Text>{block.text}</Text>
    default: return <Text style={{ marginBottom: gap * 0.1, paddingRight: SURE }}>{block.text}</Text>
  }
}

/** Makes a PDF at one size, and counts its pages. `between`: extra space between paragraphs, for a letter. */
async function make(blocks: Block[], size: Size, paper: Paper, title: string, letter: boolean) {
  const text = blocks.map((block) => Object.values(block).slice(1).join(' ')).join(' ') // without the kind of each block
  const fontFamily = await fontsFor(text)
  let pages = 0
  const blob = await pdf(
    <Document title={title}>
      <Page size={paper} style={{ padding: size.margin, fontFamily: fontFamily as unknown as string, fontSize: size.font, lineHeight: size.line }}>
        {blocks.map((block, i) => (
          <View key={i} style={letter && block.kind === 'text' ? { marginTop: size.font * size.space } : {}}><Show block={block} size={size} /></View>
        ))}
        <Text fixed style={{ position: 'absolute', fontSize: 1 }} render={({ totalPages }) => { pages = totalPages ?? pages; return '' }} />
      </Page>
    </Document>,
  ).toBlob()
  return { blob, pages }
}

export type Made = { blob: Blob; size: Size; pages: number }

/**
 * The PDF at the largest size that fits on one page, or at the smallest if none does. What is left empty
 * at the bottom of a resume is then shared out between its lines, so the last line ends at the margin.
 */
export async function fit(blocks: Block[], paper: Paper, title: string, letter = false): Promise<Made> {
  const at = async (size: Size) => ({ ...(await make(blocks, size, paper, title, letter)), size })
  let best: Made | undefined
  for (const size of letter ? SIZES.slice(1) : SIZES.filter((s) => headsFit(blocks, s, paper))) {
    best = await at(size)
    if (best.pages <= 1) break
  }
  if (letter || best!.pages > 1) return best!
  const { size } = best!
  let much = 0
  for (let step = 0.5; step > 0.005; step /= 2) { // the lines end at the same words, so only the height changes
    const made = await at(airy(size, much + step))
    if (made.pages <= 1) { best = made; much += step }
  }
  return best!
}

/** Fills one page: takes the least useful statements out if there are too many, or adds more if there is room. */
export async function fill(doc: Tailored): Promise<Tailored> {
  const fits = async (next: Tailored, size: Size) => (await make(resumeBlocks(next), size, doc.paper, '', false)).pages <= 1
  // The first number from 0 to most for which good() is true. Halving the range takes only a few tries.
  const first = async (most: number, good: (n: number) => Promise<boolean>) => {
    let [low, high] = [0, most]
    while (low < high) {
      const half = Math.floor((low + high) / 2)
      if (await good(half)) high = half
      else low = half + 1
    }
    return low
  }
  const extra = spare(doc)
  const out = await first(extra.length, (n) => fits(without(doc, extra.slice(0, n)), SIZES.at(-1)!))
  if (out) return without(doc, extra.slice(0, out))
  const more = unused(doc)
  const tooMany = await first(more.length + 1, async (n) => n > more.length || !(await fits(withMore(doc, more.slice(0, n)), FULL)))
  return withMore(doc, more.slice(0, Math.max(0, tooMany - 1)))
}
