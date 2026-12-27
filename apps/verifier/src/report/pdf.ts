import { PDFDocument, PageSizes, grayscale, type PDFPage } from 'pdf-lib'
import type { Review } from '../types'
import { fonts, lines, needsEscaping } from './fonts'
import { complianceRows, confidentialRows, disclaimer, snapshot } from './model'

const [width, height] = PageSizes.A4
const left = 38
const valueX = 172
const bottom = 62
const small = 8.5

/** All inputs are values drawn with embedded fonts. Never parse agreement content as markup. */
export async function createPdf(review: Review, inputSummary?: string): Promise<Uint8Array<ArrayBuffer>> {
  const model = await snapshot(review, inputSummary)
  const doc = await PDFDocument.create()
  doc.setTitle('StemProof / ' + model.overall.toUpperCase())
  doc.setCreationDate(new Date(model.generated))
  const { body, fixed, glyphs } = await fonts(doc)
  const columns = Math.floor((width - left - valueX) / fixed.widthOfTextAtSize('M', small))
  let page: PDFPage
  let y = 0

  function draw(text: string, x: number, size: number, font = body, gray = 0.08) {
    page.drawText(text, { x, y, size, font, color: grayscale(gray) })
  }
  function rule() {
    page.drawLine({ start: { x: left, y }, end: { x: width - left, y }, color: grayscale(.72), thickness: .5 })
  }
  function newPage() {
    page = doc.addPage(PageSizes.A4)
    y = height - 44
    draw('StemProof', left, 17)
    draw('Music license review', valueX, 11)
    draw(model.overall.toUpperCase(), width - left - 44, 10, fixed)
    y = 42
    rule()
    y -= 15
    draw('Generated ' + model.generated, left, small, fixed)
    draw('Page ' + doc.getPageCount(), width - left - 46, small, fixed)
    y = height - 76
  }
  function heading(title: string) {
    rule()
    y -= 20
    draw(title, left, 14)
    y -= 20
  }

  newPage()
  draw(model.overall.toUpperCase(), left, 26)
  draw(model.failed + ' failed findings   /   ' + model.unknown + ' unresolved', valueX, 12)
  const badges = [
    review.report.context.pqAlgorithm ? 'PQ: ' + review.report.context.pqAlgorithm : null,
    review.report.context.smartAccount
      ? 'CAP-0071: ' + review.report.context.smartAccount.slice(0, 10)
      : null,
    review.report.context.assetSymbol ? 'Asset: ' + review.report.context.assetSymbol : null,
  ].filter((badge): badge is string => badge !== null)
  if (badges.length > 0) {
    y -= 16
    draw(badges.join('   /   '), left, small, fixed, 0.28)
    y -= 18
  } else {
    y -= 24
  }
  let line = ''
  for (const word of disclaimer.split(' ')) {
    if (body.widthOfTextAtSize(line + ' ' + word, 10) > width - 2 * left) {
      draw(line, left, 10)
      y -= 14
      line = ''
    }
    line += (line ? ' ' : '') + word
  }
  draw(line, left, 10)
  y -= 24

  for (const section of model.sections) {
    if (y < bottom + 62) newPage()
    heading(section.title)
    for (const field of section.fields) {
      const escaped = needsEscaping(field.text, glyphs)
      const rows = lines(field.text, escaped, columns)
      let first = true
      for (const row of rows) {
        const continued = y < bottom + (escaped && first ? 13 : 0)
        if (continued) {
          newPage()
          heading(section.title + ' / continued')
        }
        if (first || continued) {
          draw(field.label, left, 9.5, body, .28)
          if (escaped) {
            draw('Escaped Unicode', valueX, small, fixed)
            y -= 13
          }
        }
        draw(row, valueX, small, fixed)
        first = false
        y -= 13
      }
      y -= 5
    }
    y -= 10
  }
  return new Uint8Array(await doc.save())
}

export async function confidentialPdf(report: import('./model').ConfidentialReport | import('./model').ComplianceReport) {
  const compliance='vkHash' in report
  const doc=await PDFDocument.create()
  const { body, fixed }=await fonts(doc)
  const page=doc.addPage(PageSizes.A4)
  page.drawText(compliance?'StemProof / Private campaign compliance':'StemProof / Confidential settlement',{x:left,y:height-60,size:20,font:body})
  let y=height-108
  for (const [label,value] of compliance?complianceRows(report):confidentialRows(report)) {
    page.drawText(label,{x:left,y,size:11,font:body,color:grayscale(.4)})
    page.drawText(value,{x:left,y:y-20,size:11,font:fixed})
    y-=62
  }
  page.drawText(compliance?'Checks the fee floor, edits and use time against the brief. Verify audio separately.':'Testnet payment evidence only. Check audio and campaign scope separately.',{x:left,y:bottom,size:11,font:body})
  return new Uint8Array(await doc.save())
}
