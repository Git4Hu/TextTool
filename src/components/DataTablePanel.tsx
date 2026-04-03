import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import clsx from 'clsx'
import { useActiveDataset, useDataStore } from '../store/useDataStore'
import { normalizeValue } from '../lib/normalize'

type Cell = { r: number; c: number }
type Range = { r1: number; c1: number; r2: number; c2: number }

function clampRange(r: Range): Range {
  const r1 = Math.min(r.r1, r.r2)
  const r2 = Math.max(r.r1, r.r2)
  const c1 = Math.min(r.c1, r.c2)
  const c2 = Math.max(r.c1, r.c2)
  return { r1, r2, c1, c2 }
}

function rangeToTsv(rows: string[][], range: Range): string {
  const r = clampRange(range)
  const lines: string[] = []
  for (let i = r.r1; i <= r.r2; i++) {
    const row = rows[i] ?? []
    const out: string[] = []
    for (let j = r.c1; j <= r.c2; j++) out.push(row[j] ?? '')
    lines.push(out.join('\t'))
  }
  return lines.join('\r\n')
}

function parseClipboardTable(text: string): string[][] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.length > 0)
  const hasTab = lines.some((l) => l.includes('\t'))
  const delim = hasTab ? '\t' : ','
  return lines.map((l) => l.split(delim))
}

async function writeClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

