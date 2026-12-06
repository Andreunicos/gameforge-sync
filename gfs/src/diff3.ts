// Cópia de app/src/diff3.ts.
// diffComm e diff3Merge do node-diff3 3.2.1 (MIT: Tony Garnock-Jones, LShift Ltd., Bryan Housel), copiados com UMA troca:
// o LCS acha o candidato por busca binária em vez de varrer a lista. No original, arquivo com muita linha repetida
// ("}", linha vazia) fica cúbico: 6.000 linhas = 3 s travando a tela a cada gravação (histórico) e merge.
// Saída idêntica à do node-diff3 (tests/diff3.test.ts compara os dois).

interface Candidate {
  buffer1index: number;
  buffer2index: number;
  chain: Candidate | null;
}

function LCS(buffer1: string[], buffer2: string[]): Candidate {
  const equivalenceClasses = new Map<string, number[]>();
  for (let j = 0; j < buffer2.length; j++) {
    const item = buffer2[j];
    const c = equivalenceClasses.get(item);
    if (c) c.push(j);
    else equivalenceClasses.set(item, [j]);
  }
  const NULLRESULT: Candidate = { buffer1index: -1, buffer2index: -1, chain: null };
  const candidates: Candidate[] = [NULLRESULT];
  for (let i = 0; i < buffer1.length; i++) {
    const buffer2indices = equivalenceClasses.get(buffer1[i]) ?? [];
    let r = 0;
    let c = candidates[0];
    for (const j of buffer2indices) {
      // candidates[r..] tem buffer2index crescente: o original procurava em sequência o último < j (seguido de um > j).
      let lo = r;
      let hi = candidates.length - 1;
      let s = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (candidates[mid].buffer2index < j) {
          s = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      if (s >= 0 && (s === candidates.length - 1 || candidates[s + 1].buffer2index > j)) {
        const newCandidate = { buffer1index: i, buffer2index: j, chain: candidates[s] };
        if (r === candidates.length) candidates.push(c);
        else candidates[r] = c;
        r = s + 1;
        c = newCandidate;
        if (r === candidates.length) break;
      }
    }
    candidates[r] = c;
  }
  return candidates[candidates.length - 1];
}

export type CommPart = { common: string[]; buffer1?: undefined; buffer2?: undefined } | { common?: undefined; buffer1: string[]; buffer2: string[] };

export function diffComm(buffer1: string[], buffer2: string[]): CommPart[] {
  const lcs = LCS(buffer1, buffer2);
  const result: CommPart[] = [];
  let tail1 = buffer1.length;
  let tail2 = buffer2.length;
  let common: { common: string[] } = { common: [] };
  function processCommon() {
    if (common.common.length) {
      common.common.reverse();
      result.push(common);
      common = { common: [] };
    }
  }
  for (let candidate: Candidate | null = lcs; candidate !== null; candidate = candidate.chain) {
    const different = { buffer1: [] as string[], buffer2: [] as string[] };
    while (--tail1 > candidate.buffer1index) different.buffer1.push(buffer1[tail1]);
    while (--tail2 > candidate.buffer2index) different.buffer2.push(buffer2[tail2]);
    if (different.buffer1.length || different.buffer2.length) {
      processCommon();
      different.buffer1.reverse();
      different.buffer2.reverse();
      result.push(different);
    }
    if (tail1 >= 0) common.common.push(buffer1[tail1]);
  }
  processCommon();
  result.reverse();
  return result;
}

interface Hunk {
  buffer1: [number, number];
  buffer2: [number, number];
}

function diffIndices(buffer1: string[], buffer2: string[]): Hunk[] {
  const lcs = LCS(buffer1, buffer2);
  const result: Hunk[] = [];
  let tail1 = buffer1.length;
  let tail2 = buffer2.length;
  for (let candidate: Candidate | null = lcs; candidate !== null; candidate = candidate.chain) {
    const mismatchLength1 = tail1 - candidate.buffer1index - 1;
    const mismatchLength2 = tail2 - candidate.buffer2index - 1;
    tail1 = candidate.buffer1index;
    tail2 = candidate.buffer2index;
    if (mismatchLength1 || mismatchLength2) {
      result.push({ buffer1: [tail1 + 1, mismatchLength1], buffer2: [tail2 + 1, mismatchLength2] });
    }
  }
  result.reverse();
  return result;
}

type Region =
  | { stable: true; bufferContent: string[] }
  | { stable: false; aStart: number; aContent: string[]; oStart: number; oContent: string[]; bStart: number; bContent: string[] };

function diff3MergeRegions(a: string[], o: string[], b: string[]): Region[] {
  const hunks: { ab: "a" | "b"; oStart: number; oLength: number; abStart: number; abLength: number }[] = [];
  const addHunk = (h: Hunk, ab: "a" | "b") => hunks.push({ ab, oStart: h.buffer1[0], oLength: h.buffer1[1], abStart: h.buffer2[0], abLength: h.buffer2[1] });
  diffIndices(o, a).forEach((item) => addHunk(item, "a"));
  diffIndices(o, b).forEach((item) => addHunk(item, "b"));
  hunks.sort((x, y) => x.oStart - y.oStart);
  const results: Region[] = [];
  let currOffset = 0;
  function advanceTo(endOffset: number) {
    if (endOffset > currOffset) {
      results.push({ stable: true, bufferContent: o.slice(currOffset, endOffset) });
      currOffset = endOffset;
    }
  }
  while (hunks.length) {
    let hunk = hunks.shift()!;
    const regionStart = hunk.oStart;
    let regionEnd = hunk.oStart + hunk.oLength;
    const regionHunks = [hunk];
    advanceTo(regionStart);
    while (hunks.length) {
      const nextHunk = hunks[0];
      const nextHunkStart = nextHunk.oStart;
      if (nextHunkStart > regionEnd) break;
      regionEnd = Math.max(regionEnd, nextHunkStart + nextHunk.oLength);
      regionHunks.push(hunks.shift()!);
    }
    if (regionHunks.length === 1) {
      if (hunk.abLength > 0) {
        const buffer = hunk.ab === "a" ? a : b;
        results.push({ stable: true, bufferContent: buffer.slice(hunk.abStart, hunk.abStart + hunk.abLength) });
      }
    } else {
      const bounds = { a: [a.length, -1, o.length, -1], b: [b.length, -1, o.length, -1] };
      while (regionHunks.length) {
        hunk = regionHunks.shift()!;
        const oStart = hunk.oStart;
        const oEnd = oStart + hunk.oLength;
        const abStart = hunk.abStart;
        const abEnd = abStart + hunk.abLength;
        const b2 = bounds[hunk.ab];
        b2[0] = Math.min(abStart, b2[0]);
        b2[1] = Math.max(abEnd, b2[1]);
        b2[2] = Math.min(oStart, b2[2]);
        b2[3] = Math.max(oEnd, b2[3]);
      }
      const aStart = bounds.a[0] + (regionStart - bounds.a[2]);
      const aEnd = bounds.a[1] + (regionEnd - bounds.a[3]);
      const bStart = bounds.b[0] + (regionStart - bounds.b[2]);
      const bEnd = bounds.b[1] + (regionEnd - bounds.b[3]);
      results.push({
        stable: false,
        aStart,
        aContent: a.slice(aStart, aEnd),
        oStart: regionStart,
        oContent: o.slice(regionStart, regionEnd),
        bStart,
        bContent: b.slice(bStart, bEnd),
      });
    }
    currOffset = regionEnd;
  }
  advanceTo(o.length);
  return results;
}

export type MergeRegion =
  | { ok: string[]; conflict?: undefined }
  | { ok?: undefined; conflict: { a: string[]; aIndex: number; o: string[]; oIndex: number; b: string[]; bIndex: number } };

/** diff3Merge(a, o, b) do node-diff3 com as opções padrão (excludeFalseConflicts), só para arrays de linhas. */
export function diff3Merge(a: string[], o: string[], b: string[]): MergeRegion[] {
  const results: MergeRegion[] = [];
  let okBuffer: string[] = [];
  const flushOk = () => {
    if (okBuffer.length) results.push({ ok: okBuffer });
    okBuffer = [];
  };
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  for (const region of diff3MergeRegions(a, o, b)) {
    if (region.stable) okBuffer.push(...region.bufferContent);
    else if (same(region.aContent, region.bContent)) okBuffer.push(...region.aContent);
    else {
      flushOk();
      results.push({ conflict: { a: region.aContent, aIndex: region.aStart, o: region.oContent, oIndex: region.oStart, b: region.bContent, bIndex: region.bStart } });
    }
  }
  flushOk();
  return results;
}
