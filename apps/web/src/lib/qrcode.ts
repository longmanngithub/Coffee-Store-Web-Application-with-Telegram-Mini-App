export interface QrVersionSpec {
  version: number;
  dataCodewords: number;
  ecPerBlock: number;
  group1Blocks: number;
  group1DataCws: number;
  group2Blocks: number;
  group2DataCws: number;
  alignmentCenters: readonly number[];
}

// ISO/IEC 18004 Error Correction Level M specifications (Versions 1-15, up to 412 bytes).
const LEVEL_M_SPECS: readonly QrVersionSpec[] = [
  { version: 1, dataCodewords: 16, ecPerBlock: 10, group1Blocks: 1, group1DataCws: 16, group2Blocks: 0, group2DataCws: 0, alignmentCenters: [] },
  { version: 2, dataCodewords: 28, ecPerBlock: 16, group1Blocks: 1, group1DataCws: 28, group2Blocks: 0, group2DataCws: 0, alignmentCenters: [6, 18] },
  { version: 3, dataCodewords: 44, ecPerBlock: 26, group1Blocks: 1, group1DataCws: 44, group2Blocks: 0, group2DataCws: 0, alignmentCenters: [6, 22] },
  { version: 4, dataCodewords: 64, ecPerBlock: 18, group1Blocks: 2, group1DataCws: 32, group2Blocks: 0, group2DataCws: 0, alignmentCenters: [6, 26] },
  { version: 5, dataCodewords: 86, ecPerBlock: 24, group1Blocks: 2, group1DataCws: 43, group2Blocks: 0, group2DataCws: 0, alignmentCenters: [6, 30] },
  { version: 6, dataCodewords: 108, ecPerBlock: 16, group1Blocks: 4, group1DataCws: 27, group2Blocks: 0, group2DataCws: 0, alignmentCenters: [6, 34] },
  { version: 7, dataCodewords: 124, ecPerBlock: 18, group1Blocks: 4, group1DataCws: 31, group2Blocks: 0, group2DataCws: 0, alignmentCenters: [6, 22, 38] },
  { version: 8, dataCodewords: 154, ecPerBlock: 22, group1Blocks: 2, group1DataCws: 38, group2Blocks: 2, group2DataCws: 39, alignmentCenters: [6, 24, 42] },
  { version: 9, dataCodewords: 182, ecPerBlock: 22, group1Blocks: 3, group1DataCws: 36, group2Blocks: 2, group2DataCws: 37, alignmentCenters: [6, 26, 46] },
  { version: 10, dataCodewords: 216, ecPerBlock: 26, group1Blocks: 4, group1DataCws: 43, group2Blocks: 1, group2DataCws: 44, alignmentCenters: [6, 28, 50] },
  { version: 11, dataCodewords: 254, ecPerBlock: 30, group1Blocks: 1, group1DataCws: 50, group2Blocks: 4, group2DataCws: 51, alignmentCenters: [6, 30, 54] },
  { version: 12, dataCodewords: 290, ecPerBlock: 22, group1Blocks: 6, group1DataCws: 36, group2Blocks: 2, group2DataCws: 37, alignmentCenters: [6, 32, 58] },
  { version: 13, dataCodewords: 334, ecPerBlock: 22, group1Blocks: 8, group1DataCws: 37, group2Blocks: 1, group2DataCws: 38, alignmentCenters: [6, 34, 62] },
  { version: 14, dataCodewords: 365, ecPerBlock: 24, group1Blocks: 4, group1DataCws: 40, group2Blocks: 5, group2DataCws: 41, alignmentCenters: [6, 26, 46, 66] },
  { version: 15, dataCodewords: 415, ecPerBlock: 24, group1Blocks: 5, group1DataCws: 41, group2Blocks: 5, group2DataCws: 42, alignmentCenters: [6, 26, 48, 70] }
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array<ArrayBufferLike> = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j] ?? 0) ^ poly[j]!;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ res[0]!;
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      res[j] = (res[j] ?? 0) ^ gfMul(gen[j + 1]!, factor);
    }
  }
  return res;
}

function selectVersionSpec(byteLength: number): QrVersionSpec {
  for (const spec of LEVEL_M_SPECS) {
    const charCountBits = spec.version <= 9 ? 8 : 16;
    const totalDataBits = spec.dataCodewords * 8;
    const requiredBits = 4 + charCountBits + byteLength * 8;
    if (requiredBits <= totalDataBits) {
      return spec;
    }
  }
  throw new Error(`QR payload (${byteLength} bytes) exceeds maximum supported capacity.`);
}

