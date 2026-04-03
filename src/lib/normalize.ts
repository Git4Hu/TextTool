import type { NormalizeConfig } from '../types'

export function normalizeValue(v: string, cfg: NormalizeConfig): string {
  let s = v ?? ''
  if (cfg.ignoreWhitespace) s = s.replace(/\s+/g, '')
  if (cfg.ignorePunctuation) s = s.replace(/[^\p{L}\p{N}]+/gu, '')
  if (cfg.ignoreCase) s = s.toLowerCase()
  return s
}

