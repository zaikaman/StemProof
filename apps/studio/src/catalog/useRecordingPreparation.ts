import { useEffect, useRef, useState } from 'react'
import { normalize } from './audioConvert'
import { analyzeAudio } from './audioAnalysis'
import { interleavedToAnalysisPcm } from '../audio/stereoAnalysis'
import { formatDb, levels } from '../audio/levels'
import { seconds } from '../timeline/ArrangementLane'

export type PreparedAudio = {
  file: File
  id: string
  channels: number
  frames: number
  monoPcm: Int16Array
  converted: boolean
  peakDb: number
  rmsDb: number
  clipping: boolean
  bpm: number | null
  musicalKey: string | null
  camelot: string | null
}

export type DetectedAudio = {
  bpm: number | null
  musicalKey: string | null
  camelot: string | null
}

async function prepareRecording(file: File) {
  const normalized = await normalize(file)
  const wav = normalized.converted
    ? new File([normalized.wavBytes], file.name.replace(/\.[^.]+$/, '.wav'), { type: 'audio/wav' })
    : file
  return {
    file: wav,
    recording: {
      id: normalized.pcmDigest,
      name: wav.name,
      channels: normalized.channels,
      frames: normalized.frames,
      pcm: new Uint8Array(normalized.pcm.buffer, normalized.pcm.byteOffset, normalized.pcm.byteLength),
    },
    converted: normalized.converted,
  }
}

export function useRecordingPreparation(
  source: File | undefined,
  onDetected?: (analysis: DetectedAudio | null) => void,
) {
  const [prepared, setPrepared] = useState<PreparedAudio>()
  const [analysis, describe] = useState('')
  const [error, fail] = useState('')
  const [url, listen] = useState('')
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [durationSec, setDurationSec] = useState(0)
  const notify = useRef(onDetected)
  notify.current = onDetected

  useEffect(() => {
    let current = true
    setPrepared(undefined)
    fail('')
    listen('')
    setPlaying(false)
    setCurrentTime(0)
    setDurationSec(0)
    let previewUrl = ''
    describe('')
    notify.current?.(null)
    if (source)
      void prepareRecording(source)
        .then(({ file: readyFile, recording: r, converted }) => {
          if (!current) return
          const samples = new Int16Array(r.pcm.buffer, r.pcm.byteOffset, r.pcm.byteLength / 2)
          const monoPcm = interleavedToAnalysisPcm(samples, r.channels)
          const a = analyzeAudio(monoPcm)
          const bpm = a.bpm && a.bpm >= 40 && a.bpm <= 240 ? Math.round(a.bpm) : null
          notify.current?.({
            bpm,
            musicalKey: a.musicalKey ?? null,
            camelot: a.camelot ?? null,
          })
          const { peakDb, rmsDb, clipping } = levels(samples)
          previewUrl = URL.createObjectURL(readyFile)
          listen(previewUrl)
          setDurationSec(seconds(r.frames))
          setPrepared({
            file: readyFile,
            id: r.id,
            channels: r.channels,
            frames: r.frames,
            monoPcm,
            converted,
            peakDb,
            rmsDb,
            clipping,
            bpm,
            musicalKey: a.musicalKey,
            camelot: a.camelot,
          })
          describe(
            [
              converted
                ? r.channels === 1
                  ? 'Converted to mono PCM16'
                  : 'Converted to stereo PCM16'
                : 'Original PCM preserved',
              r.channels === 1 ? 'Mono' : 'Stereo',
              seconds(r.frames).toFixed(2) + ' s',
              'Peak ' + formatDb(peakDb) + ' dBFS',
              'RMS ' + formatDb(rmsDb) + ' dBFS',
              clipping && 'Clipping risk',
              bpm && a.bpm && Math.round(a.bpm) + ' BPM',
              a.musicalKey,
            ]
              .filter(Boolean)
              .join(' · '),
          )
        })
        .catch((e) => {
          if (current) fail(e instanceof Error ? e.message : 'Check the audio format and length.')
        })
    return () => {
      current = false
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [source])

  function togglePlayback() {
    const el = audioRef.current
    if (!el || !url) return
    if (el.paused) {
      void el.play().catch(() => setPlaying(false))
    } else {
      el.pause()
    }
  }

  return {
    prepared,
    analysis,
    error,
    url,
    audioRef,
    playing,
    currentTime,
    durationSec,
    setPlaying,
    setCurrentTime,
    togglePlayback,
    clearPrepared: () => setPrepared(undefined),
  }
}
