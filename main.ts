// Last-Line Deduper: keep each distinct line once, at its last occurrence.
//
// One backward walk over the raw bytes. While scanning a line from its end
// we pack its last twelve bytes into two exact numbers and roll a 32-bit
// hash over every byte. Lines of one or two bytes are known by a bitmap,
// lines up to twelve bytes by their packed pair in an open-addressing
// table (the packing is injective, so no comparison is needed), and longer
// lines by hash plus a full byte comparison against the stored copy.
// Kept lines are compacted in place toward the end of the same buffer, so
// the answer is one subarray written once. Nothing is decoded: lines are
// compared and written byte-exactly, and only LF ends a line.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inDir)[0];
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

// The packed-pair table starts small (a large one costs allocation and
// cache misses) and doubles whenever it passes 70% full, rehashing from
// the stored line hashes, so no input can fill it.
let cap = 1024;
while (cap < n / 24) cap *= 2;
let mask = cap - 1;
let keyA = new Float64Array(cap); // (len + 1) * 2^48 + last <=6 bytes packed
let keyB = new Float64Array(cap); // the <=6 bytes before those, packed
let hstore = new Int32Array(cap); // line hash, kept for rehashing
let count = 0;
const bitmap = new Uint8Array(65536); // every one- and two-byte line

// Longer lines: hash + offset of the kept copy (its compacted position).
// This table doubles at 70% full too.
let lcap = 1024;
while (lcap < n / 32) lcap *= 2;
let lmask = lcap - 1;
let lhash = new Int32Array(lcap);
let loff = new Int32Array(lcap).fill(-1);
let lcount = 0;

let w = n; // write cursor: kept bytes collect in buf[w..n)
let i = n - 2; // last byte before the final LF
while (n > 0) {
  let len = 0;
  let p = 0; // last up to six bytes, packed in reverse order
  let q = 0; // the up to six bytes before them, packed the same way
  let h = 0; // rolling hash over the whole line
  while (i >= 0) {
    const b = buf[i];
    if (b === 10) break;
    i--;
    len++;
    if (len <= 6) p = p * 256 + b;
    else if (len <= 12) q = q * 256 + b;
    h = Math.imul(h ^ b, 16777619);
  }
  const start = i + 1;
  let keep = false;
  let slot = -1;
  if (len <= 2) {
    if (!bitmap[p]) {
      bitmap[p] = 1;
      keep = true;
    }
  } else if (len <= 12) {
    const a = (len + 1) * 281474976710656 + p;
    let idx = Math.imul(h ^ (h >>> 16), 2654435761) & mask;
    while (true) {
      const ka = keyA[idx];
      if (ka === 0) {
        keyA[idx] = a;
        keyB[idx] = q;
        hstore[idx] = h;
        keep = true;
        if (++count * 10 > cap * 7) {
          const oldA = keyA;
          const oldB = keyB;
          const oldH = hstore;
          cap *= 2;
          mask = cap - 1;
          keyA = new Float64Array(cap);
          keyB = new Float64Array(cap);
          hstore = new Int32Array(cap);
          for (let j = 0; j < oldA.length; j++) {
            if (oldA[j] !== 0) {
              let x = Math.imul(oldH[j] ^ (oldH[j] >>> 16), 2654435761) & mask;
              while (keyA[x] !== 0) x = (x + 1) & mask;
              keyA[x] = oldA[j];
              keyB[x] = oldB[j];
              hstore[x] = oldH[j];
            }
          }
        }
        break;
      }
      if (ka === a && keyB[idx] === q) break;
      idx = (idx + 1) & mask;
    }
  } else {
    let idx = Math.imul(h ^ (h >>> 16), 2654435761) & lmask;
    while (true) {
      const off = loff[idx];
      if (off < 0) {
        lhash[idx] = h;
        slot = idx;
        keep = true;
        break;
      }
      if (lhash[idx] === h && buf[off + len] === 10) {
        let same = true;
        for (let k = 0; k < len; k++) {
          if (buf[off + k] !== buf[start + k]) {
            same = false;
            break;
          }
        }
        if (same) break;
      }
      idx = (idx + 1) & lmask;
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
      loff[slot] = w;
      if (++lcount * 10 > lcap * 7) {
        const oldHash = lhash;
        const oldOff = loff;
        lcap *= 2;
        lmask = lcap - 1;
        lhash = new Int32Array(lcap);
        loff = new Int32Array(lcap).fill(-1);
        for (let j = 0; j < oldOff.length; j++) {
          if (oldOff[j] >= 0) {
            let x = Math.imul(oldHash[j] ^ (oldHash[j] >>> 16), 2654435761) & lmask;
            while (loff[x] >= 0) x = (x + 1) & lmask;
            lhash[x] = oldHash[j];
            loff[x] = oldOff[j];
          }
        }
      }
    }
  }
  if (i < 0) break;
  i--; // step over the LF into the previous line
}

writeFileSync(outDir + '/' + name.slice(0, -2) + 'out', buf.subarray(w));
