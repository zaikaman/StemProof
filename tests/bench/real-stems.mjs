import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign as edSign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import * as wasm from '../../generated/stemproof.js'

const offline = process.argv.includes('--offline')
const skipBrowser = process.argv.includes('--skip-browser')
const workRoot = resolve('target/cc0-bench')
const rawDir = join(workRoot, 'raw')
const canonDir = join(workRoot, 'canonical')
const arrDir = join(workRoot, 'arrangements')
const editDir = join(workRoot, 'edits')
const batchDir = join(workRoot, 'batches')
const cliBin = resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof')
const wasmPath = resolve('generated/stemproof_bg.wasm')
const verifierHtml = resolve('dist/verifier.html')
const reportOut = resolve('dist/real-stems-benchmark.json')

const corpus = JSON.parse(readFileSync('tests/bench/cc0-corpus.json', 'utf8'))
const enc = (v) => Buffer.from(JSON.stringify(v))
const sha256 = (b) => createHash('sha256').update(b).digest()
const shaHex = (b) => sha256(b).toString('hex')
const shaFile = (p) => shaHex(readFileSync(p))

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015'
const TESTNET_NETWORK_ID = shaHex(Buffer.from(TESTNET_PASSPHRASE))
const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'
const VALID_FROM = '1798000000'
const VALID_UNTIL = '1810000000'
const USE_AT = '1798100000'

function crc16Xmodem(bytes) {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function base32Encode(bytes) {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

function encodeStrKey(versionByte, payload32) {
  const body = Buffer.alloc(35)
  body[0] = versionByte
  payload32.copy(body, 1)
  const crc = crc16Xmodem(body.subarray(0, 33))
  body.writeUInt16LE(crc, 33)
  return base32Encode(body)
}

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
function walletMessage(digestBuf, action) {
  return sha256(Buffer.from(`Stellar Signed Message:\nStemProof: ${action}\n${digestBuf.toString('hex')}`))
}

function deterministicKey(label) {
  const seed = sha256(Buffer.from('stemproof/cc0-bench/key/v1\0' + label))
  const priv = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  })
  const pubDer = createPublicKey(priv).export({ format: 'der', type: 'spki' })
  const pubRaw = pubDer.subarray(pubDer.length - 32)
  return {
    pubRaw,
    pubHex: pubRaw.toString('hex'),
    account: encodeStrKey(6 << 3, pubRaw),
    signHex: (msg) => edSign(null, msg, priv).toString('hex'),
  }
}

function encodeArrangementV2OrV3({ kind, frames, sources, tracks, clips }) {
  const hasFades = clips.some((c) => c.fadeIn > 0 || c.fadeOut > 0)
  const stride = hasFades ? 22 : 14
  const buf = Buffer.alloc(10 + 7 * tracks.length + stride * clips.length)
  buf[0] = hasFades ? 3 : 2
  buf[1] = kind
  buf.writeUInt32BE(frames, 2)
  buf[6] = sources
  buf[7] = tracks.length
  buf.writeUInt16BE(clips.length, 8)
  let pos = 10
  for (const t of tracks) {
    buf.writeUInt32BE(t.gain, pos)
    buf.writeInt16BE(t.pan, pos + 4)
    buf[pos + 6] = t.mute ? 1 : 0
    pos += 7
  }
  for (const c of clips) {
    buf[pos] = c.source
    buf[pos + 1] = c.track
    buf.writeUInt32BE(c.from, pos + 2)
    buf.writeUInt32BE(c.to, pos + 6)
    buf.writeUInt32BE(c.start, pos + 10)
    if (hasFades) {
      buf.writeUInt32BE(c.fadeIn ?? 0, pos + 14)
      buf.writeUInt32BE(c.fadeOut ?? 0, pos + 18)
    }
    pos += stride
  }
  return buf
}

function stats(values) {
  if (!values.length) return { count: 0, min: 0, median: 0, p95: 0, max: 0, mean: 0, total: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]
  const total = sorted.reduce((s, v) => s + v, 0)
  return {
    count: sorted.length,
    min: round2(sorted[0]),
    median: round2(median),
    p95: round2(p95),
    max: round2(sorted[sorted.length - 1]),
    mean: round2(total / sorted.length),
    total: round2(total),
  }
}

const round2 = (n) => Math.round(n * 100) / 100

function pcmRange(wav) {
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  let off = 12
  while (off + 8 <= wav.length) {
    const id = wav.toString('ascii', off, off + 4)
    const size = wav.readUInt32LE(off + 4)
    const bodyStart = off + 8
    const bodyEnd = bodyStart + size
    if (id === 'data') {
      return { start: bodyStart, end: bodyEnd, size }
    }
    off = bodyEnd + (size % 2)
  }
  throw Error('Missing data chunk')
}

function pcmMetrics(baseWav, editedWav) {
  let bRange, eRange
  try {
    bRange = pcmRange(baseWav)
    eRange = pcmRange(editedWav)
  } catch {
    return { comparable: false, pcmIdentical: false }
  }
  const bPcm = baseWav.subarray(bRange.start, bRange.end)
  const ePcm = editedWav.subarray(eRange.start, eRange.end)
  const identical = bPcm.equals(ePcm)
  const minSamples = Math.floor(Math.min(bPcm.length, ePcm.length) / 2)
  let changedSamples = Math.abs(bPcm.length - ePcm.length) / 2
  let maxAbsDiff = 0
  let sumSqDiff = 0
  for (let i = 0; i < minSamples; i++) {
    const d = ePcm.readInt16LE(i * 2) - bPcm.readInt16LE(i * 2)
    if (d !== 0) {
      changedSamples++
      const ad = Math.abs(d)
      if (ad > maxAbsDiff) maxAbsDiff = ad
      sumSqDiff += d * d
    }
  }
  const rmsDiff = minSamples ? Math.sqrt(sumSqDiff / minSamples) : 0
  return {
    comparable: true,
    pcmIdentical: identical,
    baseFrames: bPcm.length / 4,
    editedFrames: ePcm.length / 4,
    changedSamples,
    maxAbsDiff,
    rmsDiff: round2(rmsDiff),
  }
}

function flipPcmLsb(wav, frameIndex, channel) {
  const out = Buffer.from(wav)
  const { start, end } = pcmRange(out)
  const offset = start + frameIndex * 4 + channel * 2
  assert(offset + 2 <= end, 'Sample offset out of range')
  out[offset] ^= 1
  return out
}

function trimPcmFrames(wav, headFrames, tailFrames) {
  const { start, end } = pcmRange(wav)
  const totalFrames = (end - start) / 4
  assert(headFrames + tailFrames < totalFrames)
  const newPcm = wav.subarray(start + headFrames * 4, end - tailFrames * 4)
  const out = Buffer.alloc(44 + newPcm.length)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + newPcm.length, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(48000, 24)
  out.writeUInt32LE(192000, 28)
  out.writeUInt16LE(4, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(newPcm.length, 40)
  newPcm.copy(out, 44)
  return out
}

function runFfmpeg(args) {
  const res = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    encoding: 'utf8',
    windowsHide: true,
  })
  if (res.status !== 0) throw Error(`ffmpeg failed (${args.join(' ')}): ${res.stderr}`)
}

function probeAudio(file) {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_name,sample_rate,channels,bits_per_raw_sample,bits_per_sample,duration,nb_samples',
    '-of', 'json', file,
  ], { encoding: 'utf8', windowsHide: true })
  const s = JSON.parse(out).streams[0]
  return {
    codec: s.codec_name,
    sampleRate: Number(s.sample_rate),
    channels: Number(s.channels),
    bits: Number(s.bits_per_raw_sample || s.bits_per_sample || 0),
    durationSec: Number(Number(s.duration).toFixed(6)),
    nbSamples: s.nb_samples ? Number(s.nb_samples) : null,
  }
}

function extractErrorCode(fn) {
  try {
    fn()
    return null
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
      const code = err.code
      if (typeof err.free === 'function') err.free()
      return code
    }
    return err instanceof Error ? err.message : String(err)
  }
}

function checkStatus(report, name) {
  const rows = report.findings.filter((f) => f.check === name)
  if (!rows.length) return 'absent'
  if (rows.some((f) => f.status === 'fail')) return 'fail'
  if (rows.every((f) => f.status === 'pass')) return 'pass'
  return 'unknown'
}

