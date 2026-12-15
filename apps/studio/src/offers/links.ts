type Route = 'reviewer' | 'invited' | 'contributor'
const directions: Record<Route, string> = {
  reviewer: 'StemProof → Settings → Independent reviewer',
  invited: 'StemProof → Inbox → Respond to a producer → I’ve been invited',
  contributor: 'StemProof → Inbox → Respond to a producer',
}

// A link to the sender's own computer cannot open the app on another device.
export function portableSite(
  site: Pick<Location, 'hostname' | 'protocol'> | undefined = globalThis.location,
) {
  if (!site || !/^https?:$/.test(site.protocol)) return false
  const host = site.hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[')) return !/^\[(?:::|f[cd]|fe[89ab])/.test(host)
  if (!host.includes('.') || /\.(localhost|local|lan|internal)$/.test(host)) return false
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b = 0] = host.split('.').map(Number)
    if (
      a === 0 ||
      a === 127 ||
      a === 10 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254)
    )
      return false
  }
  return true
}
export function destination(
  hash: Route,
  site: Pick<Location, 'hostname' | 'protocol' | 'origin' | 'pathname'> = globalThis.location,
) {
  if (portableSite(site)) return site.origin + site.pathname + '#' + hash
  return directions[hash]
}