export function DataTablePanel() {
  const ds = useActiveDataset()
  const activeDatasetId = useDataStore((s) => s.activeDatasetId)

  const toolState = useDataStore((s) => (activeDatasetId ? s.toolStateByDatasetId[activeDatasetId] : undefined))
  const ensureToolState = useDataStore((s) => s.ensureToolState)
  const setSelectedColumnIndex = useDataStore((s) => s.setSelectedColumnIndex)

  const selectedCol = toolState?.selectedColumnIndex ?? null
  const marks = toolState?.marks ?? { duplicateRows: [], invalidRows: [] }
  const compareHighlight = toolState?.compareHighlight
  const duplicateSet = useMemo(() => new Set(marks.duplicateRows), [marks.duplicateRows])
  const invalidSet = useMemo(() => new Set(marks.invalidRows), [marks.invalidRows])

  const intersectionKeySet = useMemo(() => new Set(compareHighlight?.intersectionKeys ?? []), [compareHighlight?.intersectionKeys])
  const highlightCols = useMemo(() => new Set(compareHighlight?.columns ?? []), [compareHighlight?.columns])
  const highlightRows = useMemo(() => new Set(compareHighlight?.rows ?? []), [compareHighlight?.rows])

  const parentRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const rowVirtualizer = useVirtualizer({
    count: ds?.rows.length ?? 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 28,
    overscan: 12,
  })

  const colCount = ds?.headers.length ?? 0

  const [dragging, setDragging] = useState(false)
  const [anchor, setAnchor] = useState<Cell | null>(null)
  const [range, setRange] = useState<Range | null>(null)

  useEffect(() => {
    const onUp = () => setDragging(false)
    window.addEventListener('mouseup', onUp)
    return () => window.removeEventListener('mouseup', onUp)
  }, [])

  useEffect(() => {
    const el = rootRef.current
    if (!el) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (!ds) return
      if (!range) return
      if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault()
        void writeClipboard(rangeToTsv(ds.rows, range))
      }
    }

    const onPaste = (e: ClipboardEvent) => {
      if (!ds || !activeDatasetId) return
      if (!range) return
      const text = e.clipboardData?.getData('text/plain')
      if (!text) return
      e.preventDefault()
      const grid = parseClipboardTable(text)
      const r = clampRange(range)
      const nextRows = ds.rows.map((row) => [...row])
      const nextHeaders = [...ds.headers]

      const needCols = r.c1 + (grid[0]?.length ?? 0)
      while (nextHeaders.length < needCols) nextHeaders.push(`Col ${nextHeaders.length + 1}`)

      for (let i = 0; i < grid.length; i++) {
        const rr = r.r1 + i
        if (!nextRows[rr]) nextRows[rr] = []
        while ((nextRows[rr]?.length ?? 0) < nextHeaders.length) nextRows[rr]!.push('')
        const row = grid[i] ?? []
        for (let j = 0; j < row.length; j++) {
          nextRows[rr]![r.c1 + j] = row[j] ?? ''
        }
      }

      useDataStore.getState().addDataset({
        ...ds,
        id: `${ds.id}_paste_${Date.now()}`,
        name: `${ds.name}（粘贴更新）`,
        createdAt: Date.now(),
        headers: nextHeaders,
        rows: nextRows,
        sourceHint: 'paste into selection',
      })
    }

    el.addEventListener('keydown', onKeyDown as any)
    el.addEventListener('paste', onPaste as any)
    return () => {
      el.removeEventListener('keydown', onKeyDown as any)
      el.removeEventListener('paste', onPaste as any)
    }
  }, [ds, activeDatasetId, range])

  return (
    <div className="panel">
      <div className="panelCard">
        <div className="panelHeader">
          <h2>展示区</h2>
          <div className="row">
            {ds ? (
              <span className="pill">
                {ds.rows.length} 行 / {ds.headers.length} 列
              </span>
            ) : (
              <span className="pill">无数据</span>
            )}
          </div>
        </div>

        <div ref={rootRef} className="panelBody" style={{ padding: 0, overflow: 'hidden' }} tabIndex={0}>
          {!ds ? (
            <div style={{ padding: 12 }} className="muted">
              先在左侧粘贴或上传 CSV/表格数据并解析。
            </div>
          ) : (
            <div className="tableWrap">
              <div className="tableHeaderRow">
                <div className="tableCornerCell" title="行号 / 选择提示">
                  #
                </div>
                {ds.headers.map((h, idx) => (
                  <button
                    key={idx}
                    className={clsx('tableHeaderCell', selectedCol === idx && 'selected')}
                    onClick={() => {
                      ensureToolState(ds.id)
                      setSelectedColumnIndex(ds.id, selectedCol === idx ? null : idx)
                    }}
                    title="点击选择列（用于工具区）"
                  >
                    <span className="mono">{h}</span>
                    <span className="muted" style={{ marginLeft: 6 }}>
                      {idx + 1}
                    </span>
                  </button>
                ))}
              </div>

              <div ref={parentRef} className="tableBodyScroll">
                <div
                  style={{
                    height: rowVirtualizer.getTotalSize(),
                    width: Math.max(520, 48 + colCount * 180),
                    position: 'relative',
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((vi) => {
                    const row = ds.rows[vi.index] ?? []
                    const isDup = duplicateSet.has(vi.index)
                    const isInvalid = invalidSet.has(vi.index)
                    return (
                      <div
                        key={vi.key}
                        className={clsx('tableRow', (isDup || isInvalid) && 'marked')}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          transform: `translateY(${vi.start}px)`,
                        }}
                      >
                        <div
                          className={clsx('tableRowHeader', range && vi.index >= clampRange(range).r1 && vi.index <= clampRange(range).r2 && 'selected')}
                          title="点击选择整行；在表格内支持拖拽选区，Ctrl+C 复制，Ctrl+V 粘贴"
                          onMouseDown={() => {
                            setAnchor({ r: vi.index, c: 0 })
                            setRange({ r1: vi.index, r2: vi.index, c1: 0, c2: Math.max(0, colCount - 1) })
                            setDragging(true)
                            rootRef.current?.focus()
                          }}
                        >
                          {vi.index + 1}
                        </div>
                        {ds.headers.map((_, c) => {
                          const v = row[c] ?? ''
                          const highlight = selectedCol === c && (isDup ? 'dup' : isInvalid ? 'invalid' : null)

                          const isInRange =
                            range != null &&
                            vi.index >= clampRange(range).r1 &&
                            vi.index <= clampRange(range).r2 &&
                            c >= clampRange(range).c1 &&
                            c <= clampRange(range).c2

                          const inIntersection =
                            compareHighlight &&
                            (highlightCols.has(c) || highlightRows.has(vi.index)) &&
                            intersectionKeySet.has(normalizeValue(v, compareHighlight.normalize))

                          return (
                            <div
                              key={c}
                              className={clsx(
                                'tableCell',
                                highlight && `hl-${highlight}`,
                                isInRange && 'cellSelected',
                                inIntersection && 'cellIntersection'
                              )}
                              onMouseDown={() => {
                                setAnchor({ r: vi.index, c })
                                setRange({ r1: vi.index, r2: vi.index, c1: c, c2: c })
                                setDragging(true)
                                rootRef.current?.focus()
                              }}
                              onMouseEnter={() => {
                                if (!dragging || !anchor) return
                                setRange({ r1: anchor.r, c1: anchor.c, r2: vi.index, c2: c })
                              }}
                            >
                              {v}
                            </div>
                          )
                        })}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

