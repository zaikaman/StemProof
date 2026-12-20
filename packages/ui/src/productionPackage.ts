// Three bounded, uncompressed ZIP entries. Store PCM directly so a recipient
// can unpack the private pair with the operating system's archive tool.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
  return n
})

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]!) & 255]! ^ (crc >>> 8)
  return ~crc >>> 0
}

export function productionPackage(prefix: string, wav: Uint8Array, backup: Uint8Array) {
  const text = new TextEncoder()
  const base = prefix.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 100)
  const entries = [
    [base + '-master.wav', wav],
    [base + '-master.stpf', backup],
    [
      'README.txt',
      text.encode(
        [
          'StemProof private delivery ZIP',
          '',
          'Keep the listening WAV and private evidence backup (.stpf) together. The backup contains original recordings and agreements.',
          'Share the WAV alone for listening. Give the backup only to authorized recipients.',
          'Confirm the campaign brief and trusted verification settings through independent channels.',
          'Open the WAV, backup, brief, policy and validators in the offline verifier.',
          'Use this edition only if verification passes for the intended campaign and date.',
        ].join('\r\n'),
      ),
    ],
  ] as const
  const parts: BlobPart[] = []
  const directory: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  for (const [name, bytes] of entries) {
    const filename = text.encode(name)
    const local = new DataView(new ArrayBuffer(30 + filename.length))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(12, 33, true) // DOS epoch
    local.setUint32(14, crc32(bytes), true)
    local.setUint32(18, bytes.length, true)
    local.setUint32(22, bytes.length, true)
    local.setUint16(26, filename.length, true)
    new Uint8Array(local.buffer, 30).set(filename)
    const record = new Uint8Array(46 + filename.length)
    const header = new DataView(record.buffer)
    header.setUint32(0, 0x02014b50, true)
    header.setUint16(4, 20, true)
    record.set(new Uint8Array(local.buffer, 4, 26), 6)
    header.setUint32(42, offset, true)
    record.set(filename, 46)
    directory.push(record)
    parts.push(
      local.buffer,
      bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length)
        : bytes.slice(),
    )
    offset += local.byteLength + bytes.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(
    12,
    directory.reduce((n, item) => n + item.length, 0),
    true,
  )
  end.setUint32(16, offset, true)
  return new File([...parts, ...directory, end.buffer], base + '-private.zip', { type: 'application/zip' })
}
