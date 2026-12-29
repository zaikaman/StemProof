// Keep the download names stable across the site, the capsule and local development.
export function exampleSource(path: string) {
  if (!/^[a-z0-9/-]+\.[a-z]+$/.test(path) || path.startsWith('/')) throw Error('Invalid example path')
  return path.startsWith('audio/') || path === 'trust/validators.toml' ? path : 'orbit/' + path
}
