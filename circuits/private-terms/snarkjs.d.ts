declare module 'snarkjs' {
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
