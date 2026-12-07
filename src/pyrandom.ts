/** A port of CPython's random.Random, so a seeded TS run reproduces a seeded
 * Python run exactly.
 *
 * Implements MT19937 with CPython's integer seeding (init_by_array over the
 * 32-bit little-endian words of abs(seed)) and the Random methods this repo
 * uses: choice, shuffle and sample, all driven by _randbelow/getrandbits with
 * CPython's exact rejection-sampling loops. Anything else is intentionally
 * absent.
 */

const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df;
const UPPER_MASK = 0x80000000;
const LOWER_MASK = 0x7fffffff;

export class PyRandom {
  private mt = new Uint32Array(N);
  private mti = N + 1; // index of the next word to hand out

  constructor(seed?: number) {
    if (seed !== undefined) this.seed(seed);
    else this.initByArray([0]); // CPython Random() seeds from urandom; not used here
  }

  /** CPython random_seed: abs(int) -> 32-bit little-endian words -> init_by_array. */
  seed(n: number): void {
    const abs = Math.abs(Math.trunc(n));
    const key: number[] = [];
    if (abs === 0) {
      key.push(0);
    } else {
      let v = abs;
      while (v > 0) {
        key.push(v % 4294967296);
        v = Math.floor(v / 4294967296);
      }
    }
    this.initByArray(key);
  }

  private initGenrand(s: number): void {
    this.mt[0] = s >>> 0;
    for (let i = 1; i < N; i++) {
      this.mt[i] =
        ((Math.imul(1812433253, this.mt[i - 1] ^ (this.mt[i - 1] >>> 30)) >>> 0) + i) >>> 0;
    }
    this.mti = N;
  }

  private initByArray(key: number[]): void {
    this.initGenrand(19650218);
    let i = 1;
    let j = 0;
    let k = Math.max(N, key.length);
    for (; k > 0; k--) {
      this.mt[i] =
        (((this.mt[i] ^
          (Math.imul(this.mt[i - 1] ^ (this.mt[i - 1] >>> 30), 1664525) >>> 0)) >>>
          0) +
          key[j] +
          j) >>>
        0;
      i++;
      j++;
      if (i >= N) {
        this.mt[0] = this.mt[N - 1];
        i = 1;
      }
      if (j >= key.length) j = 0;
    }
    for (k = N - 1; k > 0; k--) {
      this.mt[i] =
        (((this.mt[i] ^ (Math.imul(this.mt[i - 1] ^ (this.mt[i - 1] >>> 30), 1566083941) >>> 0)) >>> 0) - i) >>> 0;
      i++;
      if (i >= N) {
        this.mt[0] = this.mt[N - 1];
        i = 1;
      }
    }
    this.mt[0] = 0x80000000;
  }

  private genrandUint32(): number {
    if (this.mti >= N) {
      for (let kk = 0; kk < N - M; kk++) {
        const y = (this.mt[kk] & UPPER_MASK) | (this.mt[kk + 1] & LOWER_MASK);
        this.mt[kk] = this.mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
      }
      for (let kk = N - M; kk < N - 1; kk++) {
        const y = (this.mt[kk] & UPPER_MASK) | (this.mt[kk + 1] & LOWER_MASK);
        this.mt[kk] = this.mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
      }
      const y = (this.mt[N - 1] & UPPER_MASK) | (this.mt[0] & LOWER_MASK);
      this.mt[N - 1] = this.mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
      this.mti = 0;
    }
    let y = this.mt[this.mti++] >>> 0;
    y ^= y >>> 11;
    y = (y ^ ((y << 7) & 0x9d2c5680)) >>> 0;
    y = (y ^ ((y << 15) & 0xefc60000)) >>> 0;
    y ^= y >>> 18;
    return y >>> 0;
  }

  /** CPython getrandbits for k <= 32 (all this repo needs). */
  getrandbits(k: number): number {
    if (k <= 0 || k > 32) throw new RangeError(`getrandbits: 1..32 bits, got ${k}`);
    return this.genrandUint32() >>> (32 - k);
  }

  /** CPython _randbelow_with_getrandbits. */
  private randbelow(n: number): number {
    if (n === 0) return 0;
    const k = 32 - Math.clz32(n); // n.bit_length()
    let r = this.getrandbits(k);
    while (r >= n) r = this.getrandbits(k);
    return r;
  }

  choice<T>(seq: readonly T[]): T {
    return seq[this.randbelow(seq.length)];
  }

  /** In-place Fisher-Yates, matching random.shuffle. */
  shuffle<T>(x: T[]): void {
    for (let i = x.length - 1; i >= 1; i--) {
      const j = this.randbelow(i + 1);
      const tmp = x[i];
      x[i] = x[j];
      x[j] = tmp;
    }
  }

  /** random.sample: CPython 3.12's selection-sampling with the same
   * small-set threshold and draw order. */
  sample<T>(population: readonly T[], k: number): T[] {
    const n = population.length;
    if (k < 0 || k > n) {
      throw new RangeError(`sample larger than population or is negative (${k} > ${n})`);
    }
    const result: T[] = new Array<T>(k);
    let setsize = 21; // size of a small set minus size of an empty list
    if (k > 5) {
      setsize += 4 ** Math.ceil(Math.log(k * 3) / Math.log(4));
    }
    if (n <= setsize) {
      // An n-length list is smaller than a k-length set.
      const pool = [...population];
      for (let i = 0; i < k; i++) {
        const j = this.randbelow(n - i);
        result[i] = pool[j];
        pool[j] = pool[n - i - 1]; // move non-selected item into vacancy
      }
    } else {
      const selected = new Set<number>();
      for (let i = 0; i < k; i++) {
        let j = this.randbelow(n);
        while (selected.has(j)) j = this.randbelow(n);
        selected.add(j);
        result[i] = population[j];
      }
    }
    return result;
  }
}
