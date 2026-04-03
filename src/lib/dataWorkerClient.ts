import type { CompareResult, DedupeResult, NormalizeConfig, ParseConfig, RegexCheckResult } from '../types'
import DataWorker from '../workers/dataWorker?worker&inline'
import Papa from 'papaparse'
import type { MultiCompareResult } from '../types'

type ParseOk = { id: string; ok: true; type: 'parse'; headers: string[]; rows: string[][] }
type DedupeOk = { id: string; ok: true; type: 'dedupe'; result: DedupeResult }
type CompareOk = { id: string; ok: true; type: 'compare'; result: CompareResult }
type MultiCompareOk = {
  id: string
  ok: true
  type: 'multiCompare'
  result: import('../types').MultiCompareResult
}
type RegexOk = { id: string; ok: true; type: 'regexCheck'; result: RegexCheckResult }
type SplitOk = { id: string; ok: true; type: 'split'; columns: string[][]; maxParts: number }
type Err = { id: string; ok: false; error: string }

type Response = ParseOk | DedupeOk | CompareOk | MultiCompareOk | RegexOk | SplitOk | Err

type Pending = {
  resolve: (v: any) => void
  reject: (e: Error) => void
}

let worker: Worker | null = null
try {
  worker = new DataWorker()
} catch {
  worker = null
}

const pending = new Map<string, Pending>()

if (worker) {
  worker.onmessage = (ev: MessageEvent<Response>) => {
    const msg = ev.data
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (!msg.ok) p.reject(new Error(msg.error))
    else p.resolve(msg)
  }
}

function detectDelimiter(text: string): ',' | '\t' | ';' | '|' {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const candidates: Array<',' | '\t' | ';' | '|'> = [',', '\t', ';', '|']
  let best: { d: ',' | '\t' | ';' | '|'; score: number } = { d: '\t', score: -1 }
  for (const d of candidates) {
    const parts = firstLine.split(d)
    const score = parts.length
    if (score > best.score) best = { d, score }
  }
  return best.d
}

function normalizeValue(v: string, cfg: NormalizeConfig): string {
  let s = v ?? ''
  if (cfg.ignoreWhitespace) s = s.replace(/\s+/g, '')
  if (cfg.ignorePunctuation) s = s.replace(/[^\p{L}\p{N}]+/gu, '')
  if (cfg.ignoreCase) s = s.toLowerCase()
  return s
}

function transpose2D(rows: string[][]): string[][] {
  const r = rows.length
  const c = rows.reduce((m, row) => Math.max(m, row.length), 0)
  const out: string[][] = Array.from({ length: c }, () => Array.from({ length: r }, () => ''))
  for (let i = 0; i < r; i++) {
    const row = rows[i] ?? []
    for (let j = 0; j < c; j++) out[j]![i] = row[j] ?? ''
  }
  return out
}

function cleanCell(raw: unknown, cfg: ParseConfig): string {
  let s = raw == null ? '' : String(raw)
  if (cfg.trimCells) s = s.trim()
  if (cfg.mergeInnerWhitespace) s = s.replace(/\s+/g, ' ')
  if (!cfg.allowNull && s === '') return 'N/A'
  return s
}

function parseText(text: string, cfg: ParseConfig): { headers: string[]; rows: string[][] } {
  const delimiter = cfg.delimiter === 'auto' ? detectDelimiter(text) : cfg.delimiter
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: 'greedy',
  })
  if (parsed.errors?.length) throw new Error(parsed.errors[0]?.message ?? 'Parse error')
  const rawRows = (parsed.data ?? []) as unknown[][]
  const cleaned = rawRows.map((r) => r.map((c) => cleanCell(c, cfg))).filter((r) => r.some((c) => c !== ''))
  const working = cfg.transpose ? transpose2D(cleaned) : cleaned
  if (!working.length) return { headers: [], rows: [] }
  if (cfg.hasHeaderRow) {
    const headerRow = working[0] ?? []
    const headers = headerRow.map((h, idx) => (h && h !== '' ? h : `Col ${idx + 1}`))
    return { headers, rows: working.slice(1) }
  }
  const colCount = working.reduce((m, r) => Math.max(m, r.length), 0)
  const headers = Array.from({ length: colCount }, (_, i) => `Col ${i + 1}`)
  return { headers, rows: working }
}

