// Last-Line Deduper: keep each distinct line once, at its last occurrence.
//
// One backward walk over the raw bytes, rolling a shift hash over each
// line as it is scanned. One- and two-byte lines are known by a bitmap;
// every longer line goes into an open-addressing table keyed by its hash
// and is verified byte for byte against the stored copy, so a hash
// collision can never merge two different lines. Kept lines are compacted
// in place toward the end of the same buffer and written once. Nothing is
// decoded: lines are compared and written byte-exactly, only LF ends one.
const { readdirSync, readFileSync, writeFileSync } =
  process.getBuiltinModule('node:fs');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inDir)[0];
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

// Distinct lines of three or more bytes number at most n/4, so a table
// that size starts with room to spare and almost never rehashes; it still
// doubles past 70% full, so no input can fill it.
let cap = 1024;
while (cap < n / 4) cap *= 2;
let mask = cap - 1;
let thash = new Int32Array(cap);
let toff = new Int32Array(cap).fill(-1); // offset of the kept copy
let count = 0;
const bitmap = new Uint8Array(65536); // every one- and two-byte line

let w = n; // write cursor: kept bytes collect in buf[w..n)
let i = n - 2; // last byte before the final LF
while (n > 0) {
  let len = 0;
  let p = 0; // packed bytes, only while the line is at most two long
  let h = 0;
  while (i >= 0) {
    const b = buf[i];
    if (b === 10) break;
    i--;
    len++;
    if (len <= 2) p = p * 256 + b;
    h = ((h << 6) - h + b) | 0;
  }
  const start = i + 1;
  let keep = false;
  let slot = -1;
  if (len <= 2) {
    if (!bitmap[p]) {
      bitmap[p] = 1;
      keep = true;
    }
  } else {
    const hh = h ^ Math.imul(len, 2654435761);
    let idx = Math.imul(hh ^ (hh >>> 16), 2654435761) & mask;
    while (true) {
      const off = toff[idx];
      if (off < 0) {
        thash[idx] = hh;
        slot = idx;
        keep = true;
        break;
      }
      if (thash[idx] === hh && buf[off + len] === 10) {
        let same = true;
        for (let k = 0; k < len; k++) {
          if (buf[off + k] !== buf[start + k]) {
            same = false;
            break;
          }
        }
        if (same) break;
      }
      idx = (idx + 1) & mask;
    }
  }
  if (keep) {
    w -= len + 1;
    if (w !== start) {
      if (len <= 24) {
        // Copy backward: the destination sits right of the source.
        for (let k = len; k >= 0; k--) buf[w + k] = buf[start + k];
      } else {
        buf.copyWithin(w, start, start + len + 1);
      }
    }
    if (slot >= 0) {
      toff[slot] = w;
      if (++count * 10 > cap * 7) {
        const oldHash = thash;
        const oldOff = toff;
        cap *= 2;
        mask = cap - 1;
        thash = new Int32Array(cap);
        toff = new Int32Array(cap).fill(-1);
        for (let j = 0; j < oldOff.length; j++) {
          if (oldOff[j] >= 0) {
            let x = Math.imul(oldHash[j] ^ (oldHash[j] >>> 16), 2654435761) & mask;
            while (toff[x] >= 0) x = (x + 1) & mask;
            thash[x] = oldHash[j];
            toff[x] = oldOff[j];
          }
        }
      }
    }
  }
  if (i < 0) break;
  i--; // step over the LF into the previous line
}

writeFileSync(outDir + '/' + name.slice(0, -2) + 'out', buf.subarray(w));
