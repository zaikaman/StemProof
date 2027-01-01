import { limits } from '../../../packages/protocolLimits.ts'
export type Slot = 'a' | 'b'
export type External = 'brief' | 'policy' | 'validators'
export type Kind = External | 'wav' | 'backup'
export type Inputs = Partial<Record<External | `${'wav' | 'backup'}-${Slot}`, File>>

const MAX_CHUNKS = 64
const MAX_STEREO_PCM = 5_760_000 * 4
const STREAM_RIFF_THRESHOLD = 8 * 1024 * 1024

function assertFileBounds(file: File, kind: Kind, signal: AbortSignal) {
  const limit = kind === 'wav' || kind === 'backup' ? limits[kind] : limits.record
  if (!file.size) throw new Error('This file is empty. Choose another file.')
  if (file.size > limit) {
    throw new Error('Choose a file no larger than ' + (limit === limits.record ? '128 KiB' : Math.ceil(limit / 1024 ** 2) + ' MiB') + '.')
  }
  signal.throwIfAborted()
}

function makeRiffStub(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = 12 + chunks.reduce((sum, c) => sum + c.byteLength, 0)
  const out = new Uint8Array(new ArrayBuffer(total))
  const view = new DataView(out.buffer)
  out.set([0x52, 0x49, 0x46, 0x46], 0)
  view.setUint32(4, total - 8, true)
  out.set([0x57, 0x41, 0x56, 0x45], 8)
  let pos = 12
  for (const chunk of chunks) {
    out.set(chunk, pos)
    pos += chunk.byteLength
  }
  return out
}

function stubChunk(id: string, body: Uint8Array, pad = 0): Uint8Array {
  const odd = body.byteLength & 1
  const out = new Uint8Array(8 + body.byteLength + odd)
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i)
  new DataView(out.buffer).setUint32(4, body.byteLength, true)
  out.set(body, 8)
  if (odd) out[8 + body.byteLength] = pad
  return out
}

/**
 * Read a WAV or FLAC file for review, validating RIFF chunk framing via header slices so large
 * ignored chunks (such as JUNK/LIST/PAD) are never copied into JS or WASM linear memory.
 */
export async function readWavForReview(file: File, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  assertFileBounds(file, 'wav', signal)
  if (file.size <= STREAM_RIFF_THRESHOLD) return read(file, 'wav', signal)

  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  signal.throwIfAborted()
  if (head.byteLength < 12) return read(file, 'wav', signal)
  if (ascii(head, 0) === 'fLaC') return read(file, 'wav', signal)
  if (ascii(head, 0) !== 'RIFF' || ascii(head, 8) !== 'WAVE') {
    throw new Error('Choose a RIFF WAV or FLAC master.')
  }
  const headView = new DataView(head.buffer, head.byteOffset, head.byteLength)
  if (headView.getUint32(4, true) !== file.size - 8) return head

  let offset = 12
  let seenFmt = false
  let seenData = false
  let seenStpf = false
  let fmtSlice: { start: number; end: number } | undefined
  let dataSlice: { start: number; end: number; size: number } | undefined
  let stpfSlice: { start: number; end: number; size: number } | undefined
  let hasIgnoredChunk = false

  for (let count = 0; count < MAX_CHUNKS; count++) {
    if (offset === file.size) break
    signal.throwIfAborted()
    if (offset + 8 > file.size) {
      return makeRiffStub([new Uint8Array([0x4a, 0x55, 0x4e, 0x4b])])
    }
    const ch = new Uint8Array(await file.slice(offset, offset + 8).arrayBuffer())
    const id = ascii(ch, 0)
    const size = new DataView(ch.buffer).getUint32(4, true)
    const pad = size & 1
    const bodyEnd = offset + 8 + size
    const next = bodyEnd + pad
    if (next > file.size) {
      const bad = new Uint8Array(8)
      bad.set(ch.subarray(0, 4), 0)
      new DataView(bad.buffer).setUint32(4, 16, true)
      return makeRiffStub([bad])
    }
    if (pad) {
      const padByte = new Uint8Array(await file.slice(bodyEnd, next).arrayBuffer())[0]
      if (padByte !== 0) return makeRiffStub([stubChunk('JUNK', new Uint8Array([0]), 1)])
    }
    if (id === 'fmt ') {
      if (seenFmt || size !== 16) return makeRiffStub([stubChunk('fmt ', new Uint8Array(0))])
      seenFmt = true
      fmtSlice = { start: offset, end: next }
    } else if (id === 'data') {
      if (!seenFmt || seenData) return makeRiffStub([stubChunk('data', new Uint8Array(0))])
      seenData = true
      dataSlice = { start: offset, end: next, size }
    } else if (id === 'stpf') {
      if (seenStpf) {
        return makeRiffStub([
          stubChunk('fmt ', new Uint8Array(16)),
          stubChunk('data', new Uint8Array(4)),
          stubChunk('stpf', new Uint8Array(0)),
          stubChunk('stpf', new Uint8Array(0)),
        ])
      }
      if (size > limits.evidence || !seenData) {
        return makeRiffStub([stubChunk('stpf', new Uint8Array(0))])
      }
      seenStpf = true
      stpfSlice = { start: offset, end: next, size }
    } else {
      hasIgnoredChunk = true
    }
    offset = next
  }

  if (offset < file.size) {
    const junk = Array.from({ length: MAX_CHUNKS + 1 }, () => stubChunk('JUNK', new Uint8Array(0)))
    return makeRiffStub(junk)
  }
  if (!seenData || !fmtSlice || !dataSlice) {
    return makeRiffStub([stubChunk('fmt ', new Uint8Array([1, 0, 2, 0, 0x80, 0xbb, 0, 0, 0, 0xee, 2, 0, 4, 0, 16, 0]))])
  }
  if (dataSlice.size > MAX_STEREO_PCM || !hasIgnoredChunk) {
    return read(file, 'wav', signal)
  }
  const ranges = stpfSlice ? [fmtSlice, dataSlice, stpfSlice] : [fmtSlice, dataSlice]
  const total = 12 + ranges.reduce((sum, r) => sum + (r.end - r.start), 0)
  const out = new Uint8Array(new ArrayBuffer(total))
  const view = new DataView(out.buffer)
  out.set([0x52, 0x49, 0x46, 0x46], 0)
  view.setUint32(4, total - 8, true)
  out.set([0x57, 0x41, 0x56, 0x45], 8)
  const COPY_CHUNK = 256 * 1024
  let pos = 12
  for (const r of ranges) {
    for (let s = r.start; s < r.end; s += COPY_CHUNK) {
      signal.throwIfAborted()
      const e = Math.min(r.end, s + COPY_CHUNK)
      const bytes = new Uint8Array(await file.slice(s, e).arrayBuffer())
      out.set(bytes, pos)
      pos += bytes.byteLength
    }
  }
  return out
}

