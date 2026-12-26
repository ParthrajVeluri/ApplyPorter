// Makes the Word file, from the same blocks and at the same size as the PDF. Its font Calibri is as wide
// as the one of the PDF, so the lines end at the same words.
import { AlignmentType, BorderStyle, Document, LevelFormat, LineRuleType, Packer, Paragraph, TabStopType, TextRun } from 'docx'
import type { Block, Size } from './layout'
import type { Paper } from './store'

const PAPERS = { A4: { width: 11906, height: 16838 }, LETTER: { width: 12240, height: 15840 } } // in twentieths of a point

const BELOW: Partial<Record<Block['kind'], number>> = { contact: 0.4, heading: 0.3, text: 0.1 } // the gaps below, as in pdf.tsx

export function word(blocks: Block[], { font, space, margin, line }: Size, paper: Paper, title: string, letter = false): Promise<Blob> {
  const gap = font * space * 20
  const edge = margin * 20
  const reserve = font * line * 20 // one line, so that a full page stays one page if Word breaks a line elsewhere than the PDF
  const right = PAPERS[paper].width - 2 * edge
  // Exact heights, as Word otherwise makes a line as high as the font wants, which is more than in the PDF.
  const height = (size: number) => ({ line: Math.round(size * line * 20), lineRule: LineRuleType.EXACT })
  const run = (text: string, more: { bold?: boolean; size?: number } = {}) => new TextRun({ text, ...more })
  // The space below a block stands above the next one: not every program adds the two up.
  const show = (block: Block, i: number): Paragraph => {
    const above = gap * (BELOW[blocks[i - 1]?.kind] ?? 0)
    switch (block.kind) {
      case 'name': return new Paragraph({ alignment: AlignmentType.CENTER, spacing: height(font * 1.7), children: [run(block.text, { bold: true, size: Math.round(font * 3.4) })] })
      case 'contact': return new Paragraph({ alignment: AlignmentType.CENTER, children: [run(block.text)] })
      case 'heading': return new Paragraph({
        keepNext: true, spacing: { before: above + gap * 0.7, ...height(font * 1.1) }, outlineLevel: 0,
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: '000000' } },
        children: [run(block.text, { bold: true, size: Math.round(font * 2.2) })],
      })
      case 'entry': return new Paragraph({
        spacing: { before: above + gap * 0.3 }, tabStops: [{ type: TabStopType.RIGHT, position: right }],
        children: [run(block.bold, { bold: true }), run(`${block.bold && block.text ? ', ' : ''}${block.text}`), run(block.right ? `\t${block.right}` : '')],
      })
      case 'bullet': return new Paragraph({ spacing: { before: above + gap * 0.1 }, numbering: { reference: 'bullets', level: 0 }, children: [run(block.text)] })
      case 'skills': return new Paragraph({ spacing: { before: above + gap * 0.1 }, children: [run(`${block.bold}: `, { bold: true }), run(block.text)] })
      default: return new Paragraph({ spacing: { before: above + (letter ? gap : 0) }, children: [run(block.text)] })
    }
  }
  return Packer.toBlob(new Document({
    title,
    creator: '',
    styles: { default: { document: { run: { font: 'Calibri', size: font * 2 }, paragraph: { spacing: height(font) } } } },
    numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 260, hanging: 180 } } } }] }] },
    sections: [{ properties: { page: { size: PAPERS[paper], margin: { top: edge, bottom: edge - reserve, left: edge, right: edge } } }, children: blocks.map(show) }],
  }))
}
