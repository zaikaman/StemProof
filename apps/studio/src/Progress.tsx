import { IconCheck, SleevePrint } from '@stemproof/ui'

export function Progress({ step }: { step: number }) {
  return (
    <ol aria-label="Licensing steps" className="campaign-progress">
      {['Project details', 'Recordings', 'Contributors', 'Permissions', 'Checkout', 'Delivery'].map(
        (name, i) => (
          <li key={name} aria-current={step === i ? 'step' : undefined} className={i < step ? 'done' : ''}>
            <span>{i < step ? <IconCheck size={13} /> : i + 1}</span>
            {name}
          </li>
        ),
      )}
    </ol>
  )
}
export function Artwork({ title, id }: { title: string; id: string }) {
  return (
    <div className="campaign-sleeve" aria-hidden="true">
      <SleevePrint id={id} />
      <strong>{title}</strong>
      <span>Drums / Bass / Keys</span>
    </div>
  )
}