/** Read canonical stereo frame count from a RIFF WAV buffer without copying PCM. */
export function wavFrames(wav: Uint8Array): number {
  if (wav.length < 12 || ascii(wav, 0) !== 'RIFF' || ascii(wav, 8) !== 'WAVE') return 0
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  for (let p = 12, chunks = 0; p + 8 <= wav.length && chunks < MAX_CHUNKS; chunks++) {
    const size = view.getUint32(p + 4, true)
    const end = p + 8 + size
    if (end > wav.length) return 0
    if (ascii(wav, p) === 'data') return Math.floor(size / 4)
    p = end + (size & 1)
  }
  return 0
}

export function read(file: File, kind: Kind, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  assertFileBounds(file, kind, signal)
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

function int16ViewOrCopy(bytes: Uint8Array, byteOffset: number, byteLength: number, zeroCopy: boolean): Int16Array {
  const absOffset = bytes.byteOffset + byteOffset
  if (zeroCopy && (absOffset & 1) === 0 && (byteLength & 1) === 0) {
    return new Int16Array(bytes.buffer, absOffset, byteLength / 2)
  }
  return new Int16Array(bytes.slice(byteOffset, byteOffset + byteLength).buffer)
}

// Only read samples after the Rust verifier has checked chunk structure and bounds.
// This path is strictly for playback. No UI value contributes to a finding.
// Reuses the transferred WAV/backup buffers when aligned and compact to avoid duplicate allocations.
export function samples(wav: Uint8Array, backup: Uint8Array | undefined, withStems: boolean): AudioData | undefined {
  if (wav.length < 12 || ascii(wav, 0) !== 'RIFF' || ascii(wav, 8) !== 'WAVE') return
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  let masterOffset = 0
  let masterSize = 0
  let hasMaster = false
  let packet: Uint8Array | undefined = backup
  let embedded = false
  for (let p = 12, chunks = 0; p + 8 <= wav.length && chunks < MAX_CHUNKS; chunks++) {
    const size = view.getUint32(p + 4, true)
    const end = p + 8 + size
    if (end > wav.length) return
    if (ascii(wav, p) === 'data') {
      masterOffset = p + 8
      masterSize = size
      hasMaster = true
    }
    if (ascii(wav, p) === 'stpf') {
      packet = wav.subarray(p + 8, end)
      embedded = true
    }
    p = end + (size & 1)
  }
  if (!hasMaster) return
  const stems: Int16Array[] = []
  let stemBytes = 0
  const stemSlices: Array<{ offset: number; size: number }> = []
  if (packet && withStems) {
    const header = new DataView(packet.buffer, packet.byteOffset, packet.byteLength)
    let p = 10 + header.getUint32(6, true)
    for (let i = 0; i < 3; i++) {
      const size = header.getUint32(p, true)
      stemSlices.push({ offset: p + 4, size })
      stemBytes += size
      p += 4 + size
    }
  }
  const wavUseful = masterSize + (embedded ? stemBytes : 0)
  const reuseWav = wav.byteLength <= wavUseful * 1.25 + 65536
  const reusePacket = packet
    ? embedded
      ? reuseWav
      : packet.byteLength <= stemBytes * 1.25 + 65536
    : false
  const master = int16ViewOrCopy(wav, masterOffset, masterSize, reuseWav)
  if (packet && withStems) {
    for (const slice of stemSlices) {
      stems.push(int16ViewOrCopy(packet, slice.offset, slice.size, reusePacket))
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
