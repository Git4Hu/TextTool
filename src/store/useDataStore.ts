import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type {
  AxisRef,
  CompareHighlight,
  CompareResult,
  Dataset,
  DatasetId,
  DedupeResult,
  MultiCompareResult,
  ParseConfig,
  RegexCheckResult,
} from '../types'

export type Marks = {
  duplicateRows: number[]
  invalidRows: number[]
}

export type ToolState = {
  selectedColumnIndex: number | null
  compareA: number | null // legacy: current dataset column index
  compareB: number | null // legacy: current dataset column index
  compareARef?: AxisRef
  compareBRef?: AxisRef
  compareColumns: number[]
  multiCompareRefs?: AxisRef[]
  lastDedupe?: DedupeResult
  lastCompare?: CompareResult
  lastMultiCompare?: MultiCompareResult
  lastRegex?: RegexCheckResult
  compareHighlight?: CompareHighlight
  marks: Marks
}

type State = {
  datasets: Dataset[]
  activeDatasetId: DatasetId | null
  parseConfig: ParseConfig
  toolStateByDatasetId: Record<string, ToolState | undefined>
}

type Actions = {
  addDataset: (ds: Dataset) => void
  removeDataset: (id: DatasetId) => void
  setActiveDatasetId: (id: DatasetId | null) => void
  clearAllDatasets: () => void
  setParseConfig: (patch: Partial<ParseConfig>) => void

  ensureToolState: (datasetId: DatasetId) => ToolState
  setSelectedColumnIndex: (datasetId: DatasetId, idx: number | null) => void
  setCompareColumn: (datasetId: DatasetId, which: 'A' | 'B', idx: number | null) => void
  setCompareRef: (datasetId: DatasetId, which: 'A' | 'B', ref: AxisRef | undefined) => void
  setCompareColumns: (datasetId: DatasetId, cols: number[]) => void
  setMultiCompareRefs: (datasetId: DatasetId, refs: AxisRef[]) => void
  setToolResult: (
    datasetId: DatasetId,
    patch: Pick<ToolState, 'lastDedupe' | 'lastCompare' | 'lastMultiCompare' | 'lastRegex' | 'compareHighlight' | 'marks'>
  ) => void
}

const defaultParseConfig: ParseConfig = {
  delimiter: 'auto',
  hasHeaderRow: true,
  trimCells: true,
  mergeInnerWhitespace: false,
  allowNull: true,
  transpose: false,
  keepHistory: true,
}

function makeDefaultToolState(): ToolState {
  return {
    selectedColumnIndex: null,
    compareA: null,
    compareB: null,
    compareARef: undefined,
    compareBRef: undefined,
    compareColumns: [],
    multiCompareRefs: [],
    marks: { duplicateRows: [], invalidRows: [] },
  }
}

export const useDataStore = create<State & Actions>()(
  persist(
    (set, get) => ({
      datasets: [],
      activeDatasetId: null,
      parseConfig: defaultParseConfig,
      toolStateByDatasetId: {},

      addDataset: (ds) => {
        set((s) => {
          const next = [ds, ...s.datasets].slice(0, 30)
          return { datasets: next, activeDatasetId: ds.id }
        })
      },
      removeDataset: (id) => {
        set((s) => {
          const next = s.datasets.filter((d) => d.id !== id)
          const activeDatasetId = s.activeDatasetId === id ? next[0]?.id ?? null : s.activeDatasetId
          const toolStateByDatasetId = { ...s.toolStateByDatasetId }
          delete toolStateByDatasetId[id]
          return { datasets: next, activeDatasetId, toolStateByDatasetId }
        })
      },
      setActiveDatasetId: (id) => set({ activeDatasetId: id }),
      clearAllDatasets: () => set({ datasets: [], activeDatasetId: null, toolStateByDatasetId: {} }),
      setParseConfig: (patch) => set((s) => ({ parseConfig: { ...s.parseConfig, ...patch } })),

      ensureToolState: (datasetId) => {
        const existing = get().toolStateByDatasetId[datasetId]
        if (existing) return existing
        const created = makeDefaultToolState()
        set((s) => ({ toolStateByDatasetId: { ...s.toolStateByDatasetId, [datasetId]: created } }))
        return created
      },
      setSelectedColumnIndex: (datasetId, idx) =>
        set((s) => ({
          toolStateByDatasetId: {
            ...s.toolStateByDatasetId,
            [datasetId]: { ...(s.toolStateByDatasetId[datasetId] ?? makeDefaultToolState()), selectedColumnIndex: idx },
          },
        })),
      setCompareColumn: (datasetId, which, idx) =>
        set((s) => {
          const cur = s.toolStateByDatasetId[datasetId] ?? makeDefaultToolState()
          return {
            toolStateByDatasetId: {
              ...s.toolStateByDatasetId,
              [datasetId]: { ...cur, [which === 'A' ? 'compareA' : 'compareB']: idx },
            },
          }
        }),
      setCompareRef: (datasetId, which, ref) =>
        set((s) => {
          const cur = s.toolStateByDatasetId[datasetId] ?? makeDefaultToolState()
          return {
            toolStateByDatasetId: {
              ...s.toolStateByDatasetId,
              [datasetId]: { ...cur, [which === 'A' ? 'compareARef' : 'compareBRef']: ref },
            },
          }
        }),
      setCompareColumns: (datasetId, cols) =>
        set((s) => {
          const cur = s.toolStateByDatasetId[datasetId] ?? makeDefaultToolState()
          const uniq = Array.from(new Set(cols)).filter((x) => Number.isFinite(x) && x >= 0)
          return {
            toolStateByDatasetId: {
              ...s.toolStateByDatasetId,
              [datasetId]: { ...cur, compareColumns: uniq },
            },
          }
        }),
      setMultiCompareRefs: (datasetId, refs) =>
        set((s) => {
          const cur = s.toolStateByDatasetId[datasetId] ?? makeDefaultToolState()
          const cleaned = refs
            .filter((r) => r && typeof r.datasetId === 'string')
            .map((r) => ({ datasetId: r.datasetId, axis: r.axis, index: Math.max(0, r.index | 0) }))
            .slice(0, 12)
          return {
            toolStateByDatasetId: {
              ...s.toolStateByDatasetId,
              [datasetId]: { ...cur, multiCompareRefs: cleaned },
            },
          }
        }),
      setToolResult: (datasetId, patch) =>
        set((s) => {
          const cur = s.toolStateByDatasetId[datasetId] ?? makeDefaultToolState()
          return {
            toolStateByDatasetId: { ...s.toolStateByDatasetId, [datasetId]: { ...cur, ...patch } },
          }
        }),
    }),
    {
      name: 'texttool:data:v1',
      partialize: (s) => ({
        datasets: s.datasets,
        activeDatasetId: s.activeDatasetId,
        parseConfig: s.parseConfig,
        toolStateByDatasetId: s.toolStateByDatasetId,
      }),
      version: 1,
    }
  )
)

export function useActiveDataset() {
  return useDataStore((s) => s.datasets.find((d) => d.id === s.activeDatasetId) ?? null)
}

