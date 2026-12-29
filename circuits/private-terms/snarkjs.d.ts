declare module 'snarkjs' {
  export const plonk: {
    fullProve(...args: Parameters<typeof groth16.fullProve>): Promise<{
      proof: Record<'A' | 'B' | 'C' | 'Z' | 'T1' | 'T2' | 'T3' | 'Wxi' | 'Wxiw', string[]> &
        Record<'eval_a' | 'eval_b' | 'eval_c' | 'eval_s1' | 'eval_s2' | 'eval_zw', string>
      publicSignals: string[]
    }>
  }
  export const groth16: {
    fullProve(
      input: object,
      wasm: Uint8Array,
      key: Uint8Array,
      logger: undefined,
      calculator: object,
      options: { singleThread: boolean },
    ): Promise<{
      proof: { pi_a: string[]; pi_b: [string, string][]; pi_c: string[] }
      publicSignals: string[]
    }>
  }
}
