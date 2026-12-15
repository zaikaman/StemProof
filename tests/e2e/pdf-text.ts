import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expect } from './offline'

export async function extract(bytes: Buffer) {
  const task = getDocument({ data: Uint8Array.from(bytes), useSystemFonts: false })
  try {
    const doc = await task.promise
    const pages: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const { items } = await page.getTextContent()
      const parts = items.flatMap(item => 'str' in item ? [item] : [])
      // Catch off-page runs, including long IDs, without snapshotting glyph positions.
      expect(parts.filter(p => p.transform[4] < 0 || p.transform[4] + p.width > page.view[2]! + 1 ||
        p.transform[5] < 0 || p.transform[5] > page.view[3]!)).toEqual([])
      const text = parts.map(p => p.str).join(' ')
      expect(text).toContain('StemProof')
      pages.push(text)
    }
    return pages.join(' ')
  } finally {
    await task.destroy()
  }
}
