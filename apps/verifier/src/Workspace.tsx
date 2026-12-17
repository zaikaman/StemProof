import { StudioHost } from '@stemproof/studio-host'
import { App } from './App'

export default function Workspace({ route }: { route: 'studio' | 'listen' | 'brief' | 'verify' }) {
  return (
    <>
      {route === 'studio' && StudioHost ? (
        <StudioHost />
      ) : (
        <App key={route} example={route === 'listen'} brief={route === 'brief'} />
      )}
    </>
  )
}
