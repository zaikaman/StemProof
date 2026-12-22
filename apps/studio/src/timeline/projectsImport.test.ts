// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { getLimits } from '../audio/arrange'
import { fresh, importProject, exportProject, original, type Project } from './projects'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL
const originalClick = HTMLAnchorElement.prototype.click
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  Object.defineProperty(URL, 'createObjectURL', { value: originalCreate, configurable: true, writable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: originalRevoke, configurable: true, writable: true })
  HTMLAnchorElement.prototype.click = originalClick
})

function exportBlob(project: Project) {
  const blobs: Blob[] = []
  const downloads: string[] = []
  Object.defineProperty(URL, 'createObjectURL', {
    value: vi.fn((blob: Blob) => {
      blobs.push(blob)
      return 'blob:project'
    }),
    configurable: true,
    writable: true,
  })
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true, writable: true })
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    downloads.push(this.download)
  }
  vi.useFakeTimers()
  exportProject(project)
  vi.advanceTimersByTime(30000)
  vi.useRealTimers()
  return { blob: blobs[0]!, downloads }
}

function pack(header: unknown, pcm: Uint8Array[] = []) {
  const bytes = new TextEncoder().encode(JSON.stringify(header))
  const size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, bytes.length)
  return new Blob([size as unknown as BlobPart, bytes as unknown as BlobPart, ...(pcm as unknown as BlobPart[])])
}

async function fixtureProject(withListing = false): Promise<Project> {
  const catalog = JSON.parse(readFileSync('fixtures/arrangement-catalog.json', 'utf8')) as Array<Record<string, unknown>>
  const row = catalog[0]!
  const audio = readFileSync('fixtures/' + String(row.audio))
  const { importRecording } = await import('../audio/arrange')
  const rec = await importRecording(new File([audio], basename(String(row.audio))))
  const listing = withListing
    ? {
        ...row,
        id: [
          rec.id.slice(0, 8),
          rec.id.slice(8, 12),
          rec.id.slice(12, 16),
          rec.id.slice(16, 20),
          rec.id.slice(20, 32),
        ].join('-'),
        frames: rec.frames,
        channels: rec.channels,
        bpm: 120,
        musicalKey: 'D minor',
      }
    : undefined
  if (listing) (rec as unknown as { listing: unknown }).listing = listing
  const limits = getLimits()
  return {
    ...fresh(),
    name: '  Export mix  ',
    selected: 0,
    licensing: { client: 'Private', campaign: 'Campaign' },
    session: {
      sources: [rec],
      tracks: [{ gain: limits.unity, pan: 0, mute: false, label: 'Drums' }],
      clips: [{ source: 0, track: 0, start: 0, from: 0, to: Math.min(rec.frames, 24000), label: 'Clip', fadeIn: 100 }],
    },
  }
}

test('exports a standalone project and imports it again with recordings and licensing removed', async () => {
  const project = await fixtureProject()
  const { blob, downloads } = exportBlob(project)
  expect(downloads).toEqual(['Export mix.spmix'])
  expect(blob.size).toBeGreaterThan(4)
  const imported = await importProject(new File([blob], 'export.spmix'))
  expect(imported.name).toBe(project.name)
  expect(imported.licensing).toEqual({ client: '', campaign: '' })
  expect(imported.session.sources).toHaveLength(1)
  expect(imported.session.sources[0]!.id).toBe(project.session.sources[0]!.id)
  expect(imported.session.sources[0]!.pcm).toEqual(project.session.sources[0]!.pcm)
  expect(imported.session.tracks).toEqual(project.session.tracks)
  expect(imported.session.clips).toEqual(project.session.clips)
  expect(original(project.session.sources[0]!).type).toBe('audio/wav')
})

test('imports signed recordings while preserving their verified catalog listing', async () => {
  const project = await fixtureProject(true)
  const imported = await importProject(new File([exportBlob(project).blob], 'signed.spmix'))
  expect(imported.session.sources[0]!.listing?.title).toBe(project.session.sources[0]!.listing?.title)
})

