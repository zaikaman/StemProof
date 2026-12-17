export function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

export function unhex(value: string) {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Invalid hexadecimal key data.')
  return Uint8Array.from(value.match(/../g)!, pair => parseInt(pair, 16))
}
