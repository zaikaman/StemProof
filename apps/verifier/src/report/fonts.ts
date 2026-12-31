import fontkit from '@pdf-lib/fontkit'
import type { PDFDocument } from 'pdf-lib'
import sans from './assets/plex-sans.ttf?inline'
import mono from './assets/plex-mono.ttf?inline'

export async function fonts(doc: PDFDocument) {
  doc.registerFontkit(fontkit)
  const embed = (url: string) => doc.embedFont(url, {
    subset: true, features: { liga: false, clig: false, kern: false },
  })
  const [body, fixed] = await Promise.all([embed(sans), embed(mono)])
  const glyphs = new Set(fixed.getCharacterSet())
  for (let i = 32; i <= 126; i++) {
    if (!glyphs.has(i)) throw new Error('Incomplete printable ASCII fallback')
  }
  return { body, fixed, glyphs }
}

// A glyph alone cannot guarantee faithful shaping. Admit only single, visible Latin
// characters and ASCII. Keep even line endings verbatim in the escaped form.
export function needsEscaping(text: string, glyphs: Set<number>) {
  for (const char of text) {
    if (!/^[\x20-\x7e\p{Script=Latin}]$/u.test(char) ||
      /[\p{Mark}\p{Default_Ignorable_Code_Point}]/u.test(char) ||
      !glyphs.has(char.codePointAt(0)!)) return true
  }
  return false
}

export function* lines(text: string, escaped: boolean, columns: number) {
  if (!escaped) {
    let at = 0
    while (at < text.length) {
      const end = Math.min(text.length, at + columns)
      if (end < text.length && text[end] !== ' ') {
        const space = text.lastIndexOf(' ', end - 1)
        if (space > at) {
          yield text.slice(at, space)
          at = space + 1
          continue
        }
      }
      yield text.slice(at, end)
      at = text[end] === ' ' ? end + 1 : end
    }
    return
  }
  let line = ''
  for (const char of text) {
    const token = 'U+' + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')
    if (line.length + token.length + 1 > columns) {
      yield line
      line = ''
    }
    line += (line ? ' ' : '') + token
  }
  if (line) yield line
}