function buildCodewords(bytes: Uint8Array, spec: QrVersionSpec): number[] {
  const bits: number[] = [];
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const maxBits = spec.dataCodewords * 8;
  const terminatorLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminatorLen; i++) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const dataCws: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let b = 0; b < 8; b++) {
      cw = (cw << 1) | bits[i + b]!;
    }
    dataCws.push(cw);
  }

  let padToggle = 0;
  while (dataCws.length < spec.dataCodewords) {
    dataCws.push(padToggle % 2 === 0 ? 0xec : 0x11);
    padToggle += 1;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.group1Blocks; i++) {
    const block = Uint8Array.from(dataCws.slice(offset, offset + spec.group1DataCws));
    offset += spec.group1DataCws;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const block = Uint8Array.from(dataCws.slice(offset, offset + spec.group2DataCws));
    offset += spec.group2DataCws;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
  }

  const interleaved: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        interleaved.push(block[i]!);
      }
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of ecBlocks) {
      interleaved.push(block[i]!);
    }
  }

  return interleaved;
}

function computeFormatBits(mask: number): number {
  // Error correction level M = 00
  const data = (0b00 << 3) | (mask & 0b111);
  let rem = data << 10;
  const poly = 0x537;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem >>> bit) & 1) {
      rem ^= poly << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let bit = 17; bit >= 12; bit--) {
    if ((rem >>> bit) & 1) {
      rem ^= poly << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function createBaseMatrix(spec: QrVersionSpec): {
  size: number;
  modules: boolean[][];
  isFunction: boolean[][];
} {
  const size = spec.version * 4 + 17;
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r]![c] = dark;
      isFunction[r]![c] = true;
    }
  };

  const drawFinder = (top: number, left: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = top + dy;
        const c = left + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const inBorder = inOuter && (dy === 0 || dy === 6 || dx === 0 || dx === 6);
        const inCenter = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
        setFn(r, c, inBorder || inCenter);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    setFn(6, i, dark);
    setFn(i, 6, dark);
  }

  // Alignment patterns
  const centers = spec.alignmentCenters;
  for (const cy of centers) {
    for (const cx of centers) {
      const overlapsTopLeft = cy <= 8 && cx <= 8;
      const overlapsTopRight = cy <= 8 && cx >= size - 9;
      const overlapsBottomLeft = cy >= size - 9 && cx <= 8;
      if (overlapsTopLeft || overlapsTopRight || overlapsBottomLeft) continue;

      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFn(cy + dy, cx + dx, dist === 2 || dist === 0);
        }
      }
    }
  }

  // Dark module
  setFn(size - 8, 8, true);

  // Reserve format info coordinates
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      isFunction[8]![i] = true;
      isFunction[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunction[8]![size - 1 - i] = true;
    if (i < 7) {
      isFunction[size - 1 - i]![8] = true;
    }
  }

  // Version info (versions 7+)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  return { size, modules, isFunction };
}

function drawFormatInfo(modules: boolean[][], size: number, mask: number): void {
  const fmt = computeFormatBits(mask);
  for (let i = 0; i < 15; i++) {
    const dark = ((fmt >>> i) & 1) === 1;
    // Copy 1: vertical top-left then horizontal top-left
    if (i < 6) modules[i]![8] = dark;
    else if (i < 8) modules[i + 1]![8] = dark;
    else modules[size - 15 + i]![8] = dark;

    // Copy 2: horizontal top-right then vertical bottom-left
    if (i < 8) modules[8]![size - 1 - i] = dark;
    else if (i < 9) modules[8]![15 - i] = dark;
    else modules[8]![14 - i] = dark;
  }
}

function shouldFlipMask(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function placeDataCodewords(
  modules: boolean[][],
  isFunction: boolean[][],
  size: number,
  codewords: number[]
): void {
  let bitIndex = 0;
  const totalBits = codewords.length * 8;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunction[r]![c]!) {
          let dark = false;
          if (bitIndex < totalBits) {
            const cw = codewords[bitIndex >>> 3]!;
            dark = ((cw >>> (7 - (bitIndex & 7))) & 1) === 1;
          }
          modules[r]![c] = dark;
          bitIndex += 1;
        }
      }
    }
  }
}

function computePenalty(modules: boolean[][], size: number): number {
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in rows/cols
  for (let r = 0; r < size; r++) {
    let runColor = modules[r]![0]!;
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r]![c]! === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = modules[r]![c]!;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0]![c]!;
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r]![c]! === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = modules[r]![c]!;
        runLen = 1;
      }
    }
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r]![c]!;
      if (
        modules[r]![c + 1]! === color &&
        modules[r + 1]![c]! === color &&
        modules[r + 1]![c + 1]! === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark/light ratio
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r]![c]!) darkCount += 1;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersionSpec(bytes.length);
  const codewords = buildCodewords(bytes, spec);
  const { size, modules: baseModules, isFunction } = createBaseMatrix(spec);

  placeDataCodewords(baseModules, isFunction, size, codewords);

  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestMatrix: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) => (!isFunction[r]![c]! && shouldFlipMask(mask, r, c) ? !val : val))
    );
    drawFormatInfo(candidate, size, mask);
    const penalty = computePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMatrix = candidate;
    }
  }

  return bestMatrix;
}
