/** Pure in-place radix-2 Cooley-Tukey FFT. */
export function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length
  let j = 0
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i]!
      const ti = im[i]!
      re[i] = re[j]!
      im[i] = im[j]!
      re[j] = tr
      im[j] = ti
    }
    let bit = n >> 1
    while (bit > 0 && (j & bit) !== 0) {
      j ^= bit
      bit >>= 1
    }
    j ^= bit
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const angle = (-2 * Math.PI) / len
    const wStepRe = Math.cos(angle)
    const wStepIm = Math.sin(angle)
    for (let start = 0; start < n; start += len) {
      let wRe = 1
      let wIm = 0
      for (let k = 0; k < half; k++) {
        const even = start + k
        const odd = even + half
        const oddRe = re[odd]! * wRe - im[odd]! * wIm
        const oddIm = re[odd]! * wIm + im[odd]! * wRe
        re[odd] = re[even]! - oddRe
        im[odd] = im[even]! - oddIm
        re[even] = re[even]! + oddRe
        im[even] = im[even]! + oddIm
        const nextWRe = wRe * wStepRe - wIm * wStepIm
        wIm = wRe * wStepIm + wIm * wStepRe
        wRe = nextWRe
      }
    }
  }
}