test('rejects oversized, malformed and invalid project files', async () => {
  const limits = getLimits()
  await expect(importProject({ size: limits.bytes + 2 * 1024 * 1024 + 10 } as unknown as File))
    .rejects.toThrow('Invalid project')
  await expect(importProject(new File([new Uint8Array([0, 0, 0, 8, 1, 2, 3, 4, 5, 6, 7, 8])], 'bad.spmix')))
    .rejects.toThrow()
  await expect(importProject(new File([new Uint8Array([2, 0, 0, 0])], 'large-size.spmix')))
    .rejects.toThrow('Invalid project')

  const project = await fixtureProject()
  const { blob } = exportBlob(project)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const headerLength = new DataView(bytes.buffer).getUint32(0)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerLength)))
  const pcm = bytes.subarray(4 + headerLength)

  const withHeader = (change: (value: Record<string, any>) => void) => {
    const copy = structuredClone(header)
    change(copy)
    return pack(copy, [pcm])
  }
  await expect(importProject(new File([withHeader((value) => { value.format = 'other' })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.name = 'x'.repeat(600) })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.sources = [] })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.tracks = [] })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.tracks[0].gain = -1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.tracks[0].pan = 'x' })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.tracks[0].mute = 1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.tracks.push({ gain: 1, pan: 0, mute: false }) })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].label = 'x'.repeat(600) })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].source = 5 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].track = 5 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].fadeIn = -1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].fadeOut = -1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].fadeIn = 999999 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].start = -1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].from = -1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips[0].to = -1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.sources[0].channels = 3 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.sources[0].frames = -1 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.sources[0].name = 5 })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.clips = [] })], 'x'))).rejects.toThrow('Invalid project')
  await expect(importProject(new File([withHeader((value) => { value.session.sources[0].id = 'different' })], 'x'))).rejects.toThrow('Invalid project')

  // Duplicate source recordings are rejected.
  const duplicate = structuredClone(header)
  duplicate.session.sources.push({ ...duplicate.session.sources[0] })
  duplicate.session.clips.push({ ...duplicate.session.clips[0], source: 1, track: 0 })
  duplicate.session.tracks.push({ gain: limits.unity, pan: 0, mute: false })
  // Both clips on a track must share one source, so use two tracks for the duplicate check.
  duplicate.session.tracks = duplicate.session.tracks.slice(0, 2)
  duplicate.session.clips = [
    { ...duplicate.session.clips[0], source: 0, track: 0 },
    { ...duplicate.session.clips[0], source: 0, track: 1 },
  ]
  // Re-point the second clip at source 1 to satisfy per-track single-source rules.
  duplicate.session.clips[1].source = 1
  duplicate.session.clips[1].track = 1
  const duplicatePcm = new Uint8Array(pcm.length * 2)
  duplicatePcm.set(pcm, 0)
  duplicatePcm.set(pcm, pcm.length)
  await expect(importProject(new File([pack(duplicate, [duplicatePcm])], 'duplicate'))).rejects.toThrow('Invalid project')

  // Invalid listing signatures and metadata are rejected.
  const signed = await fixtureProject(true)
  const signedBlob = exportBlob(signed).blob
  const signedBytes = new Uint8Array(await signedBlob.arrayBuffer())
  const signedLen = new DataView(signedBytes.buffer).getUint32(0)
  const signedHeader = JSON.parse(new TextDecoder().decode(signedBytes.subarray(4, 4 + signedLen)))
  const signedPcm = signedBytes.subarray(4 + signedLen)
  const withListing = (change: (listing: Record<string, any>) => void) => {
    const copy = structuredClone(signedHeader)
    change(copy.session.sources[0].listing)
    return new File([pack(copy, [signedPcm])], 'listing')
  }
  await expect(importProject(withListing((listing) => { listing.genre = 'x'.repeat(600) }))).rejects.toThrow('Invalid project')
  await expect(importProject(withListing((listing) => { listing.musicalKey = 'x'.repeat(600) }))).rejects.toThrow('Invalid project')
  await expect(importProject(withListing((listing) => { listing.bpm = -1 }))).rejects.toThrow('Invalid project')
  await expect(importProject(withListing((listing) => { listing.id = 'bad' }))).rejects.toThrow('Invalid project')
  await expect(importProject(withListing((listing) => { listing.grantSignature = '0'.repeat(128) }))).rejects.toThrow('Invalid project')
  await expect(importProject(withListing((listing) => { listing.frames += 1 }))).rejects.toThrow('Invalid project')
})
