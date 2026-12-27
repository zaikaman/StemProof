import type { ReactNode, RefObject } from 'react'
import { IconCheck, IconShieldCheck, StudioHeading } from '@stemproof/ui'
import type { Listing } from './arrangement'
import { Catalog, PublishRecording, type PublishStage } from './MixLicense'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'

const PUB_STEPS: Array<{ id: PublishStage | 'listed'; label: string }> = [
  { id: 'audio', label: 'Audio' },
  { id: 'details', label: 'Details' },
  { id: 'terms', label: 'Rights & terms' },
  { id: 'listed', label: 'Listed' },
]

export function PublishPage({
  pubStage,
  isPublished,
  publishedMessage,
  pubHeadingRef,
  publishAlert,
  busy,
  message,
  error,
  candidates,
  account,
  selected,
  loadingCatalog,
  local,
  required,
  walletAccount,
  connect,
  onStageChange,
  onBackToMix,
  onPublishAnother,
  onReload,
  onAddCandidate,
  onConnectWallet,
  onSubmit,
}: {
  pubStage: PublishStage
  isPublished: boolean
  publishedMessage: string
  pubHeadingRef: RefObject<HTMLHeadingElement | null>
  publishAlert: RefObject<HTMLParagraphElement | null>
  busy: boolean
  message: string
  error: string
  candidates: Listing[]
  account: string | undefined
  selected: Listing[]
  loadingCatalog: boolean
  local: File | undefined
  required: number
  walletAccount: string | undefined
  connect: ReactNode
  onStageChange: (stage: PublishStage) => void
  onBackToMix: () => void
  onPublishAnother: () => void
  onReload: () => void
  onAddCandidate: (row: Listing) => void
  onConnectWallet: () => void
  onSubmit: (form: HTMLFormElement, required: number, file: File) => void
}) {
  const pubCurrent = isPublished ? 3 : PUB_STEPS.findIndex((s) => s.id === pubStage)
  const pubTitle = isPublished
    ? 'Recording listed'
    : pubStage === 'details'
      ? 'Release details & pricing'
      : pubStage === 'terms'
        ? 'Rights & agreement'
        : 'Publish a recording'

  return (
    <section className="pub-page" aria-label="Publish recording">
      <StudioHeading
        title={pubTitle}
        headingRef={pubHeadingRef}
        actions={
          <div className="library-recovery-tools">
            <a className={secondary} href="#dashboard">Dashboard</a>
            <a className={secondary} href="#studio">Back to studio</a>
          </div>
        }
      >
        <ol className="license-path pub-path" aria-label="Publishing progress">
          {PUB_STEPS.map((step, index) => (
            <li key={step.id} aria-current={index === pubCurrent ? 'step' : undefined}>
              {index < pubCurrent && step.id !== 'listed' && !isPublished ? (
                <button
                  type="button"
                  className="pub-path-btn"
                  disabled={busy}
                  onClick={() => onStageChange(step.id as PublishStage)}
                >
                  <IconCheck size={14} />
                  {step.label}
                </button>
              ) : (
                <>
                  {index < pubCurrent && <IconCheck size={14} />}
                  {step.label}
                </>
              )}
            </li>
          ))}
        </ol>
      </StudioHeading>
      <div className="pub-feedback">
        {message && <p role="status">{message}</p>}
        {error && (
          <p ref={publishAlert} role="alert" className="sp-alert sp-alert-fail">
            {error}
          </p>
        )}
      </div>
      {isPublished ? (
        <div className="pub-published">
          <div className="pub-success-banner">
            <div className="pub-success-copy">
              <IconShieldCheck size={20} />
              <div>
                <strong>{publishedMessage || 'Your signed recording is listed.'}</strong>
                <span>Available in the catalog and ready to add to a Studio mix.</span>
              </div>
            </div>
            <div className="pub-success-actions">
              <button type="button" className={primary} onClick={onBackToMix}>
                Back to mix
              </button>
              <button type="button" className={secondary} onClick={onPublishAnother}>
                Publish another
              </button>
              <a className={secondary} href="#dashboard">Open dashboard</a>
            </div>
          </div>
          <div className="pub-published-catalog">
            <Catalog
              rows={candidates}
              account={account}
              selected={selected}
              loading={loadingCatalog}
              reload={onReload}
              add={onAddCandidate}
            />
          </div>
        </div>
      ) : (
        <div inert={busy} aria-busy={busy}>
          <PublishRecording
            layout="page"
            stage={pubStage}
            onStageChange={onStageChange}
            original={local}
            required={required}
            walletAccount={walletAccount}
            onConnectWallet={onConnectWallet}
            submit={(form, file) => onSubmit(form, required, file)}
            action={
              walletAccount ? (
                <button className={primary} type="submit">
                  Sign and publish
                </button>
              ) : (
                connect
              )
            }
          />
        </div>
      )}
    </section>
  )
}
