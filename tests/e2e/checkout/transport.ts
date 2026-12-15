export * from '../../../packages/stellar/src/index'

// Only the isolated Playwright build resolves the studio's Stellar import here.
export const lookup = async () => null
export const marker = async () => ({state: 'absent', closeTime: Math.floor(Date.now() / 1000)})
export async function broadcast() {
  await window.sent()
  // A closing tab never receives a response.
  await new Promise<void>(() => {})
}