function summarizeReport(report) {
  return {
    schema: report.schema,
    overall: report.overall,
    checks: {
      structure: checkStatus(report, 'structure'),
      audio: checkStatus(report, 'audio'),
      recognition: checkStatus(report, 'recognition'),
      signatures: checkStatus(report, 'signatures'),
      scope: checkStatus(report, 'scope'),
      settlement: checkStatus(report, 'settlement'),
      edition: checkStatus(report, 'edition'),
    },
    reasons: [...new Set(report.findings.filter((f) => f.status !== 'pass').map((f) => f.reason))].sort(),
  }
}

function runPair({ label, wavPath, wavBytes, backupPath, backupBytes, briefPath, briefBytes, policyPath, policyBytes, validatorsPath, validatorsBytes, expectOverall, expectChecks, expectReason }) {
  const cliArgs = ['verify', wavPath, '--json']
  if (backupPath) cliArgs.push('--backup', backupPath)
  if (briefPath) cliArgs.push('--brief', briefPath)
  if (policyPath && validatorsPath) cliArgs.push('--policy', policyPath, '--validators', validatorsPath)

  const cliStart = performance.now()
  const cliRes = spawnSync(cliBin, cliArgs, { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
  const cliMs = performance.now() - cliStart
  if (cliRes.error) throw cliRes.error
  if (cliRes.status === 3 || !cliRes.stdout.trim()) {
    throw Error(`CLI usage/IO error on ${label}: exit ${cliRes.status} stderr=${cliRes.stderr}`)
  }
  const cliReport = JSON.parse(cliRes.stdout)
  const expectedExit = { pass: 0, fail: 1, unknown: 2 }[cliReport.overall]
  assert.equal(cliRes.status, expectedExit, `CLI exit mismatch on ${label}`)

  const wasmStart = performance.now()
  const wasmRaw = wasm.review(
    wavBytes,
    backupBytes ?? undefined,
    briefBytes ?? new Uint8Array(),
    policyBytes ?? new Uint8Array(),
    validatorsBytes ?? new Uint8Array(),
  )
  const wasmMs = performance.now() - wasmStart
  const wasmReport = JSON.parse(wasmRaw).report

  assert.deepStrictEqual(wasmReport, cliReport, `CLI/WASM parity mismatch on ${label}`)
  const summary = summarizeReport(cliReport)
  assert.equal(summary.overall, expectOverall, `Unexpected overall for ${label}: got ${summary.overall} (${summary.reasons.join(',')})`)
  if (expectChecks) {
    for (const [k, v] of Object.entries(expectChecks)) {
      assert.equal(summary.checks[k], v, `Unexpected check ${k} for ${label}: got ${summary.checks[k]} (reasons=${summary.reasons.join(',')})`)
    }
  }
  if (expectReason) {
    assert(
      cliReport.findings.some((f) => f.reason === expectReason),
      `Missing reason ${expectReason} for ${label}: got ${summary.reasons.join(',')}`,
    )
  }
  return {
    cliExit: cliRes.status,
    cliMs: round2(cliMs),
    wasmMs: round2(wasmMs),
    parity: true,
    ...summary,
  }
}

function makeEdits(baseWav, baseDir, durationSec) {
  mkdirSync(baseDir, { recursive: true })
  const save = (name, buf) => {
    const p = join(baseDir, name)
    writeFileSync(p, buf)
    return { path: p, bytes: buf }
  }
  const { start, end } = pcmRange(baseWav)
  const totalFrames = (end - start) / 4
  const midFrame = Math.floor(totalFrames / 2)
  const lastFrame = totalFrames - 1

  const out = {}
  out.unmodified = { kind: 'baseline', path: join(baseDir, 'unmodified.wav'), bytes: baseWav }
  writeFileSync(out.unmodified.path, baseWav)

  for (const [name, filter] of [
    ['gain_plus_0_5db', 'volume=0.5dB'],
    ['gain_minus_1db', 'volume=-1dB'],
    ['gain_plus_6db', 'volume=6dB'],
  ]) {
    const p = join(baseDir, name + '.wav')
    runFfmpeg(['-i', out.unmodified.path, '-af', filter, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-map_metadata', '-1', p])
    out[name] = { kind: 'gain', path: p, bytes: readFileSync(p) }
  }

  out.trim_head_1_frame = { kind: 'trim', ...save('trim_head_1_frame.wav', trimPcmFrames(baseWav, 1, 0)) }
  out.trim_tail_1_frame = { kind: 'trim', ...save('trim_tail_1_frame.wav', trimPcmFrames(baseWav, 0, 1)) }

  const trim10ms = join(baseDir, 'trim_head_10ms.wav')
  runFfmpeg(['-ss', '0.010', '-i', out.unmodified.path, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-map_metadata', '-1', trim10ms])
  out.trim_head_10ms = { kind: 'trim', path: trim10ms, bytes: readFileSync(trim10ms) }

  const trim100ms = join(baseDir, 'trim_tail_100ms.wav')
  runFfmpeg(['-i', out.unmodified.path, '-t', (durationSec - 0.1).toFixed(3), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-map_metadata', '-1', trim100ms])
  out.trim_tail_100ms = { kind: 'trim', path: trim100ms, bytes: readFileSync(trim100ms) }

  const flacRaw = join(baseDir, 'reencode.flac')
  const flacWav = join(baseDir, 'reencode_flac_wav.wav')
  runFfmpeg(['-i', out.unmodified.path, '-c:a', 'flac', '-compression_level', '5', flacRaw])
  runFfmpeg(['-i', flacRaw, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-map_metadata', '-1', flacWav])
  out.reencode_flac_wav = { kind: 'reencode-lossless', path: flacWav, bytes: readFileSync(flacWav) }
  out.reencode_flac_raw = { kind: 'reencode-raw', path: flacRaw, bytes: readFileSync(flacRaw) }

  const mp3Raw = join(baseDir, 'reencode.mp3')
  const mp3Wav = join(baseDir, 'reencode_mp3_320_wav.wav')
  runFfmpeg(['-i', out.unmodified.path, '-c:a', 'libmp3lame', '-b:a', '320k', mp3Raw])
  runFfmpeg(['-i', mp3Raw, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-map_metadata', '-1', mp3Wav])
  out.reencode_mp3_320_wav = { kind: 'reencode-lossy', path: mp3Wav, bytes: readFileSync(mp3Wav) }
  out.reencode_mp3_raw = { kind: 'reencode-raw', path: mp3Raw, bytes: readFileSync(mp3Raw) }

  const opusRaw = join(baseDir, 'reencode.ogg')
  const opusWav = join(baseDir, 'reencode_opus_192_wav.wav')
  runFfmpeg(['-i', out.unmodified.path, '-c:a', 'libopus', '-b:a', '192k', opusRaw])
  runFfmpeg(['-i', opusRaw, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-map_metadata', '-1', opusWav])
  out.reencode_opus_192_wav = { kind: 'reencode-lossy', path: opusWav, bytes: readFileSync(opusWav) }

  const aacRaw = join(baseDir, 'reencode.m4a')
  const aacWav = join(baseDir, 'reencode_aac_256_wav.wav')
  runFfmpeg(['-i', out.unmodified.path, '-c:a', 'aac', '-b:a', '256k', aacRaw])
  runFfmpeg(['-i', aacRaw, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-map_metadata', '-1', aacWav])
  out.reencode_aac_256_wav = { kind: 'reencode-lossy', path: aacWav, bytes: readFileSync(aacWav) }

  out.sample_flip_head_lsb = { kind: 'sample-flip', ...save('sample_flip_head_lsb.wav', flipPcmLsb(baseWav, 0, 0)) }
  out.sample_flip_mid_lsb = { kind: 'sample-flip', ...save('sample_flip_mid_lsb.wav', flipPcmLsb(baseWav, midFrame, 0)) }
  out.sample_flip_tail_lsb = { kind: 'sample-flip', ...save('sample_flip_tail_lsb.wav', flipPcmLsb(baseWav, lastFrame, 1)) }

  for (const [k, v] of Object.entries(out)) {
    v.sha256 = shaHex(v.bytes)
    v.sizeBytes = v.bytes.length
    if (!k.endsWith('_raw')) {
      v.audioDiff = pcmMetrics(baseWav, v.bytes)
    }
  }
  return out
}

function buildCc0Arrangement(def, stemMap) {
  const dir = join(arrDir, def.id)
  mkdirSync(dir, { recursive: true })
  const stems = def.stems.map((id) => stemMap.get(id))
  const lens = stems.map((s) => s.canonical[def.channels].frames)
  const F = def.masterFrames

  let recipeSpec
  if (def.id === 'cc0-electronic') {
    const clip = (source, track, from, to, start, fadeIn = 0, fadeOut = 0) => ({ source, track, from, to, start, fadeIn, fadeOut })
    const bLen = lens[1]
    const tLen = lens[2]
    recipeSpec = {
      kind: 1,
      frames: F,
      sources: 3,
      tracks: [
        { gain: 36045, pan: 0, mute: false },
        { gain: 32768, pan: 0, mute: false },
        { gain: 29491, pan: -1500, mute: false },
      ],
      clips: [
        clip(0, 0, 0, Math.min(lens[0], F), 0, 12000, 24000),
        clip(1, 1, 0, Math.min(bLen, F), 0),
        clip(1, 1, 0, Math.min(bLen, F - 276000), 276000),
        clip(2, 2, 0, Math.min(tLen, F), 0),
        clip(2, 2, 0, Math.min(tLen, F - 220800), 220800),
      ],
    }
  } else if (def.id === 'cc0-breakbeat') {
    const [dLen, bLen, gLen] = lens
    recipeSpec = {
      kind: 1,
      frames: F,
      sources: 3,
      tracks: [
        { gain: 32768, pan: 0, mute: false },
        { gain: 26214, pan: 0, mute: false },
        { gain: 32768, pan: 0, mute: false },
      ],
      clips: [
        { source: 0, track: 0, from: 0, to: Math.min(dLen, F), start: 0 },
        { source: 0, track: 0, from: 0, to: Math.min(dLen, F - 329142), start: 329142 },
        { source: 1, track: 1, from: 0, to: Math.min(bLen, 153600), start: 0 },
        { source: 1, track: 1, from: 0, to: Math.min(bLen, 153600), start: 153600 },
        { source: 1, track: 1, from: 0, to: Math.min(bLen, F - 307200), start: 307200 },
        { source: 2, track: 2, from: 0, to: Math.min(gLen, F), start: 0 },
      ],
    }
  } else if (def.id === 'cc0-groove') {
    const [dLen, cLen, pLen] = lens
    recipeSpec = {
      kind: 1,
      frames: F,
      sources: 3,
      tracks: [
        { gain: 32768, pan: 0, mute: false },
        { gain: 26214, pan: 0, mute: false },
        { gain: 36045, pan: 2000, mute: false },
      ],
      clips: [
        { source: 0, track: 0, from: 0, to: Math.min(dLen, 91200), start: 0 },
        { source: 0, track: 0, from: 0, to: Math.min(dLen, 91200), start: 91200 },
        { source: 0, track: 0, from: 0, to: Math.min(dLen, 91200), start: 182400 },
        { source: 0, track: 0, from: 0, to: Math.min(dLen, F - 273600), start: 273600 },
        { source: 1, track: 1, from: 0, to: Math.min(cLen, F), start: 0 },
        { source: 1, track: 1, from: 0, to: Math.min(cLen, F - 311000), start: 311000 },
        { source: 2, track: 2, from: 0, to: Math.min(pLen, 134000), start: 24000 },
        { source: 2, track: 2, from: 0, to: Math.min(pLen, 134000), start: 216000 },
      ],
    }
  } else if (def.id === 'cc0-acoustic') {
    const [bdLen, snLen, pnLen] = lens
    recipeSpec = {
      kind: 1,
      frames: F,
      sources: 3,
      tracks: [
        { gain: 32768, pan: 0, mute: false },
        { gain: 29491, pan: -1000, mute: false },
        { gain: 36045, pan: 0, mute: false },
      ],
      clips: [
        { source: 0, track: 0, from: 0, to: Math.min(bdLen, 288000), start: 0 },
        { source: 0, track: 0, from: 0, to: Math.min(bdLen, 288000), start: 288000 },
        { source: 1, track: 1, from: 0, to: Math.min(snLen, 57000), start: 96000 },
        { source: 1, track: 1, from: 0, to: Math.min(snLen, 57000), start: 192000 },
        { source: 1, track: 1, from: 0, to: Math.min(snLen, 57000), start: 384000 },
        { source: 1, track: 1, from: 0, to: Math.min(snLen, 57000), start: 480000 },
        { source: 2, track: 2, from: 0, to: Math.min(pnLen, F), start: 0 },
      ],
    }
  } else {
    throw Error('Unknown arrangement ' + def.id)
  }

  const recipe = encodeArrangementV2OrV3(recipeSpec)
  assert.equal(recipe[0], def.recipeVersion, `Unexpected recipe version for ${def.id}`)
  const parts = stems.map((s) => {
    const c = s.canonical[def.channels]
    const hdr = Buffer.alloc(5)
    hdr[0] = def.channels
    hdr.writeUInt32LE(c.pcm.length, 1)
    return Buffer.concat([hdr, c.pcm])
  })
  const packed = Buffer.concat([Buffer.from([parts.length]), ...parts])

  const wasmRenderStart = performance.now()
  const masterWav = Buffer.from(wasm.renderArrangement(recipe, packed))
  const wasmRenderMs = round2(performance.now() - wasmRenderStart)

  const recipePath = join(dir, 'recipe.bin')
  const sourcesPath = join(dir, 'sources.bin')
  const cliMasterPath = join(dir, 'master-cli.wav')
  writeFileSync(recipePath, recipe)
  writeFileSync(sourcesPath, packed)
  const cliRenderStart = performance.now()
  execFileSync(cliBin, ['arrange', recipePath, '--sources', sourcesPath, '--out', cliMasterPath], { windowsHide: true })
  const cliRenderMs = round2(performance.now() - cliRenderStart)
  const cliMasterWav = readFileSync(cliMasterPath)
  assert(masterWav.equals(cliMasterWav), `Native/WASM renderArrangement mismatch on ${def.id}`)
  rmSync(cliMasterPath)

  const masterRange = pcmRange(masterWav)
  const masterInfo = JSON.parse(wasm.importRecording(masterWav))
  const masterPath = join(dir, 'master.wav')
  writeFileSync(masterPath, masterWav)

  const checkout = encodeStrKey(2 << 3, sha256(Buffer.from('stemproof/cc0-bench/checkout')))
  const editor = deterministicKey(`editor:${def.id}`)
  const campaignId = shaHex(Buffer.from(`stemproof/cc0-bench/campaign:${def.id}`))
  const otherCampaignId = shaHex(Buffer.from(`stemproof/cc0-bench/campaign-other:${def.id}`))
  const recipientId = shaHex(Buffer.from(`stemproof/cc0-bench/recipient:${def.id}`))
  const otherRecipientId = shaHex(Buffer.from(`stemproof/cc0-bench/recipient-other:${def.id}`))
  const orderId = shaHex(Buffer.from(`stemproof/cc0-bench/order:${def.id}`))
  const txHash = shaHex(Buffer.from(`stemproof/cc0-bench/unsettled-tx:${def.id}`))
  const allowedFlags = 895
  const grantedFlags = 895

  const privateTerms = stems.map((s, slot) => ({
    salt: shaHex(Buffer.from(`stemproof/cc0-bench/salt:${def.id}:${slot}`)),
    campaignId,
    recipientId,
    editor: editor.pubHex,
    useCode: 1,
    validFrom: VALID_FROM,
    validUntil: VALID_UNTIL,
    flags: grantedFlags,
    initialRecipe: null,
    agreement: `Local CC0-1.0 offline benchmark grant for ${s.meta.id} (${s.meta.license}; ${s.meta.attribution}). Ephemeral test key; not a Stellar Testnet or Mainnet settlement.`,
  }))

  const items = stems.map((s, slot) => {
    const artist = deterministicKey(`musician:${def.id}:${slot}`)
    const agreementDigest = Buffer.from(wasm.agreementDigest(privateTerms[slot].agreement)).toString('hex')
    const terms = Buffer.from(wasm.licenseTermsDigest(enc(privateTerms[slot]))).toString('hex')
    const grantInput = {
      networkId: TESTNET_NETWORK_ID,
      checkout,
      nativeSac: NATIVE_SAC,
      musician: artist.pubHex,
      payee: artist.account,
      source: s.canonical[def.channels].digest,
      minPrice: '1000000',
      allowedFlags,
      useCode: 1,
      validFrom: VALID_FROM,
      validUntil: VALID_UNTIL,
      agreementDigest,
    }
    const grantDigest = Buffer.from(wasm.licenseGrantDigest(enc(grantInput)))
    const { networkId: _n, checkout: _c, nativeSac: _s, ...itemFields } = grantInput
    return {
      ...itemFields,
      slot,
      grantSignature: artist.signHex(walletMessage(grantDigest, 'publish stem')),
      price: '1000000',
      grantedFlags,
      terms,
    }
  })

  const unsignedManifest = {
    schema: 'stemproof/manifest/3',
    purchase: {
      networkId: TESTNET_NETWORK_ID,
      checkout,
      nativeSac: NATIVE_SAC,
      payer: editor.account,
      orderId,
      items,
    },
    privateTerms,
    edition: {
      transactionHash: txHash,
      editor: editor.pubHex,
      recipe: recipe.toString('hex'),
      masterDigest: masterInfo.digest,
      signature: '00'.repeat(64),
    },
  }
  const editionDigest = Buffer.from(wasm.arrangementEditionDigest(enc(unsignedManifest)))
  unsignedManifest.edition.signature = editor.signHex(editionDigest)
  const manifestBytes = enc(unsignedManifest)
  // Non-empty placeholder object keeps Sidecar::decode executing audio, signature,
  // scope, and edition checks while honestly reporting settlement as unverified.
  const unsettledProof = Buffer.from('{}')
  const sidecar = Buffer.from(wasm.arrangementSidecar(manifestBytes, packed, unsettledProof))
  const sidecarPath = join(dir, 'master.stpf')
  writeFileSync(sidecarPath, sidecar)

  const brief = {
    schema: 'stemproof/brief/1',
    campaignId,
    recipientId,
    label: `CC0 benchmark ${def.id}`,
    useCode: 1,
    useAt: USE_AT,
  }
  const editionBrief = {
    ...brief,
    schema: 'stemproof/brief/2',
    editions: [{
      label: `${def.id} master`,
      editionDigest: editionDigest.toString('hex'),
      frames: F,
      approval: 'approved',
    }],
  }
  const wrongEditionDurBrief = {
    ...brief,
    schema: 'stemproof/brief/2',
    editions: [{
      label: `${def.id} master`,
      editionDigest: editionDigest.toString('hex'),
      frames: F - 1,
      approval: 'approved',
    }],
  }
  const wrongCampaignBrief = { ...brief, campaignId: otherCampaignId }
  const wrongRecipientBrief = { ...brief, recipientId: otherRecipientId }
  const writeJson = (name, obj) => {
    const p = join(dir, name)
    const b = enc(obj)
    writeFileSync(p, b)
    return { path: p, bytes: b }
  }

  return {
    def,
    dir,
    manifest: unsignedManifest,
    packed,
    unsettledProof,
    recipeBytes: recipe.length,
    masterWav,
    masterPath,
    masterBytes: masterWav.length,
    masterPcmBytes: masterRange.size,
    masterFrames: F,
    durationSec: F / 48000,
    masterSha256: shaHex(masterWav),
    masterDigest: masterInfo.digest,
    editionDigest: editionDigest.toString('hex'),
    sidecar,
    sidecarPath,
    sidecarBytes: sidecar.length,
    wasmRenderMs,
    cliRenderMs,
    brief: writeJson('brief.json', brief),
    editionBrief: writeJson('brief-edition.json', editionBrief),
    wrongEditionDurBrief: writeJson('brief-edition-bad-len.json', wrongEditionDurBrief),
    wrongCampaignBrief: writeJson('brief-wrong-campaign.json', wrongCampaignBrief),
    wrongRecipientBrief: writeJson('brief-wrong-recipient.json', wrongRecipientBrief),
  }
}

function buildTamperedSidecar(arr, name, mutate) {
  const manifest = structuredClone(arr.manifest)
  const packed = Buffer.from(arr.packed)
  const proof = Buffer.from(arr.unsettledProof)
  mutate({ manifest, packed })
  const mBytes = enc(manifest)
  const buf = Buffer.concat([
    Buffer.from('STPF\x02'),
    uint32le(mBytes.length),
    mBytes,
    packed,
    uint32le(proof.length),
    proof,
  ])
  const p = join(arr.dir, name)
  writeFileSync(p, buf)
  return { path: p, bytes: buf }
}

function uint32le(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

function flipHex(hex) {
  return (hex.startsWith('0') ? '1' : '0') + hex.slice(1)
}

async function measurePeakWorkingSetMiB(cdp) {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  const ids = processInfo.filter((p) => p.type === 'renderer').map((p) => p.id)
  if (!ids.length || process.platform !== 'win32') return null
  const sum = execFileSync('pwsh', [
    '-NoProfile', '-Command',
    `(Get-Process -Id ${ids.join(',')} | Measure-Object PeakWorkingSet64 -Sum).Sum`,
  ], { encoding: 'utf8', windowsHide: true })
  const mib = Number(sum) / 2 ** 20
  return Number.isFinite(mib) && mib > 0 ? Math.round(mib * 10) / 10 : null
}

async function runBrowserBatch(label, dir, filesToLoad, trustPaths, expectCounts) {
  const browser = await chromium.launch()
  const cdp = await browser.newBrowserCDPSession()
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: true })
  const httpRequests = []
  let webSockets = 0
  await context.routeWebSocket(/.*/, (socket) => {
    webSockets++
    return socket.close()
  })
  await context.route(/^https?:/, (route) => {
    httpRequests.push(route.request().url())
    return route.abort()
  })
  try {
    const page = await context.newPage()
    await page.goto(pathToFileURL(verifierHtml).href + '#verify')
    await page.getByTestId('brief').waitFor({ state: 'attached' })
    await page.getByTestId('brief').setInputFiles(trustPaths.brief)
    await page.getByTestId('policy').setInputFiles(trustPaths.policy)
    await page.getByTestId('validators').setInputFiles(trustPaths.validators)
    await page.locator('details.batch-check > summary').click()
    const fileInput = page.locator('details.batch-check input[type="file"][accept=".wav,.flac,.stpf"]')
    const start = performance.now()
    await fileInput.setInputFiles(filesToLoad)
    const statusText = `${expectCounts.total} of ${expectCounts.total} checked`
    await page.locator('.batch-status').filter({ hasText: statusText }).waitFor({ timeout: 120_000 })
    const wallMs = round2(performance.now() - start)
    const finalStatus = (await page.locator('.batch-status').textContent())?.trim()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export combined report (JSON)' }).click(),
    ])
    const exportPath = join(dir, 'stemproof-batch.json')
    await download.saveAs(exportPath)
    const exported = JSON.parse(readFileSync(exportPath, 'utf8'))
    const peakMiB = await measurePeakWorkingSetMiB(cdp)
    assert.equal(httpRequests.length, 0, `Unexpected HTTP requests in ${label}`)
    assert.equal(webSockets, 0, `Unexpected WebSocket in ${label}`)
    const counts = {
      total: exported.total,
      pass: exported.results.filter((r) => r.report?.overall === 'pass').length,
      fail: exported.results.filter((r) => r.report?.overall === 'fail').length,
      unknown: exported.results.filter((r) => !r.report || r.report.overall === 'unknown').length,
      eligible: exported.eligible,
      deliverable: exported.deliverable,
    }
    const checkTotals = {}
    for (const check of ['structure', 'audio', 'signatures', 'scope', 'settlement', 'edition']) {
      checkTotals[check] = {
        pass: exported.results.filter((r) => r.report && checkStatus(r.report, check) === 'pass').length,
        fail: exported.results.filter((r) => r.report && checkStatus(r.report, check) === 'fail').length,
        unknown: exported.results.filter((r) => r.report && checkStatus(r.report, check) === 'unknown').length,
      }
    }
    const wavFiles = filesToLoad.filter((p) => /\.wav$/i.test(p))
    const totalWavBytes = wavFiles.reduce((s, p) => s + statSync(p).size, 0)
    const totalAllBytes = filesToLoad.reduce((s, p) => s + statSync(p).size, 0)
    assert.equal(counts.total, expectCounts.total, `${label} total mismatch`)
    assert.equal(counts.pass, expectCounts.pass, `${label} pass mismatch: ${JSON.stringify(counts)}`)
    assert.equal(counts.fail, expectCounts.fail, `${label} fail mismatch: ${JSON.stringify(counts)}`)
    assert.equal(counts.unknown, expectCounts.unknown, `${label} unknown mismatch: ${JSON.stringify(counts)}`)
    return {
      label,
      wavCount: wavFiles.length,
      uploadedFileCount: filesToLoad.length,
      totalWavMiB: round2(totalWavBytes / 2 ** 20),
      totalInputMiB: round2(totalAllBytes / 2 ** 20),
      wallMs,
      filesPerSec: round2(wavFiles.length / (wallMs / 1000)),
      wavMiBPerSec: round2((totalWavBytes / 2 ** 20) / (wallMs / 1000)),
      inputMiBPerSec: round2((totalAllBytes / 2 ** 20) / (wallMs / 1000)),
      rendererPeakMiB: peakMiB,
      httpRequests: httpRequests.length,
      webSockets,
      statusText: finalStatus,
      counts,
      checkTotals,
    }
  } finally {
    await browser.close()
  }
}

async function main() {
  mkdirSync(rawDir, { recursive: true })
  mkdirSync(canonDir, { recursive: true })
  mkdirSync(arrDir, { recursive: true })
  mkdirSync(editDir, { recursive: true })
  mkdirSync(batchDir, { recursive: true })

  wasm.initSync({ module: readFileSync(wasmPath) })
  const ffmpegVersion = execFileSync('ffmpeg', ['-version'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0]
  const startedAt = new Date().toISOString()

  // Stage 0: Fetch / verify pinned CC0 corpus
  console.log('Stage 0: Verifying 12 pinned third-party CC0 recordings...')
  const stemMap = new Map()
  const intakeRows = []
  for (const rec of corpus.recordings) {
    const dest = join(rawDir, rec.localName)
    if (!existsSync(dest)) {
      if (offline) throw Error(`Missing cached raw file ${dest} in --offline mode`)
      const res = await fetch(rec.rawUrl, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw Error(`HTTP ${res.status} fetching ${rec.rawUrl}`)
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()))
    }
    const rawBytes = readFileSync(dest)
    const actualSha = shaHex(rawBytes)
    assert.equal(rawBytes.length, rec.expectedBytes, `Byte length mismatch for ${rec.id}`)
    assert.equal(actualSha, rec.expectedSha256, `SHA-256 mismatch for ${rec.id}`)
    const probe = probeAudio(dest)
    const importMonoError = extractErrorCode(() => wasm.importMono(rawBytes))
    const importRecordingError = extractErrorCode(() => wasm.importRecording(rawBytes))

    const canonical = {}
    for (const ch of [1, 2]) {
      const wavPath = join(canonDir, `${rec.id}-${ch}ch-48k.wav`)
      runFfmpeg([
        '-i', dest, '-ar', '48000', '-ac', String(ch),
        '-c:a', 'pcm_s16le', '-map_metadata', '-1', wavPath,
      ])
      const wavBytes = readFileSync(wavPath)
      const info = JSON.parse(wasm.importRecording(wavBytes))
      const pcm = wavBytes.subarray(info.offset, info.offset + info.frames * ch * 2)
      let peak = 0
      for (let i = 0; i < pcm.length; i += 2) {
        const v = Math.abs(pcm.readInt16LE(i))
        if (v > peak) peak = v
      }
      canonical[ch] = {
        path: wavPath,
        bytes: wavBytes.length,
        sha256: shaHex(wavBytes),
        frames: info.frames,
        channels: info.channels,
        digest: info.digest,
        durationSec: round2(info.frames / 48000),
        peakAbsInt16: peak,
        pcm,
      }
    }
    stemMap.set(rec.id, { meta: rec, rawPath: dest, probe, canonical })
    intakeRows.push({
      id: rec.id,
      role: rec.role,
      repo: rec.repo,
      commit: rec.commit,
      license: rec.license,
      attribution: rec.attribution,
      sourceUrl: rec.sourceUrl,
      rawBytes: rawBytes.length,
      rawSha256: actualSha,
      nativeFormat: probe,
      rawImportMonoError: importMonoError,
      rawImportRecordingError: importRecordingError,
      canonicalMono48k: {
        frames: canonical[1].frames,
        durationSec: canonical[1].durationSec,
        peakAbsInt16: canonical[1].peakAbsInt16,
        wavBytes: canonical[1].bytes,
        wavSha256: canonical[1].sha256,
        digest: canonical[1].digest,
      },
      canonicalStereo48k: {
        frames: canonical[2].frames,
        durationSec: canonical[2].durationSec,
        peakAbsInt16: canonical[2].peakAbsInt16,
        wavBytes: canonical[2].bytes,
        wavSha256: canonical[2].sha256,
        digest: canonical[2].digest,
      },
    })
  }

  // Stage 1 & 2: Build 4 real CC0 multitrack arrangements and run 26-case matrix on each
  console.log('Stage 1-2: Rendering 4 CC0 arrangements and running 104-row CLI/WASM matrix...')
  const arrangements = []
  const cc0Matrix = []
  const cc0WarmCheck = { cliMs: [], wasmMs: [] }

  for (const def of corpus.arrangements) {
    const arr = buildCc0Arrangement(def, stemMap)
    arrangements.push({
      id: def.id,
      label: def.label,
      channels: def.channels,
      recipeVersion: def.recipeVersion,
      recipeBytes: arr.recipeBytes,
      stems: def.stems,
      masterFrames: arr.masterFrames,
      durationSec: arr.durationSec,
      masterBytes: arr.masterBytes,
      masterPcmBytes: arr.masterPcmBytes,
      masterSha256: arr.masterSha256,
      masterDigest: arr.masterDigest,
      sidecarBytes: arr.sidecarBytes,
      wasmRenderMs: arr.wasmRenderMs,
      cliRenderMs: arr.cliRenderMs,
      renderParity: true,
    })

    const edits = makeEdits(arr.masterWav, join(editDir, def.id), arr.durationSec)
    const tamperedSource = buildTamperedSidecar(arr, 'tampered-source.stpf', ({ packed }) => {
      const mLen = packed.length
      assert(mLen > 20)
      packed[6] ^= 1
    })
    const tamperedAgreement = buildTamperedSidecar(arr, 'tampered-agreement.stpf', ({ manifest }) => {
      manifest.privateTerms[0].agreement += '.'
    })
    const tamperedGrant = buildTamperedSidecar(arr, 'tampered-grant.stpf', ({ manifest }) => {
      manifest.purchase.items[0].grantSignature = flipHex(manifest.purchase.items[0].grantSignature)
    })
    const tamperedEdition = buildTamperedSidecar(arr, 'tampered-edition.stpf', ({ manifest }) => {
      manifest.edition.signature = flipHex(manifest.edition.signature)
    })

    const baseChecks = {
      structure: 'pass',
      audio: 'pass',
      signatures: 'pass',
      recognition: 'unknown',
      scope: 'pass',
      settlement: 'unknown',
    }
    const specs = [
      { name: 'unmodified', kind: 'baseline', wav: edits.unmodified, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'unknown', expectChecks: baseChecks, expectReason: 'NO_POLICY' },
      { name: 'unmodified_edition_brief', kind: 'baseline', wav: edits.unmodified, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.editionBrief, expectOverall: 'unknown', expectChecks: { ...baseChecks, edition: 'pass' }, expectReason: 'EDITION_APPROVED' },
      { name: 'gain_plus_0_5db', kind: 'gain', wav: edits.gain_plus_0_5db, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'gain_minus_1db', kind: 'gain', wav: edits.gain_minus_1db, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'gain_plus_6db', kind: 'gain', wav: edits.gain_plus_6db, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'trim_head_1_frame', kind: 'trim', wav: edits.trim_head_1_frame, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'trim_tail_1_frame', kind: 'trim', wav: edits.trim_tail_1_frame, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'trim_head_10ms', kind: 'trim', wav: edits.trim_head_10ms, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'trim_tail_100ms', kind: 'trim', wav: edits.trim_tail_100ms, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'reencode_flac_wav', kind: 'reencode-lossless', wav: edits.reencode_flac_wav, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'unknown', expectChecks: baseChecks, expectReason: 'NO_POLICY' },
      { name: 'reencode_mp3_320_wav', kind: 'reencode-lossy', wav: edits.reencode_mp3_320_wav, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'reencode_opus_192_wav', kind: 'reencode-lossy', wav: edits.reencode_opus_192_wav, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'reencode_aac_256_wav', kind: 'reencode-lossy', wav: edits.reencode_aac_256_wav, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'reencode_flac_raw', kind: 'reencode-raw', wav: edits.reencode_flac_raw, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'unknown', expectChecks: baseChecks, expectReason: 'NO_POLICY' },
      { name: 'reencode_mp3_raw', kind: 'reencode-raw', wav: edits.reencode_mp3_raw, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { structure: 'fail' }, expectReason: 'BAD_RIFF' },
      { name: 'sample_flip_head_lsb', kind: 'sample-flip', wav: edits.sample_flip_head_lsb, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'sample_flip_mid_lsb', kind: 'sample-flip', wav: edits.sample_flip_mid_lsb, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'sample_flip_tail_lsb', kind: 'sample-flip', wav: edits.sample_flip_tail_lsb, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.brief, expectOverall: 'fail', expectChecks: { ...baseChecks, audio: 'fail' }, expectReason: 'MASTER_MISMATCH' },
      { name: 'campaign_mismatch', kind: 'scope', wav: edits.unmodified, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.wrongCampaignBrief, expectOverall: 'fail', expectChecks: { ...baseChecks, scope: 'fail' }, expectReason: 'CAMPAIGN_MISMATCH' },
      { name: 'recipient_mismatch', kind: 'scope', wav: edits.unmodified, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.wrongRecipientBrief, expectOverall: 'fail', expectChecks: { ...baseChecks, scope: 'fail' }, expectReason: 'RECIPIENT_MISMATCH' },
      { name: 'edition_duration_mismatch', kind: 'scope', wav: edits.unmodified, backup: { path: arr.sidecarPath, bytes: arr.sidecar }, brief: arr.wrongEditionDurBrief, expectOverall: 'fail', expectChecks: { ...baseChecks, edition: 'fail' }, expectReason: 'EDITION_DURATION' },
      { name: 'missing_sidecar', kind: 'evidence', wav: edits.unmodified, backup: null, brief: arr.brief, expectOverall: 'unknown', expectChecks: { structure: 'unknown', settlement: 'unknown' }, expectReason: 'EVIDENCE_MISSING' },
      { name: 'tampered_source_lsb', kind: 'tamper', wav: edits.unmodified, backup: tamperedSource, brief: arr.brief, expectOverall: 'fail', expectChecks: { audio: 'fail' }, expectReason: 'SOURCE_MISMATCH' },
      { name: 'tampered_agreement', kind: 'tamper', wav: edits.unmodified, backup: tamperedAgreement, brief: arr.brief, expectOverall: 'fail', expectChecks: { signatures: 'fail' }, expectReason: 'TERMS_CHANGED' },
      { name: 'tampered_grant_sig', kind: 'tamper', wav: edits.unmodified, backup: tamperedGrant, brief: arr.brief, expectOverall: 'fail', expectChecks: { signatures: 'fail' }, expectReason: 'BAD_GRANT' },
      { name: 'tampered_edition_sig', kind: 'tamper', wav: edits.unmodified, backup: tamperedEdition, brief: arr.brief, expectOverall: 'fail', expectChecks: { signatures: 'fail' }, expectReason: 'BAD_EDITION_SIGNATURE' },
    ]

    for (const s of specs) {
      const result = runPair({
        label: `${def.id}/${s.name}`,
        wavPath: s.wav.path,
        wavBytes: s.wav.bytes,
        backupPath: s.backup?.path,
        backupBytes: s.backup?.bytes,
        briefPath: s.brief.path,
        briefBytes: s.brief.bytes,
        expectOverall: s.expectOverall,
        expectChecks: s.expectChecks,
        expectReason: s.expectReason,
      })
      cc0WarmCheck.cliMs.push(result.cliMs)
      cc0WarmCheck.wasmMs.push(result.wasmMs)
      cc0Matrix.push({
        arrangement: def.id,
        case: s.name,
        kind: s.kind,
        wavSha256: s.wav.sha256,
        wavBytes: s.wav.sizeBytes,
        audioDiff: s.wav.audioDiff ?? null,
        ...result,
      })
    }
  }

  // Stage 3: Full-settlement certified Testnet matrix (fixtures/orbit/masters/a.wav, b.wav, recut.wav)
  console.log('Stage 3: Running certified Testnet edit matrix (exit 0/1/2 with settlement check)...')
  const orbitA = readFileSync('fixtures/orbit/masters/a.wav')
  const orbitB = readFileSync('fixtures/orbit/masters/b.wav')
  const orbitRecut = readFileSync('fixtures/orbit/masters/recut.wav')
  const orbitStripped = readFileSync('fixtures/orbit/masters/stripped.wav')
  const orbitBackupA = readFileSync('fixtures/orbit/masters/a.stpf')
  const briefA = readFileSync('fixtures/orbit/briefs/a.json')
  const briefB = readFileSync('fixtures/orbit/briefs/b.json')
  const policyV4 = readFileSync('fixtures/orbit/trust/policy.json')
  const validators = readFileSync('fixtures/trust/validators.toml')

  const orbitARange = pcmRange(orbitA)
  const orbitADuration = (orbitARange.size / 4) / 48000
  const orbitAStrippedBase = trimPcmFrames(orbitA, 0, 0)
  const orbitAEdits = makeEdits(orbitAStrippedBase, join(editDir, 'orbit-a'), orbitADuration)
  const orbitAPath = resolve('fixtures/orbit/masters/a.wav')
  const orbitBPath = resolve('fixtures/orbit/masters/b.wav')
  const orbitRecutPath = resolve('fixtures/orbit/masters/recut.wav')
  const orbitStrippedPath = resolve('fixtures/orbit/masters/stripped.wav')
  const orbitBackupAPath = resolve('fixtures/orbit/masters/a.stpf')
  const briefAPath = resolve('fixtures/orbit/briefs/a.json')
  const briefBPath = resolve('fixtures/orbit/briefs/b.json')
  const policyV4Path = resolve('fixtures/orbit/trust/policy.json')
  const validatorsPath = resolve('fixtures/trust/validators.toml')

  // Write edited WAV with embedded stpf flipped for inline sample test
  const orbitAFlipInline = Buffer.from(orbitA)
  orbitAFlipInline[44] ^= 1
  const orbitAFlipInlinePath = join(editDir, 'orbit-a', 'inline_flip_head_lsb.wav')
  writeFileSync(orbitAFlipInlinePath, orbitAFlipInline)

  const testnetTrust = {
    policyPath: policyV4Path,
    policyBytes: policyV4,
    validatorsPath,
    validatorsBytes: validators,
  }
  const testnetSpecs = [
    { name: 'spring_a_embedded', kind: 'baseline', wavPath: orbitAPath, wavBytes: orbitA, backup: null, brief: [briefAPath, briefA], expectOverall: 'pass', expectChecks: { structure: 'pass', audio: 'pass', signatures: 'pass', scope: 'pass', settlement: 'pass' }, expectReason: undefined },
    { name: 'winter_b_embedded', kind: 'baseline', wavPath: orbitBPath, wavBytes: orbitB, backup: null, brief: [briefBPath, briefB], expectOverall: 'pass', expectChecks: { structure: 'pass', audio: 'pass', signatures: 'pass', scope: 'pass', settlement: 'pass' }, expectReason: undefined },
    { name: 'spring_recut_6s', kind: 'baseline', wavPath: orbitRecutPath, wavBytes: orbitRecut, backup: null, brief: [briefAPath, briefA], expectOverall: 'pass', expectChecks: { structure: 'pass', audio: 'pass', signatures: 'pass', scope: 'pass', settlement: 'pass' }, expectReason: undefined },
    { name: 'spring_a_against_winter_brief', kind: 'scope', wavPath: orbitAPath, wavBytes: orbitA, backup: null, brief: [briefBPath, briefB], expectOverall: 'fail', expectChecks: { audio: 'pass', scope: 'fail', settlement: 'pass' }, expectReason: 'CAMPAIGN_MISMATCH' },
    { name: 'winter_b_against_spring_brief', kind: 'scope', wavPath: orbitBPath, wavBytes: orbitB, backup: null, brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'pass', scope: 'fail', settlement: 'pass' }, expectReason: 'CAMPAIGN_MISMATCH' },
    { name: 'stripped_no_backup', kind: 'evidence', wavPath: orbitStrippedPath, wavBytes: orbitStripped, backup: null, brief: [briefAPath, briefA], expectOverall: 'unknown', expectChecks: { structure: 'unknown', settlement: 'unknown' }, expectReason: 'EVIDENCE_MISSING' },
    { name: 'stripped_with_backup', kind: 'evidence', wavPath: orbitStrippedPath, wavBytes: orbitStripped, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'pass', expectChecks: { structure: 'pass', audio: 'pass', signatures: 'pass', scope: 'pass', settlement: 'pass' }, expectReason: 'PACKAGE_VALID' },
    { name: 'inline_sample_flip_head_lsb', kind: 'sample-flip', wavPath: orbitAFlipInlinePath, wavBytes: orbitAFlipInline, backup: null, brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', signatures: 'pass', scope: 'pass', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'gain_plus_0_5db_with_backup', kind: 'gain', wavPath: orbitAEdits.gain_plus_0_5db.path, wavBytes: orbitAEdits.gain_plus_0_5db.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'gain_minus_1db_with_backup', kind: 'gain', wavPath: orbitAEdits.gain_minus_1db.path, wavBytes: orbitAEdits.gain_minus_1db.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'gain_plus_6db_with_backup', kind: 'gain', wavPath: orbitAEdits.gain_plus_6db.path, wavBytes: orbitAEdits.gain_plus_6db.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'trim_head_1_frame_with_backup', kind: 'trim', wavPath: orbitAEdits.trim_head_1_frame.path, wavBytes: orbitAEdits.trim_head_1_frame.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'trim_tail_1_frame_with_backup', kind: 'trim', wavPath: orbitAEdits.trim_tail_1_frame.path, wavBytes: orbitAEdits.trim_tail_1_frame.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'trim_head_10ms_with_backup', kind: 'trim', wavPath: orbitAEdits.trim_head_10ms.path, wavBytes: orbitAEdits.trim_head_10ms.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'trim_tail_100ms_with_backup', kind: 'trim', wavPath: orbitAEdits.trim_tail_100ms.path, wavBytes: orbitAEdits.trim_tail_100ms.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'reencode_flac_wav_with_backup', kind: 'reencode-lossless', wavPath: orbitAEdits.reencode_flac_wav.path, wavBytes: orbitAEdits.reencode_flac_wav.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'pass', expectChecks: { audio: 'pass', settlement: 'pass' }, expectReason: 'PACKAGE_VALID' },
    { name: 'reencode_flac_wav_no_backup', kind: 'metadata-stripped', wavPath: orbitAEdits.reencode_flac_wav.path, wavBytes: orbitAEdits.reencode_flac_wav.bytes, backup: null, brief: [briefAPath, briefA], expectOverall: 'unknown', expectChecks: { structure: 'unknown', settlement: 'unknown' }, expectReason: 'EVIDENCE_MISSING' },
    { name: 'reencode_mp3_320_wav_with_backup', kind: 'reencode-lossy', wavPath: orbitAEdits.reencode_mp3_320_wav.path, wavBytes: orbitAEdits.reencode_mp3_320_wav.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'reencode_mp3_320_wav_no_backup', kind: 'metadata-stripped', wavPath: orbitAEdits.reencode_mp3_320_wav.path, wavBytes: orbitAEdits.reencode_mp3_320_wav.bytes, backup: null, brief: [briefAPath, briefA], expectOverall: 'unknown', expectChecks: { structure: 'unknown', settlement: 'unknown' }, expectReason: 'EVIDENCE_MISSING' },
    { name: 'reencode_opus_192_wav_with_backup', kind: 'reencode-lossy', wavPath: orbitAEdits.reencode_opus_192_wav.path, wavBytes: orbitAEdits.reencode_opus_192_wav.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'reencode_aac_256_wav_with_backup', kind: 'reencode-lossy', wavPath: orbitAEdits.reencode_aac_256_wav.path, wavBytes: orbitAEdits.reencode_aac_256_wav.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'reencode_flac_raw', kind: 'reencode-raw', wavPath: orbitAEdits.reencode_flac_raw.path, wavBytes: orbitAEdits.reencode_flac_raw.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'pass', expectChecks: { audio: 'pass', settlement: 'pass' }, expectReason: 'PACKAGE_VALID' },
    { name: 'reencode_mp3_raw', kind: 'reencode-raw', wavPath: orbitAEdits.reencode_mp3_raw.path, wavBytes: orbitAEdits.reencode_mp3_raw.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { structure: 'fail' }, expectReason: 'BAD_RIFF' },
    { name: 'sample_flip_mid_lsb_with_backup', kind: 'sample-flip', wavPath: orbitAEdits.sample_flip_mid_lsb.path, wavBytes: orbitAEdits.sample_flip_mid_lsb.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
    { name: 'sample_flip_tail_lsb_with_backup', kind: 'sample-flip', wavPath: orbitAEdits.sample_flip_tail_lsb.path, wavBytes: orbitAEdits.sample_flip_tail_lsb.bytes, backup: [orbitBackupAPath, orbitBackupA], brief: [briefAPath, briefA], expectOverall: 'fail', expectChecks: { audio: 'fail', settlement: 'pass' }, expectReason: 'MASTER_MISMATCH' },
  ]

  const testnetMatrix = []
  for (const s of testnetSpecs) {
    const res = runPair({
      label: `orbit/${s.name}`,
      wavPath: s.wavPath,
      wavBytes: s.wavBytes,
      backupPath: s.backup?.[0],
      backupBytes: s.backup?.[1],
      briefPath: s.brief[0],
      briefBytes: s.brief[1],
      ...testnetTrust,
      expectOverall: s.expectOverall,
      expectChecks: s.expectChecks,
      expectReason: s.expectReason,
    })
    testnetMatrix.push({
      case: s.name,
      kind: s.kind,
      wavBytes: s.wavBytes.length,
      wavSha256: shaHex(s.wavBytes),
      ...res,
    })
  }

  // Stage 4: Offline Chromium Batch delivery benchmarks
  const batches = []
  if (!skipBrowser) {
    console.log('Stage 4: Running offline Chromium Batch UI benchmarks...')
    // Batch 1: 24 real CC0 deliveries for cc0-electronic (6 cases x 4 arrangements? No: Batch.tsx uses ONE brief,
    // so run 24 deliveries under cc0-electronic's brief: 4 unmodified/FLAC-roundtrip matching cc0-electronic,
    // 12 intentional edits (gain/trim/lossy/sample-flip), 4 cross-trio wrong-campaign masters, 4 missing-sidecar WAVs!)
    const b1Dir = join(batchDir, 'cc0-24-mixed')
    rmSync(b1Dir, { recursive: true, force: true })
    mkdirSync(b1Dir, { recursive: true })
    const elecDir = join(arrDir, 'cc0-electronic')
    const elecEdits = join(editDir, 'cc0-electronic')
    const elecSidecar = readFileSync(join(elecDir, 'master.stpf'))
    const elecBriefPath = join(elecDir, 'brief.json')
    const b1Files = []
    const addPair = (targetDir, files, stemName, wavBuf, stpfBuf) => {
      const wp = join(targetDir, stemName + '.wav')
      writeFileSync(wp, wavBuf)
      files.push(wp)
      if (stpfBuf) {
        const sp = join(targetDir, stemName + '.stpf')
        writeFileSync(sp, stpfBuf)
        files.push(sp)
      }
    }
    const elecUnmod = readFileSync(join(elecEdits, 'unmodified.wav'))
    const elecFlac = readFileSync(join(elecEdits, 'reencode_flac_wav.wav'))
    addPair(b1Dir, b1Files, '01-elec-clean', elecUnmod, elecSidecar)
    addPair(b1Dir, b1Files, '02-elec-clean-copy', elecUnmod, elecSidecar)
    addPair(b1Dir, b1Files, '03-elec-flac-roundtrip', elecFlac, elecSidecar)
    addPair(b1Dir, b1Files, '04-elec-flac-roundtrip-copy', elecFlac, elecSidecar)
    const badEdits = [
      'gain_plus_0_5db', 'gain_minus_1db', 'gain_plus_6db',
      'trim_head_1_frame', 'trim_tail_1_frame', 'trim_head_10ms', 'trim_tail_100ms',
      'reencode_mp3_320_wav', 'reencode_opus_192_wav', 'reencode_aac_256_wav',
      'sample_flip_head_lsb', 'sample_flip_tail_lsb',
    ]
    badEdits.forEach((name, idx) => {
      addPair(b1Dir, b1Files, `${String(idx + 5).padStart(2, '0')}-elec-${name}`, readFileSync(join(elecEdits, name + '.wav')), elecSidecar)
    })
    // 4 cross-arrangement wrong-campaign masters (breakbeat, groove, acoustic x2)
    for (const [idx, otherId] of ['cc0-breakbeat', 'cc0-groove', 'cc0-acoustic', 'cc0-breakbeat'].entries()) {
      addPair(
        b1Dir, b1Files,
        `${String(idx + 17).padStart(2, '0')}-other-${otherId}`,
        readFileSync(join(arrDir, otherId, 'master.wav')),
        readFileSync(join(arrDir, otherId, 'master.stpf')),
      )
    }
    // 4 missing-sidecar copies (1 per CC0 arrangement)
    for (const [idx, def] of corpus.arrangements.entries()) {
      addPair(b1Dir, b1Files, `${String(idx + 21).padStart(2, '0')}-stripped-${def.id}`, readFileSync(join(arrDir, def.id, 'master.wav')), null)
    }
    // Note: in Batch.tsx, policy+validators are required UI inputs; passing v4 policy with unsettled
    // proof="{}" keeps settlement strictly `unknown` (UNSUPPORTED_VERSION), never `pass`.
    batches.push(await runBrowserBatch(
      'cc0-electronic-24-mixed',
      b1Dir,
      b1Files,
      { brief: elecBriefPath, policy: policyV4Path, validators: validatorsPath },
      { total: 24, pass: 0, fail: 19, unknown: 5 },
    ))

    // Batch 2: 24 certified Testnet deliveries against Spring brief (exit 0 pass, exit 1 fail, exit 2 unknown)
    const b2Dir = join(batchDir, 'testnet-24-mixed')
    rmSync(b2Dir, { recursive: true, force: true })
    mkdirSync(b2Dir, { recursive: true })
    const b2Files = []
    addPair(b2Dir, b2Files, '01-spring-a', orbitA, null)
    addPair(b2Dir, b2Files, '02-spring-recut', orbitRecut, null)
    addPair(b2Dir, b2Files, '03-stripped-restored', orbitStripped, orbitBackupA)
    addPair(b2Dir, b2Files, '04-flac-roundtrip-restored', orbitAEdits.reencode_flac_wav.bytes, orbitBackupA)
    addPair(b2Dir, b2Files, '05-spring-a-copy', orbitA, null)
    addPair(b2Dir, b2Files, '06-spring-recut-copy', orbitRecut, null)
    addPair(b2Dir, b2Files, '07-winter-b-wrong-campaign', orbitB, null)
    addPair(b2Dir, b2Files, '08-inline-sample-flip', orbitAFlipInline, null)
    for (const [idx, name] of [
      'gain_plus_0_5db', 'gain_minus_1db', 'gain_plus_6db',
      'trim_head_1_frame', 'trim_tail_1_frame', 'trim_head_10ms', 'trim_tail_100ms',
      'reencode_mp3_320_wav', 'reencode_opus_192_wav', 'reencode_aac_256_wav',
      'sample_flip_mid_lsb', 'sample_flip_tail_lsb',
    ].entries()) {
      addPair(b2Dir, b2Files, `${String(idx + 9).padStart(2, '0')}-edit-${name}`, orbitAEdits[name].bytes, orbitBackupA)
    }
    addPair(b2Dir, b2Files, '21-stripped-no-backup', orbitStripped, null)
    addPair(b2Dir, b2Files, '22-flac-no-backup', orbitAEdits.reencode_flac_wav.bytes, null)
    addPair(b2Dir, b2Files, '23-mp3-no-backup', orbitAEdits.reencode_mp3_320_wav.bytes, null)
    addPair(b2Dir, b2Files, '24-opus-no-backup', orbitAEdits.reencode_opus_192_wav.bytes, null)
    batches.push(await runBrowserBatch(
      'testnet-spring-24-mixed',
      b2Dir,
      b2Files,
      { brief: briefAPath, policy: policyV4Path, validators: validatorsPath },
      { total: 24, pass: 8, fail: 14, unknown: 2 },
    ))

    // Batch 3: 48-file mixed real CC0 acoustic + electronic throughput batch
    const b3Dir = join(batchDir, 'cc0-48-throughput')
    rmSync(b3Dir, { recursive: true, force: true })
    mkdirSync(b3Dir, { recursive: true })
    const b3Files = []
    for (let rep = 0; rep < 2; rep++) {
      for (const f of b1Files) {
        const base = f.slice(b1Dir.length + 1)
        const dest = join(b3Dir, `r${rep}-${base}`)
        writeFileSync(dest, readFileSync(f))
        b3Files.push(dest)
      }
    }
    batches.push(await runBrowserBatch(
      'cc0-48-throughput',
      b3Dir,
      b3Files,
      { brief: elecBriefPath, policy: policyV4Path, validators: validatorsPath },
      { total: 48, pass: 0, fail: 38, unknown: 10 },
    ))
  }

  // Summarize pass/fail counts
  const tally = (rows) => {
    const byKind = {}
    for (const r of rows) {
      const k = (byKind[r.kind] ??= { total: 0, overallPass: 0, overallFail: 0, overallUnknown: 0, audioPass: 0, audioFail: 0, audioUnknown: 0, settlementPass: 0, settlementFail: 0, settlementUnknown: 0 })
      k.total++
      k['overall' + cap(r.overall)]++
      if (k['audio' + cap(r.checks.audio)] !== undefined) k['audio' + cap(r.checks.audio)]++
      if (k['settlement' + cap(r.checks.settlement)] !== undefined) k['settlement' + cap(r.checks.settlement)]++
    }
    return {
      total: rows.length,
      parityMatched: rows.filter((r) => r.parity).length,
      overall: countField(rows, (r) => r.overall),
      audio: countField(rows, (r) => r.checks.audio),
      signatures: countField(rows, (r) => r.checks.signatures),
      scope: countField(rows, (r) => r.checks.scope),
      settlement: countField(rows, (r) => r.checks.settlement),
      cliMs: stats(rows.map((r) => r.cliMs)),
      wasmMs: stats(rows.map((r) => r.wasmMs)),
      byKind,
    }
  }
  const cap = (s) => s[0].toUpperCase() + s.slice(1)
  const countField = (rows, fn) => ({
    pass: rows.filter((r) => fn(r) === 'pass').length,
    fail: rows.filter((r) => fn(r) === 'fail').length,
    unknown: rows.filter((r) => fn(r) === 'unknown').length,
  })

  const report = {
    schema: 'stemproof/real-stems-benchmark/1',
    startedAt,
    finishedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? 'unknown',
      logicalCpus: cpus().length,
      ramGiB: Math.round(totalmem() / 2 ** 30),
      node: process.version,
      ffmpeg: ffmpegVersion,
      cliBinary: { path: process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof', sha256: shaFile(cliBin) },
      wasmBinary: { path: 'generated/stemproof_bg.wasm', sha256: shaFile(wasmPath) },
      verifierHtml: { path: 'dist/verifier.html', sha256: shaFile(verifierHtml) },
    },
    scopeDisclosure: {
      operatorRun: true,
      realThirdPartyCc0Stems: 12,
      upstreamRepos: corpus.sources.map((s) => `${s.repo}@${s.commit}`),
      cc0SettlementNote: 'The 4 CC0 arrangements are signed with deterministic ephemeral Ed25519 keys and proof="{}". No Stellar Testnet or Mainnet transaction was submitted for CC0 stems; settlement is reported strictly as unknown (NO_POLICY in CLI/WASM runs without policy; UNSUPPORTED_VERSION in Batch.tsx UI runs where policy/validators are required input gates).',
      testnetSettlementNote: 'The certified Testnet matrix replays historical project-controlled Stellar Testnet transactions recorded in fixtures/orbit/masters/ (Spring a.wav, Winter b.wav, 6s recut.wav). No funds move during the benchmark.',
      noDemandClaims: true,
    },
    intake: {
      total: intakeRows.length,
      rawAcceptedByImportMono: intakeRows.filter((r) => r.rawImportMonoError === null).length,
      rawAcceptedByImportRecording: intakeRows.filter((r) => r.rawImportRecordingError === null).length,
      rows: intakeRows,
    },
    arrangements,
    cc0Summary: tally(cc0Matrix),
    cc0Matrix,
    testnetSummary: tally(testnetMatrix),
    testnetMatrix,
    batches,
  }
  writeFileSync(reportOut, JSON.stringify(report, null, 2) + '\n')
  console.log('\n=== Intake (12 real CC0 files) ===')
  console.table(intakeRows.map((r) => ({
    id: r.id,
    codec: r.nativeFormat.codec,
    rate: r.nativeFormat.sampleRate,
    ch: r.nativeFormat.channels,
    bits: r.nativeFormat.bits,
    dur: r.nativeFormat.durationSec,
    importMono: r.rawImportMonoError ?? 'ok',
    importRec: r.rawImportRecordingError ?? 'ok',
  })))
  console.log('\n=== CC0 Matrix Summary ===', JSON.stringify(report.cc0Summary, null, 2))
  console.log('\n=== Certified Testnet Matrix Summary ===', JSON.stringify(report.testnetSummary, null, 2))
  console.log('\n=== Offline Browser Batches ===')
  console.table(batches.map((b) => ({
    label: b.label,
    wavs: b.wavCount,
    wavMiB: b.totalWavMiB,
    wallMs: b.wallMs,
    filesPerSec: b.filesPerSec,
    wavMiBPerSec: b.wavMiBPerSec,
    peakMiB: b.rendererPeakMiB,
    pass: b.counts.pass,
    fail: b.counts.fail,
    unknown: b.counts.unknown,
    http: b.httpRequests,
  })))
  console.log('\nWrote', reportOut)
}

main().catch((err) => {
  if (err && typeof err === 'object' && 'code' in err) {
    console.error('BindingError code:', err.code, err.stack)
  } else {
    console.error(err)
  }
  process.exitCode = 1
})
