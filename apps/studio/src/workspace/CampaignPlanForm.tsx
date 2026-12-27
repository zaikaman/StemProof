import { useState, type FormEvent } from 'react'
import { IconFile, IconInfo, IconUpload } from '@stemproof/ui'
import { newBriefIds, readBriefFile, validateBrief, type Brief } from '../catalog/brief'
import { parseXlm } from '../orders/money'
import { keyOf, type Campaign } from './campaign'
import { campaigns, type Plan } from './campaignStore'
import { date, href, primary, secondary } from './campaignViewHelpers'

export function PlanForm({ scope, current, done }: { scope: string; current?: Campaign; done: () => void }) {
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  const [imported, setBrief] = useState<Brief>()
  const brief = current?.brief ?? imported
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (key: string) => String(data.get(key) ?? '').trim()
    saving(true)
    try {
      const budget = field('budget')
      if (budget) parseXlm(budget)
      const value = validateBrief({
        ...(brief ?? {
          ...newBriefIds(),
          schema: 'stemproof/brief/1',
          useCode: 1,
          label: field('client') + ' / ' + field('campaign'),
        }),
        useAt: brief?.useAt || String(Date.parse(field('use') + 'Z') / 1000),
      })
      if (!brief && (!field('client') || !field('campaign'))) throw Error('Enter both names.')
      const id = keyOf(value)
      const plan: Plan = { scope, id, brief: value, budget, requirements: field('requirements'), updated: Date.now() }
      await campaigns.transaction('rw', campaigns.plans, async () => {
        const existing = await campaigns.plans.get([scope, id])
        if (existing?.updated !== current?.plan?.updated)
          throw Error('A saved plan already exists. Reopen the campaign to see it.')
        await campaigns.plans.put(plan)
      })
      done()
      location.hash = href(id)
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not save this plan.')
    } finally {
      saving(false)
    }
  }
  return (
    <form className="cp-card cp-form" onSubmit={save}>
      <div className="cp-card-head">
        <div>
          <h2>{current ? 'Edit plan' : 'New campaign'}</h2>
          <p className="cp-muted">
            {current
              ? 'Update private budget and client requirements for this brief.'
              : 'Create a campaign brief or import a StemProof brief.json file.'}
          </p>
        </div>
      </div>

      {!current && (
        <label className="cp-file-drop">
          <span className="cp-file-drop-icon" aria-hidden="true">
            <IconUpload size={16} />
          </span>
          <span className="cp-file-drop-copy">
            <strong>Import a client brief</strong>
            <span>Choose a .json file to lock campaign and recipient IDs</span>
          </span>
          <input
            type="file"
            accept=".json"
            aria-label="Import a client brief"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              e.target.value = ''
              saving(true)
              fail('')
              setBrief(undefined)
              try {
                setBrief(await readBriefFile(file))
              } catch {
                fail('Choose a valid StemProof brief.json.')
              } finally {
                saving(false)
              }
            }}
          />
        </label>
      )}

      {imported && (
        <div className="cp-brief-chip">
          <span className="cp-brief-chip-info">
            <IconFile size={15} />
            <strong>{imported.label}</strong>
            <span className="cp-mono">{date(+imported.useAt * 1000)}</span>
          </span>
          <button type="button" className={secondary} onClick={() => setBrief(undefined)}>
            Remove brief
          </button>
        </div>
      )}

      {!brief && (
        <div className="cp-pair">
          <label className="cp-field">
            <span>Client</span>
            <input className="sp-input" required name="client" placeholder="e.g. Northstar" />
          </label>
          <label className="cp-field">
            <span>Campaign name</span>
            <input className="sp-input" required name="campaign" placeholder="e.g. Summer Launch 2027" />
          </label>
        </div>
      )}

      <div className="cp-pair">
        {!brief?.useAt && (
          <label className="cp-field">
            <span>Intended use (UTC)</span>
            <input className="sp-input" type="datetime-local" required name="use" />
          </label>
        )}
        <label className="cp-field">
          <span>Music budget (XLM)</span>
          <input
            className="sp-input cp-mono-input"
            name="budget"
            inputMode="decimal"
            placeholder="0.00"
            defaultValue={current?.plan?.budget}
          />
        </label>
      </div>

      <label className="cp-field">
        <span>Client requirements</span>
        <textarea
          className="sp-textarea"
          rows={3}
          name="requirements"
          placeholder="Cut lengths, stem delivery expectations, or approval notes"
          defaultValue={current?.plan?.requirements}
        />
      </label>

      {error && (
        <p className="sp-alert sp-alert-fail" role="alert">
          {error}
        </p>
      )}

      <div className="cp-form-foot">
        <p className="cp-form-note">
          <IconInfo size={14} />
          <span>
            Plans stay in this browser’s {scope === 'guest' ? 'guest' : 'account'} workspace. Requirements and budget
            are private and separate from the license.
          </span>
        </p>
        <div className="cp-tools">
          <button type="button" className={secondary} disabled={busy} onClick={done}>
            Cancel
          </button>
          <button className={primary} disabled={busy}>
            Save campaign
          </button>
        </div>
      </div>
    </form>
  )
}
