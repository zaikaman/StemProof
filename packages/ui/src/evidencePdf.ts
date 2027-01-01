import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib'
import { loadCjkFont } from '@stemproof/pdf-cjk-font'
import sans from './fonts/notosans.woff?inline'

type Run = { font: PDFFont; text: string }

export async function evidencePdf(title: string, name: string, lines: string[]) {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.registerFontkit(fontkit)
  const embed = async (url: string) => {
    const font = await doc.embedFont(url, { subset: true })
    return { font, glyphs: new Set(font.getCharacterSet()) }
  }
  const content = [title, ...lines]
  const body = await embed(sans)
  const fonts = [body]
  const arabic = content.some(line => /\p{Script=Arabic}/u.test(line))
    ? await embed((await import('./fonts/notosansarabic.woff?inline')).default)
    : undefined
  if (arabic) fonts.push(arabic)
  if (content.some(line => /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\u3000-\u303f\uff00-\uffef]/u.test(line))) {
    const cjk = await loadCjkFont()
    if (cjk) fonts.push(await embed(cjk))
  }

  // Keep Arabic words together so fontkit shapes and orders the full name.
  function runs(line: string) {
    const result: Run[] = []
    const chars = Array.from(line.normalize('NFC'))
    for (const [i, char] of chars.entries()) {
      const code = char.codePointAt(0)!
      const withinName = char === ' ' && arabic && result.at(-1)?.font === arabic.font &&
        /\p{Script=Arabic}/u.test(chars[i + 1] ?? '')
      const face = withinName ? arabic : fonts.find(f => f.glyphs.has(code))
      const font = face?.font ?? body.font
      const text = face ? char : 'U+' + code.toString(16).toUpperCase()
      const last = result.at(-1)
      if (last?.font === font) last.text += text
      else result.push({ font, text })
    }
    return result
  }

  let page = doc.addPage()
  let y = 780
  for (const [i, line] of content.entries()) {
    const size = i === 0 ? 19 : 11
    let x = 48
    for (const { font, text } of runs(line)) {
      const chars = Array.from(text)
      for (let at = 0; at < chars.length;) {
        if (y < 52) {
          page = doc.addPage()
          page.drawText(title, { x: 48, y: 790, size: 12, font: body.font, color: rgb(0, 0.32, 0.25) })
          y = 760
        }
        let end = Math.min(chars.length, at + 100)
        const part = () => chars.slice(at, end).join('')
        while (end > at && font.widthOfTextAtSize(part(), size) > 538 - x) end--
        if (end < chars.length) {
          const space = end > at ? chars.lastIndexOf(' ', end - 1) : -1
          if (space >= at) end = space + 1
          else if (x > 48) end = at
        }
        if (end > at) {
          const chunk = part()
          page.drawText(chunk, { x, y, font, size, color: i === 0 ? rgb(0, 0.32, 0.25) : rgb(0.09, 0.12, 0.13) })
          x += font.widthOfTextAtSize(chunk, size)
          at = end
        }
        if (at < chars.length) {
          x = 48
          y -= size + 6
        }
      }
    }
    y -= size + 12
  }
  for (const [index, sheet] of doc.getPages().entries()) {
    sheet.drawText('StemProof  /  ' + name + '  /  ' + (index + 1) + ' of ' + doc.getPageCount(), {
      x: 48, y: 28, size: 8, font: body.font,
    })
  }
  return doc.save()
}
