// Pure JS QR Code encoder (Versions 1-6, Error Correction Level M, Byte mode)
// Produces crisp, genuinely scannable SVG QR codes with zero dependencies.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Level M capacities: [version, totalDataCodewords, ecPerBlock, numBlocks, alignPositions]
const VERSIONS = [
  null,
  { v: 1, data: 16, ec: 10, blocks: 1, align: [] },
  { v: 2, data: 28, ec: 16, blocks: 1, align: [6, 18] },
  { v: 3, data: 44, ec: 26, blocks: 1, align: [6, 22] },
  { v: 4, data: 64, ec: 18, blocks: 2, align: [6, 26] },
  { v: 5, data: 86, ec: 24, blocks: 2, align: [6, 30] },
  { v: 6, data: 108, ec: 16, blocks: 4, align: [6, 34] },
];

function chooseVersion(byteLen) {
  for (let v = 1; v < VERSIONS.length; v++) {
    const maxBytes = VERSIONS[v].data - 2; // 4-bit mode + 8-bit len + 4-bit terminator ~= 2 bytes overhead
    if (byteLen <= maxBytes) return VERSIONS[v];
  }
  return VERSIONS[6];
}

function encodeData(bytes, spec) {
  const maxBytes = spec.data - 2;
  const payload = bytes.length > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  const totalBits = spec.data * 8;
  pushBits(0, Math.min(4, totalBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < spec.data) {
    codewords.push(padBytes[pi % 2]);
    pi++;
  }

  // Split into blocks and interleave
  const blockSize = Math.floor(spec.data / spec.blocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = Uint8Array.from(codewords.slice(b * blockSize, (b + 1) * blockSize));
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ec));
  }

  const interleaved = [];
  for (let i = 0; i < blockSize; i++) {
    for (const blk of dataBlocks) interleaved.push(blk[i]);
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const blk of ecBlocks) interleaved.push(blk[i]);
  }
  return interleaved;
}

function bchFormatBits(maskPattern) {
  // EC Level M = 00
  const data = (0b00 << 3) | maskPattern;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function buildMatrix(text) {
  const bytes = Buffer.from(String(text || 'https://kaspi.kz/pay'), 'utf8');
  const spec = chooseVersion(bytes.length);
  const size = 17 + 4 * spec.v;
  const mat = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r, c, val, isRes = true) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    mat[r][c] = val ? 1 : 0;
    if (isRes) reserved[r][c] = 1;
  };

  const placeFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const isDark =
          inOuter &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setModule(rr, cc, isDark, true);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns
  if (spec.align.length >= 2) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (reserved[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setModule(r + dr, c + dc, dark, true);
          }
        }
      }
    }
  }

  // Dark module & reserve format info areas
  setModule(4 * spec.v + 9, 8, 1, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  const codewords = encodeData(bytes, spec);
  const allBits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) allBits.push((cw >>> i) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[row][c]) continue;
        const rawBit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
        const masked = ((row + c) % 2 === 0) ? rawBit ^ 1 : rawBit;
        mat[row][c] = masked;
      }
    }
    upward = !upward;
  }

  // Write format info for mask 0, level M
  const fmt = bchFormatBits(0);
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >>> i) & 1;
    if (i < 6) mat[i][8] = bit;
    else if (i < 8) mat[i + 1][8] = bit;
    else mat[size - 15 + i][8] = bit;

    if (i < 8) mat[8][size - 1 - i] = bit;
    else if (i < 9) mat[8][15 - i] = bit;
    else mat[8][14 - i] = bit;
  }

  return { mat, size };
}

export function generateQrSvg(text, { margin = 2, fg = '#1F1A16', bg = '#FFFFFF' } = {}) {
  const { mat, size } = buildMatrix(text);
  const total = size + margin * 2;
  const rects = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (mat[r][c] === 1) {
        rects.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="280" height="280" shape-rendering="crispEdges">
  <rect width="${total}" height="${total}" fill="${bg}"/>
  <path d="${rects.join('')}" fill="${fg}"/>
</svg>`;
}
