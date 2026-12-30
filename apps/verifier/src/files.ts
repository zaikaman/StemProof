import { limits } from '../../../packages/protocolLimits.ts'
export type Slot = 'a' | 'b'
export type External = 'brief' | 'policy' | 'validators'
export type Kind = External | 'wav' | 'backup'
export type Inputs = Partial<Record<External | `${'wav' | 'backup'}-${Slot}`, File>>

export function read(file: File, kind: Kind, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const limit = kind === 'wav' || kind === 'backup' ? limits[kind] : limits.record
  if (!file.size) throw new Error('This file is empty. Choose another file.')
  if (file.size > limit) {
    throw new Error('Choose a file no larger than ' + (limit === limits.record ? '128 KiB' : Math.ceil(limit / 1024 ** 2) + ' MiB') + '.')
  }
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => signal.removeEventListener('abort', abort)
    reader.onabort = () => reject(signal.reason)
    reader.onerror = () => reject(new Error('Unable to read this file. Choose another file.'))
    reader.onload = () => {
      if (!(reader.result instanceof ArrayBuffer) || reader.result.byteLength !== file.size) {
        reject(new Error('The file changed while reading. Select it again.'))
        return
      }
      const bytes = new Uint8Array(reader.result)
      const isWav = ascii(bytes, 0) === 'RIFF' && ascii(bytes, 8) === 'WAVE'
      const isFlac = ascii(bytes, 0) === 'fLaC'
      if (kind === 'wav' && !isWav && !isFlac) {
        reject(new Error('Choose a RIFF WAV or FLAC master.'))
        return
      }
      // External JSON, TOML, STPF, RIFF and FLAC contents are validated by Rust, never by name or MIME.
      resolve(bytes)
    }
    reader.readAsArrayBuffer(file)
  })
}

function ascii(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}

export interface AudioData {
  masterOffset: number
  master: Int16Array
  stems: Int16Array[]
}

// Only read samples after the Rust verifier has checked chunk structure and bounds.
// This path is strictly for playback. No UI value contributes to a finding.
export function samples(wav: Uint8Array, backup: Uint8Array | undefined, withStems: boolean): AudioData | undefined {
  if (wav.length < 12 || ascii(wav, 0) !== 'RIFF' || ascii(wav, 8) !== 'WAVE') return
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  let master: Int16Array | undefined
  let masterOffset = 0
  let packet = backup
  for (let p = 12, chunks = 0; p + 8 <= wav.length && chunks < 64; chunks++) {
    const size = view.getUint32(p + 4, true)
    const end = p + 8 + size
    if (end > wav.length) return
    if (ascii(wav, p) === 'data') {
      masterOffset = p + 8
      master = new Int16Array(wav.slice(masterOffset, end).buffer)
    }
    if (ascii(wav, p) === 'stpf') packet = wav.subarray(p + 8, end)
    p = end + (size & 1)
  }
  if (!master) return
  const stems: Int16Array[] = []
  if (packet && withStems) {
    const header = new DataView(packet.buffer, packet.byteOffset, packet.byteLength)
    let p = 10 + header.getUint32(6, true)
    for (let i = 0; i < 3; i++) {
      const size = header.getUint32(p, true)
      stems.push(new Int16Array(packet.slice(p + 4, p + 4 + size).buffer))
      p += 4 + size
    }
  }
  return { masterOffset, master, stems }
}

export async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('')
}

export function date(input: unknown) {
  if (typeof input !== 'string' || !/^\d+$/.test(input)) return 'Unavailable'
  const time = new Date(Number(input) * 1000)
  return Number.isNaN(time.valueOf()) ? input + ' UTC seconds' : time.toISOString().replace('T', ' ').replace('.000Z', ' UTC')
}
