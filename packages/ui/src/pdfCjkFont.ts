export async function loadCjkFont(): Promise<string | undefined> {
  return (await import('./fonts/notosanssc.woff?inline')).default
}
