import { limits, verify, runVector, type Report, type VectorName } from '@stemproof/verify'

// Only checks the selected built-in example. Use inspect for a delivered WAV.
export function inspectVector(name: VectorName) {
  return runVector(name)
}

// Call from a module worker. The File objects stay on the device.
export async function inspect(wav: File, brief: File, policy: File, validators: File, backup?: File): Promise<Report> {
  if (wav.size > limits.wav || (backup?.size ?? 0) > limits.backup ||
      [brief, policy, validators].some(file => file.size > limits.record)) throw RangeError('Input too large')
  const read = async (file: File) => new Uint8Array(await file.arrayBuffer())
  return verify({
    wav: await read(wav),
    brief: await read(brief),
    policy: await read(policy),
    validators: await read(validators),
    ...(backup && { backup: await read(backup) }),
  })
}