function dedupe(values: string[], normalize: NormalizeConfig): DedupeResult {
  const counts = new Map<string, { raw: string; count: number }>()
  const duplicateRowIndices: number[] = []
  for (let i = 0; i < values.length; i++) {
    const raw = values[i] ?? ''
    const key = normalizeValue(raw, normalize)
    const cur = counts.get(key)
    if (!cur) counts.set(key, { raw, count: 1 })
    else {
      cur.count++
      duplicateRowIndices.push(i)
    }
  }
  const duplicates = Array.from(counts.values())
    .filter((x) => x.count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, 200)
    .map((x) => ({ value: x.raw, count: x.count }))
  return { duplicates, duplicateRowIndices, total: values.length, distinct: counts.size }
}

function compare(a: string[], b: string[], normalize: NormalizeConfig): CompareResult {
  const aSet = new Map<string, string>()
  const bSet = new Map<string, string>()
  for (const v of a) {
    const raw = v ?? ''
    const key = normalizeValue(raw, normalize)
    if (!aSet.has(key)) aSet.set(key, raw)
  }
  for (const v of b) {
    const raw = v ?? ''
    const key = normalizeValue(raw, normalize)
    if (!bSet.has(key)) bSet.set(key, raw)
  }
  const aOnly: string[] = []
  const bOnly: string[] = []
  const intersection: string[] = []
  const unionMap = new Map<string, string>()
  for (const [k, raw] of aSet) {
    unionMap.set(k, raw)
    if (bSet.has(k)) intersection.push(raw)
    else aOnly.push(raw)
  }
  for (const [k, raw] of bSet) {
    unionMap.set(k, raw)
    if (!aSet.has(k)) bOnly.push(raw)
  }
  return { aOnly, bOnly, intersection, union: Array.from(unionMap.values()) }
}

function bitCount(x: number): number {
  let n = 0
  while (x) {
    x &= x - 1
    n++
  }
  return n
}
function lowestBitIndex(x: number): number {
  let i = 0
  while ((x & 1) === 0) {
    x >>= 1
    i++
  }
  return i
}

function multiCompare(columns: number[], valuesByColumn: string[][], normalize: NormalizeConfig): MultiCompareResult {
  const colCount = Math.min(columns.length, valuesByColumn.length)
  const presence = new Map<string, { raw: string; mask: number }>()
  for (let ci = 0; ci < colCount; ci++) {
    const values = valuesByColumn[ci] ?? []
    for (const v of values) {
      const raw = v ?? ''
      const key = normalizeValue(raw, normalize)
      const cur = presence.get(key)
      const bit = 1 << ci
      if (!cur) presence.set(key, { raw, mask: bit })
      else cur.mask |= bit
    }
  }
  const allMask = colCount >= 31 ? 0 : (1 << colCount) - 1
  const union: string[] = []
  const allIntersection: string[] = []
  const onlyByColumn: Record<string, string[]> = {}
  const presentCountHistogram: Record<string, number> = {}
  for (let i = 0; i < colCount; i++) onlyByColumn[String(columns[i] ?? i)] = []
  for (const v of presence.values()) {
    union.push(v.raw)
    const cnt = bitCount(v.mask)
    presentCountHistogram[String(cnt)] = (presentCountHistogram[String(cnt)] ?? 0) + 1
    if (colCount > 0 && v.mask === allMask) allIntersection.push(v.raw)
    if (cnt === 1) {
      const idx = lowestBitIndex(v.mask)
      const col = columns[idx] ?? idx
      onlyByColumn[String(col)]?.push(v.raw)
    }
  }
  return { columns: columns.slice(0, colCount), allIntersection, union, onlyByColumn, presentCountHistogram }
}

function regexCheck(values: string[], pattern: string, flags: string, matchIsValid: boolean): RegexCheckResult {
  let re: RegExp
  try {
    re = new RegExp(pattern, flags)
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : 'Invalid regex')
  }
  const invalidRowIndices: number[] = []
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? ''
    const matched = re.test(v)
    const valid = matchIsValid ? matched : !matched
    if (!valid) invalidRowIndices.push(i)
  }
  return { invalidRowIndices, total: values.length }
}

