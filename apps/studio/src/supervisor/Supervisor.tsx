import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconInfo, IconSliders, StatusBadge, utcInputToUnixSeconds } from '@stemproof/ui'
import type { useProject } from '../timeline/ProjectShelf'
import { Constraints, Lanes } from './Audition'
import { duration, getLimits, type Session } from '../audio/arrange'
import { RATE } from '../timeline/units'
import { applyPermission, listings } from '../catalog/arrangement'
import { formatXlm } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'
import { duck } from '../timeline/score'
import { arrangeEdition, decodeMix, editionBlockers } from '../catalog/editions'
import type { usePicture } from '../timeline/Picture'
import { Reference } from './Reference'
import { Advice } from './Advice'
import { Media } from './Media'
import { Context } from './state'
import { ask, capabilities } from './client'
import { render } from './audio'
import { compile, type Edit } from './compile'
import { available, shortlist, materialize, recheck, type Option, type Specs } from './selection'
import './supervisor.css'

const button = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'
type Project = ReturnType<typeof useProject>
type Props = {
  offers?: import('../../../../packages/stellar/src/permission').Permission[]
  review?: () => void
  controls?: ReturnType<typeof usePicture>
  project?: Project
  disabled?: boolean
  stop?: () => void
}
export function Supervisor(props: Props) {
  const context = useContext(Context)
  if (!context || location.protocol === 'file:') return null
  return <Panel key={props.project?.id} {...props} />
}

