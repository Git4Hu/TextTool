/* eslint-disable no-restricted-globals */
import Papa from 'papaparse'
import type { CompareResult, DedupeResult, MultiCompareResult, NormalizeConfig, ParseConfig, RegexCheckResult } from '../types'

type WorkerRequest =
  | { id: string; type: 'parse'; text: string; config: ParseConfig }
  | {
      id: string
      type: 'dedupe'
      values: string[]
      normalize: NormalizeConfig
    }
  | { id: string; type: 'compare'; a: string[]; b: string[]; normalize: NormalizeConfig }
  | { id: string; type: 'multiCompare'; columns: number[]; valuesByColumn: string[][]; normalize: NormalizeConfig }
  | { id: string; type: 'regexCheck'; values: string[]; pattern: string; flags: string; matchIsValid: boolean }
  | { id: string; type: 'split'; values: string[]; mode: 'delimiter' | 'regex'; token: string }

type WorkerResponse =
  | { id: string; ok: true; type: 'parse'; headers: string[]; rows: string[][] }
  | { id: string; ok: true; type: 'dedupe'; result: DedupeResult }
  | { id: string; ok: true; type: 'compare'; result: CompareResult }
  | { id: string; ok: true; type: 'multiCompare'; result: MultiCompareResult }
  | { id: string; ok: true; type: 'regexCheck'; result: RegexCheckResult }
  | { id: string; ok: true; type: 'split'; columns: string[][]; maxParts: number }
  | { id: string; ok: false; error: string }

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
    for (let j = 0; j < c; j++) {
      out[j]![i] = row[j] ?? ''
    }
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

function cleanRows(rows: unknown[][], cfg: ParseConfig): string[][] {
  const cleaned: string[][] = []
  for (const row of rows) {
    const next = row.map((cell) => cleanCell(cell, cfg))
    cleaned.push(next)
  }
  return cleaned
}

function parseText(text: string, cfg: ParseConfig): { headers: string[]; rows: string[][] } {
  const delimiter = cfg.delimiter === 'auto' ? detectDelimiter(text) : cfg.delimiter
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: 'greedy',
  })
  if (parsed.errors?.length) {
    const msg = parsed.errors[0]?.message ?? 'Parse error'
    throw new Error(msg)
  }
  const rawRows = (parsed.data ?? []) as unknown[][]
  const cleaned = cleanRows(rawRows, cfg).filter((r) => r.some((c) => c !== ''))

  const working = cfg.transpose ? transpose2D(cleaned) : cleaned
  if (!working.length) return { headers: [], rows: [] }

  if (cfg.hasHeaderRow) {
    const headerRow = working[0] ?? []
    const headers = headerRow.map((h, idx) => (h && h !== '' ? h : `Col ${idx + 1}`))
    const rows = working.slice(1)
    return { headers, rows }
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

  return {
    duplicates,
    duplicateRowIndices,
    total: values.length,
    distinct: counts.size,
  }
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

  const union = Array.from(unionMap.values())
  return { aOnly, bOnly, intersection, union }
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
  if (mode === 'regex') {
    try {
      re = new RegExp(token, 'g')
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : 'Invalid regex')
    }
  }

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

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null
  postMessage: (message: WorkerResponse) => void
}

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data as WorkerRequest
  const send = (res: WorkerResponse) => ctx.postMessage(res)

  try {
    if (msg.type === 'parse') {
      const { headers, rows } = parseText(msg.text, msg.config)
      send({ id: msg.id, ok: true, type: 'parse', headers, rows })
      return
    }
    if (msg.type === 'dedupe') {
      const result = dedupe(msg.values, msg.normalize)
      send({ id: msg.id, ok: true, type: 'dedupe', result })
      return
    }
    if (msg.type === 'compare') {
      const result = compare(msg.a, msg.b, msg.normalize)
      send({ id: msg.id, ok: true, type: 'compare', result })
      return
    }
    if (msg.type === 'multiCompare') {
      const result = multiCompare(msg.columns, msg.valuesByColumn, msg.normalize)
      send({ id: msg.id, ok: true, type: 'multiCompare', result })
      return
    }
    if (msg.type === 'regexCheck') {
      const result = regexCheck(msg.values, msg.pattern, msg.flags, msg.matchIsValid)
      send({ id: msg.id, ok: true, type: 'regexCheck', result })
      return
    }
    if (msg.type === 'split') {
      const { columns, maxParts } = split(msg.values, msg.mode, msg.token)
      send({ id: msg.id, ok: true, type: 'split', columns, maxParts })
      return
    }
    // should never happen due to exhaustive union, keep runtime guard
    send({ id: (msg as any).id, ok: false, error: 'Unknown message type' })
  } catch (e) {
    send({ id: (msg as any).id, ok: false, error: e instanceof Error ? e.message : 'Worker error' })
  }
}

