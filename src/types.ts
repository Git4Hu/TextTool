export type DatasetId = string

export type ParseConfig = {
  delimiter: 'auto' | ',' | '\t' | ';' | '|'
  hasHeaderRow: boolean
  trimCells: boolean
  mergeInnerWhitespace: boolean
  allowNull: boolean
  transpose: boolean
  keepHistory: boolean
}

export type Dataset = {
  id: DatasetId
  name: string
  createdAt: number
  headers: string[]
  rows: string[][]
  sourceHint?: string
}

export type ColumnRef = {
  datasetId: DatasetId
  columnIndex: number
}

export type Axis = 'col' | 'row'

export type AxisRef = {
  datasetId: DatasetId
  axis: Axis
  index: number
}

export type NormalizeConfig = {
  ignoreCase: boolean
  ignorePunctuation: boolean
  ignoreWhitespace: boolean
}

export type DedupeResult = {
  duplicates: Array<{ value: string; count: number }>
  duplicateRowIndices: number[]
  total: number
  distinct: number
}

export type CompareResult = {
  aOnly: string[]
  bOnly: string[]
  intersection: string[]
  union: string[]
}

export type MultiCompareResult = {
  columns: number[]
  allIntersection: string[]
  union: string[]
  onlyByColumn: Record<string, string[]>
  presentCountHistogram: Record<string, number>
}

export type CompareHighlight = {
  mode: 'two' | 'multi'
  columns: number[]
  rows?: number[]
  intersectionKeys: string[]
  normalize: NormalizeConfig
}

export type RegexCheckResult = {
  invalidRowIndices: number[]
  total: number
}