function split(values: string[], mode: 'delimiter' | 'regex', token: string): { columns: string[][]; maxParts: number } {
  let re: RegExp | null = null
  if (mode === 'regex') re = new RegExp(token, 'g')
  const partsPerRow: string[][] = []
  let maxParts = 1
  for (const v of values) {
    const raw = v ?? ''
    const parts = mode === 'delimiter' ? raw.split(token) : raw.split(re!)
    const cleaned = parts.map((p) => p.trim()).filter((p) => p !== '')
    if (cleaned.length > maxParts) maxParts = cleaned.length
    partsPerRow.push(cleaned)
  }
  const columns: string[][] = Array.from({ length: maxParts }, () => Array.from({ length: values.length }, () => ''))
  for (let r = 0; r < partsPerRow.length; r++) {
    const parts = partsPerRow[r] ?? []
    for (let c = 0; c < maxParts; c++) columns[c]![r] = parts[c] ?? ''
  }
  return { columns, maxParts }
}

function call<T extends Response>(payload: Omit<any, 'id'>): Promise<T> {
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    if (worker) {
      worker.postMessage({ id, ...payload })
      return
    }
    // file:// 等环境可能禁用 Worker，这里自动降级为主线程执行
    try {
      const type = payload.type as string
      if (type === 'parse') {
        const { headers, rows } = parseText(payload.text, payload.config)
        resolve({ id, ok: true, type: 'parse', headers, rows } as any)
      } else if (type === 'dedupe') {
        const result = dedupe(payload.values, payload.normalize)
        resolve({ id, ok: true, type: 'dedupe', result } as any)
      } else if (type === 'compare') {
        const result = compare(payload.a, payload.b, payload.normalize)
        resolve({ id, ok: true, type: 'compare', result } as any)
      } else if (type === 'multiCompare') {
        const result = multiCompare(payload.columns, payload.valuesByColumn, payload.normalize)
        resolve({ id, ok: true, type: 'multiCompare', result } as any)
      } else if (type === 'regexCheck') {
        const result = regexCheck(payload.values, payload.pattern, payload.flags, payload.matchIsValid)
        resolve({ id, ok: true, type: 'regexCheck', result } as any)
      } else if (type === 'split') {
        const res = split(payload.values, payload.mode, payload.token)
        resolve({ id, ok: true, type: 'split', ...res } as any)
      } else {
        reject(new Error('Unknown message type'))
      }
    } catch (e) {
      reject(e instanceof Error ? e : new Error('Worker fallback error'))
    } finally {
      pending.delete(id)
    }
  })
}

export async function workerParse(text: string, config: ParseConfig): Promise<{ headers: string[]; rows: string[][] }> {
  const res = await call<ParseOk>({ type: 'parse', text, config })
  return { headers: res.headers, rows: res.rows }
}

export async function workerDedupe(values: string[], normalize: NormalizeConfig): Promise<DedupeResult> {
  const res = await call<DedupeOk>({ type: 'dedupe', values, normalize })
  return res.result
}

export async function workerCompare(a: string[], b: string[], normalize: NormalizeConfig): Promise<CompareResult> {
  const res = await call<CompareOk>({ type: 'compare', a, b, normalize })
  return res.result
}

export async function workerMultiCompare(
  columns: number[],
  valuesByColumn: string[][],
  normalize: NormalizeConfig
): Promise<import('../types').MultiCompareResult> {
  const res = await call<MultiCompareOk>({ type: 'multiCompare', columns, valuesByColumn, normalize })
  return res.result
}

export async function workerRegexCheck(
  values: string[],
  pattern: string,
  flags: string,
  matchIsValid: boolean
): Promise<RegexCheckResult> {
  const res = await call<RegexOk>({ type: 'regexCheck', values, pattern, flags, matchIsValid })
  return res.result
}

export async function workerSplit(
  values: string[],
  mode: 'delimiter' | 'regex',
  token: string
): Promise<{ columns: string[][]; maxParts: number }> {
  const res = await call<SplitOk>({ type: 'split', values, mode, token })
  return { columns: res.columns, maxParts: res.maxParts }
}