function Panel({ project, disabled, stop, controls, offers, review }: Props) {
  const { state, patch, send } = useContext(Context)!
  const { wallet } = useWallet()
  const account = wallet?.account
  const { open, prompt, specs, options, selected, date } = state
  const [similar, rank] = useState<Map<string, number>>()
  const [progress, status] = useState('')
  const [error, report] = useState('')
  const [availability, setAvailability] = useState<'unknown' | 'enabled' | 'disabled'>('unknown')
  const [editing, edit] = useState(false)
  const [agent, direct] = useState(false)
  const [instruction, write] = useState('')
  const [summary, describe] = useState('')
  const [comparison, compare] = useState<{
    terms: string
    scope: Project['licensing']
    picture: string | undefined
    base: Session
    next: Session
    before: Blob
    after: Blob
    description: string
  }>()
  const [after, switchAudio] = useState(true)
  const film = useRef<HTMLVideoElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const current = useRef<AbortController | null>(null)
  const latest = useRef(project)
  const terms = JSON.stringify(offers)
  const latestTerms = useRef(terms)
  const toggle = useRef<HTMLButtonElement>(null)
  const position = useRef(state.position)
  const busy = !!progress
  const wav = editing ? comparison && (after ? comparison.after : comparison.before) : selected?.wav
  const useAt = date ? utcInputToUnixSeconds(date) : undefined
  function cancel() {
    current.current?.abort()
    current.current = null
    status('')
    audio.current?.pause()
  }
  useLayoutEffect(() => {
    latest.current = project
    latestTerms.current = terms
  })
  useLayoutEffect(
    () => () => {
      current.current?.abort()
    },
    [],
  )
  useLayoutEffect(() => {
    if (disabled) cancel()
  }, [disabled])
  useLayoutEffect(() => {
    if (!open || !wav || !audio.current) return
    const player = audio.current
    const url = URL.createObjectURL(wav)
    player.src = url
    player.currentTime = position.current
    return () => {
      player.pause()
      URL.revokeObjectURL(url)
    }
  }, [open, wav])
  useEffect(() => {
    if (
      comparison &&
      (comparison.base !== project?.session ||
        comparison.terms !== terms ||
        comparison.scope !== project.licensing ||
        comparison.picture !== controls?.picture?.url)
    ) {
      compare(undefined)
      report('The mix changed. Request a fresh proposal.')
    }
  }, [project?.session, project?.licensing, comparison, terms, controls?.picture?.url])
  useLayoutEffect(() => {
    cancel()
    direct(false)
  }, [controls?.picture?.url])
  const isDisabledError = (e: unknown) =>
    e instanceof Error &&
    (e.name === 'SupervisorDisabledError' || /AI_BASE_URL|AI_API_KEY|AI_MODEL/i.test(e.message))
  useEffect(() => {
    if (!open || availability !== 'unknown') return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    void capabilities(state.guest, signal)
      .then((guest) => {
        if (controller.signal.aborted) return
        setAvailability('enabled')
        if (guest && guest !== state.guest) patch({ guest })
      })
      .catch((e) => {
        if (controller.signal.aborted) return
        if (isDisabledError(e)) setAvailability('disabled')
      })
    return () => controller.abort()
  }, [open, availability, state.guest, patch])
  async function run(label: string, task: (signal: AbortSignal) => Promise<void>) {
    cancel()
    stop?.()
    report('')
    status(label)
    const controller = new AbortController()
    current.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
    try {
      await task(signal)
    } catch (e) {
      if (!controller.signal.aborted) {
        if (isDisabledError(e)) {
          setAvailability('disabled')
          report('')
        } else {
          report(signal.aborted ? 'Timed out. Try again.' : e instanceof Error ? e.message : 'Try again.')
        }
      }
    } finally {
      if (current.current === controller) {
        current.current = null
        status('')
      }
    }
  }
  function reset(p: Partial<typeof state>) {
    cancel()
    position.current = 0
    patch({ ...p, selected: undefined, options: [], position: 0 })
    report('')
  }
  async function listen(option: Option, signal: AbortSignal) {
    const session = await materialize(option, signal, selected?.session)
    const wav = await render(session, signal)
    signal.throwIfAborted()
    position.current = 0
    patch({ selected: { option, session, wav }, position: 0 })
  }
  async function find(signal: AbortSignal, request?: Specs, index?: number) {
    if (!request) {
      const guest = await capabilities(state.guest, signal)
      patch({ guest })
      request = (await ask({ prompt, action: 'search' }, signal, guest, send)) as Specs
      signal.throwIfAborted()
      patch({ specs: request, options: [], selected: undefined })
    }
    status('Checking signed listings…')
    const rows = await listings()
    signal.throwIfAborted()
    const choices = shortlist(
      rows,
      request,
      account,
      useAt,
      index === undefined || !selected ? undefined : { option: selected.option, index },
      similar,
    )
    if (!choices.length) throw Error('Choose a recording to cover the opening.')
    patch({ options: choices })
    status('Rendering protected previews…')
    await listen(choices[0]!, signal)
  }
  function guard(base: Session) {
    const p = latest.current
    if (
      terms !== latestTerms.current ||
      disabled ||
      !p?.canPropose ||
      p.session !== base ||
      p.licensing !== project?.licensing ||
      p.id !== project?.id
    )
      throw Error('Project changed. Resolve any save conflicts and try again.')
    return p
  }
  async function authenticate(signal: AbortSignal) {
    if (!send || !(await send('', signal, 'session')).ok)
      throw Error('Reconnect your wallet and request a new proposal.')
    signal.throwIfAborted()
  }
  async function change(signal: AbortSignal) {
    if (!project || !send) return
    const base = project.session
    const clips = base.clips.map((c, i) => ({
      number: i + 1,
      name: base.sources[c.source]!.name.slice(0, 50),
      start: c.start / RATE,
      length: (c.to - c.from) / RATE,
      gainPercent: (100 * base.tracks[c.track]!.gain) / getLimits().unity,
    }))
    const {
      changes,
      clarification,
      voiceover,
      edition,
    }: {
      changes: Edit[]
      clarification: string | null
      voiceover: { start: number; end: number; percent: number } | null
      edition: { format: 'commercial' | 'social' | 'bumper'; start: number } | null
    } = await ask(
      {
        prompt: instruction,
        action: agent ? 'agent' : 'preview',
        clips,
      },
      signal,
      '',
      send,
    )
    signal.throwIfAborted()
    guard(base)
    if (clarification || Number(!!changes.length) + Number(!!voiceover) + Number(!!edition) !== 1)
      throw Error(clarification || 'Specify a clip and a time or level, a voiceover range or a timed edition.')
    const at = project.licensing.brief?.useAt ?? project.licensing.useAt
    const scoped = {
      ...base,
      sources: base.sources.map((s) => {
        const offer = offers?.find((p) => p.stemId === s.listing!.id)
        const listing =
          offer && account ? applyPermission(s.listing!, offer, account, project.licensing) : s.listing!
        if (!available(listing, at)) throw Error(listing.title + ' needs permission for this use date.')
        return { ...s, listing }
      }),
    }
    let next: Session
    if (voiceover) {
      if (voiceover.end * RATE > duration(base)) throw Error('Choose a passage inside the mix.')
      next = duck(scoped, Math.round(voiceover.start * RATE), Math.round(voiceover.end * RATE), voiceover.percent)
    } else if (edition) {
      const rows = scoped.sources.map((s) => s.listing!)
      const bytes = arrangeEdition(
        { ...base, sources: rows.map((r) => r.grant.source), frames: duration(base) },
        edition.format,
        [],
        edition.start,
        0,
      )
      const blocks = editionBlockers(
        bytes,
        rows.map((r) => r.frames),
        rows.map((r) => ({ flags: r.grant.allowedFlags })),
        rows.map((r) => r.title),
      )
      if (blocks.length)
        throw Error(blocks.join(' / ') + '. Replace the recording or check permission requests in license review.')
      next = { sources: scoped.sources, ...decodeMix(bytes) }
    } else next = compile(scoped, changes)
    await recheck(
      base.sources.map((s) => s.listing!),
      project.licensing.brief?.useAt ?? project.licensing.useAt,
    )
    const description = voiceover
      ? 'Voiceover · ' + voiceover.start + '–' + voiceover.end + ' s at ' + voiceover.percent + '%'
      : edition
        ? edition.format + ' · ' + edition.start + ' s start · ' + duration(next) / RATE + ' s · Draft only'
        : changes
            .map(
              (c) =>
                'Clip ' +
                c.clip +
                ' · ' +
                c.operation +
                ' ' +
                c.value +
                (c.operation === 'trackPercent' ? '%' : ' s'),
            )
            .join(' / ')
    const proposed = await render(next, signal)
    // Private grants stay scoped to license review. Persist only the edits.
    next = { ...next, sources: base.sources }
    signal.throwIfAborted()
    if (agent) {
      await authenticate(signal)
      const p = guard(base)
      await p.commitProposal(next, signal)
      describe(description + ' · Applied. Use Studio Undo to restore the mix.')
    } else {
      const before = await render(scoped, signal)
      signal.throwIfAborted()
      guard(base)
      compare({
        terms,
        scope: project.licensing,
        picture: controls?.picture?.url,
        base,
        next,
        before,
        after: proposed,
        description,
      })
      switchAudio(true)
    }
  }
  const locked = !!disabled || (!!project && !project.canPropose)
  function close() {
    rank(undefined)
    cancel()
    patch({ open: false })
    direct(false)
    compare(undefined)
    toggle.current?.focus()
  }
  return (
    <section
      className="fc-band supervisor"
      aria-label="Supervisor"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          close()
        }
      }}
    >
      {!open ? (
        <div className="sv-trigger-bar">
          <button
            className={button + ' sv-toggle'}
            ref={toggle}
            aria-expanded={open}
            onClick={() => patch({ open: true })}
          >
            <IconSliders size={14} />
            Supervisor
          </button>
          <span className="sv-trigger-hint">
            Describe a brief or ask Supervisor to propose edits to this mix.
          </span>
        </div>
      ) : (
        <div className="sv-console">
          <div className="sv-head">
            <div className="sv-head-actions">
              <button
                className={button + ' sv-toggle'}
                ref={toggle}
                aria-expanded={open}
                onClick={close}
              >
                <IconSliders size={14} />
                Supervisor
              </button>
              {project && (
                <button
                  className={button + ' sv-mode-btn'}
                  aria-pressed={editing}
                  onClick={() => {
                    cancel()
                    edit(!editing)
                    direct(false)
                    compare(undefined)
                    report('')
                    position.current = editing ? state.position : 0
                  }}
                >
                  {editing ? 'Back to search' : 'Edit current mix'}
                </button>
              )}
            </div>
            <StatusBadge tone={editing && agent ? 'warn' : 'neutral'}>
              {editing ? (agent ? 'Agent' : 'Preview') : 'Public catalog · Preview'}
            </StatusBadge>
          </div>

          <div className="sv-body">
            {availability === 'disabled' ? (
              <div className="sv-row">
                <p className="sv-empty-msg" role="status">
                  Supervisor is not available right now. You can keep browsing the catalog and mixing in Studio.
                </p>
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    report('')
                    setAvailability('unknown')
                  }}
                >
                  Check again
                </button>
              </div>
            ) : editing && project ? (
              !send ? (
                <p className="sv-empty-msg">Connect a wallet and sync the workspace to propose edits.</p>
              ) : !project.session.clips.length || project.session.sources.some((s) => !s.listing) ? (
                <p className="sv-empty-msg">Open a mix of catalog recordings to propose edits.</p>
              ) : (
                <>
                  <div className="sv-composer">
                    <label className="sp-field">
                      <span>Edit {project.name || 'this mix'}</span>
                      <textarea
                        className="sp-textarea"
                        maxLength={1600}
                        value={instruction}
                        disabled={busy}
                        onChange={(e) => {
                          write(e.target.value)
                          compare(undefined)
                          describe('')
                        }}
                        placeholder="Move clip 2 to 18 seconds and fade clip 1 out over two seconds."
                      />
                    </label>
                    <div className="sv-composer-foot">
                      <label className="sv-check-tile">
                        <input
                          type="checkbox"
                          checked={agent}
                          onChange={(e) => {
                            cancel()
                            direct(e.target.checked)
                            compare(undefined)
                          }}
                        />
                        <span>Agent applies edits immediately</span>
                      </label>
                      <button
                        className={primary}
                        disabled={locked || busy || !instruction.trim()}
                        onClick={() => run('Checking edits…', change)}
                      >
                        {agent ? 'Send clip details and apply' : 'Send clip details and preview'}
                      </button>
                    </div>
                  </div>

                  <div className="sv-accordions">
                    <Advice session={project.session} send={send} />
                    {controls && (
                      <details className="sv-details">
                        <summary>Picture cues and artwork</summary>
                        <div className="sv-details-body">
                          <Media
                            key={controls.picture?.url ?? 'no-video'}
                            controls={controls}
                            send={send}
                            suggest={(text) => {
                              cancel()
                              compare(undefined)
                              write((instruction + ' ' + text).trim().slice(0, 1600))
                            }}
                          />
                        </div>
                      </details>
                    )}
                    <details className="sv-details">
                      <summary>Data and model details</summary>
                      <div className="sv-details-body">
                        <p className="sv-note">
                          <IconInfo size={14} />
                          <span>
                            Your instruction and these clip names, start times, lengths and track levels go through
                            CheapKeyAI for this request. No audio is sent. Provider retention is unverified.
                          </span>
                        </p>
                        <div className="sv-payload-list">
                          {project.session.clips.map((c, i) => (
                            <div className="sv-payload-row" key={i}>
                              <span className="sv-payload-idx">{i + 1}</span>
                              <span className="sv-payload-name">{project.session.sources[c.source]!.name.slice(0, 50)}</span>
                              <span className="sv-payload-metas">
                                <span className="sv-payload-meta">{c.start / RATE} s</span>
                                <span className="sv-payload-meta">{(c.to - c.from) / RATE} s long</span>
                                <span className="sv-payload-meta">
                                  {Math.round((100 * project.session.tracks[c.track]!.gain) / getLimits().unity)}%
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </details>
                  </div>

                  {comparison && (
                    <div className="sv-compare">
                      <p>{comparison.description} · Same recordings and price</p>
                      <div className="sv-row">
                        <button className={button + ' sv-cut-btn'} aria-pressed={!after} onClick={() => switchAudio(false)}>
                          Current
                        </button>
                        <button className={button + ' sv-cut-btn'} aria-pressed={after} onClick={() => switchAudio(true)}>
                          Proposed
                        </button>
                        <button
                          className={primary}
                          disabled={locked || busy}
                          onClick={() =>
                            run('Checking availability…', async (signal) => {
                              await recheck(
                                comparison.base.sources.map((s) => s.listing!),
                                project.licensing.brief?.useAt ?? project.licensing.useAt,
                              )
                              signal.throwIfAborted()
                              await authenticate(signal)
                              const p = guard(comparison.base)
                              await p.commitProposal(comparison.next, signal)
                              compare(undefined)
                            })
                          }
                        >
                          Apply edit
                        </button>
                        <button
                          className={button}
                          onClick={() => {
                            cancel()
                            compare(undefined)
                          }}
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  )}
                  {summary && <p className="sv-status" role="status">{summary}</p>}
                </>
              )
            ) : (
              <>
                <div className="sv-composer">
                  <label className="sp-field">
                    <span>Describe the music, timing and budget</span>
                    <textarea
                      className="sp-textarea"
                      value={prompt}
                      maxLength={1600}
                      onChange={(e) => reset({ prompt: e.target.value, specs: undefined })}
                      placeholder="30-second ad, 110–130 BPM, drums at 18 seconds, up to 12 test XLM"
                    />
                  </label>
                  <div className="sv-composer-foot">
                    <p className="sv-note">
                      <IconInfo size={14} />
                      <span>
                        Only your request is sent externally. Keep private details out. Confirm the constraints
                        below before building.
                      </span>
                    </p>
                    <button
                      className={primary}
                      disabled={!prompt.trim() || busy}
                      onClick={() => run('Reading request…', (s) => find(s))}
                    >
                      Find options
                    </button>
                  </div>
                </div>

                <div className="sv-accordions">
                  {send && (
                    <Reference
                      rank={(scores) => {
                        rank(scores)
                        reset({})
                      }}
                    />
                  )}
                  {specs && (
                    <Constraints
                      specs={specs}
                      date={date}
                      set={(specs) => reset({ specs })}
                      setDate={(date) => reset({ date })}
                      retry={() => run('Checking catalog…', (s) => find(s, specs))}
                      busy={busy}
                    />
                  )}
                  <details className="sv-details">
                    <summary>Data and model details</summary>
                    <div className="sv-details-body">
                      <p className="sv-note">
                        <IconInfo size={14} />
                        <span>
                          Only your request text goes to Luna via CheapKeyAI. No audio or wallet keys are sent.
                          Provider retention is unverified.
                        </span>
                      </p>
                    </div>
                  </details>
                </div>

                {!!options.length && (
                  <div className="sv-options" role="group" aria-label="Mix options">
                    {options.map((o, i) => (
                      <button
                        key={i}
                        className={button}
                        aria-pressed={o === selected?.option}
                        disabled={busy}
                        onClick={() => run('Preparing audio…', (s) => listen(o, s))}
                      >
                        Mix {i + 1} · {formatXlm(o.price)} XLM
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            <div role="status" aria-live="polite" className="sv-status">
              {progress}
              {busy && (
                <button className={button} onClick={cancel}>
                  Cancel
                </button>
              )}
            </div>

            {error && (
              <div className="sp-alert sp-alert-fail sv-alert" role="alert">
                <span>{error}</span>
                {editing && review && /permission|license|signed|approved/i.test(error) && (
                  <button className={button} onClick={review}>
                    Review permissions
                  </button>
                )}
              </div>
            )}

            {editing && comparison && controls?.picture && (
              <video
                ref={film}
                className="sv-picture"
                muted
                playsInline
                src={controls.picture.url}
                aria-label="Comparison picture"
              />
            )}

            {wav && (
              <div className="sv-player">
                <audio
                  ref={audio}
                  controls
                  aria-label="Supervisor audition"
                  onPlay={(e) => {
                    stop?.()
                    if (film.current) {
                      film.current.currentTime = e.currentTarget.currentTime
                      void film.current.play().catch(() => report('Picture paused. Check the video format.'))
                    }
                  }}
                  onPause={() => film.current?.pause()}
                  onTimeUpdate={(e) => {
                    if (film.current && Math.abs(film.current.currentTime - e.currentTarget.currentTime) > 0.08)
                      film.current.currentTime = Math.min(film.current.duration, e.currentTarget.currentTime)
                    position.current = e.currentTarget.currentTime
                    if (!editing) patch({ position: position.current })
                  }}
                />
              </div>
            )}

            {!editing && selected && (
              <Lanes
                session={selected.session}
                account={account}
                replace={(i) => run('Finding a replacement…', (s) => find(s, specs, i))}
                busy={busy}
              />
            )}
          </div>

          {!editing && selected && (
            <div className="sv-foot">
              <div className="sv-foot-meta">
                <strong>{formatXlm(selected.option.price)} test XLM · fees separate</strong>
                <span>
                  {date ? 'Intended use checked · UTC' : 'Use date unresolved'} ·{' '}
                  {project ? 'Build saves a new project' : 'No draft changes'}
                </span>
              </div>
              {project ? (
                <button
                  className={primary}
                  disabled={locked || busy}
                  onClick={() =>
                    run('Checking grants…', async (signal) => {
                      await recheck(selected.option.rows, useAt)
                      signal.throwIfAborted()
                      await guard(project.session).newProject(
                        selected.session,
                        selected.option.rows
                          .map((r) => r.title)
                          .join(' / ')
                          .slice(0, 70),
                        useAt,
                        signal,
                      )
                      close()
                    })
                  }
                >
                  Build this mix
                </button>
              ) : (
                <button
                  className={primary}
                  disabled={busy}
                  onClick={() =>
                    run('Checking grants…', async (signal) => {
                      await recheck(selected.option.rows, useAt)
                      signal.throwIfAborted()
                      location.hash = 'studio'
                    })
                  }
                >
                  Audition in Studio
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
