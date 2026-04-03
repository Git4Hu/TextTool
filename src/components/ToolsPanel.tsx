import { useMemo, useState } from 'react'
import { workerCompare, workerDedupe, workerMultiCompare, workerRegexCheck, workerSplit } from '../lib/dataWorkerClient'
import { exportCsv, exportXlsx } from '../lib/exporters'
import type { Axis, AxisRef, NormalizeConfig } from '../types'
import { useActiveDataset, useDataStore } from '../store/useDataStore'
import { normalizeValue } from '../lib/normalize'

const defaultNormalize: NormalizeConfig = {
  ignoreCase: true,
  ignorePunctuation: false,
  ignoreWhitespace: true,
}

type TabKey = 'dedupe' | 'compare' | 'split' | 'regex'

export function ToolsPanel() {
  const ds = useActiveDataset()
  const activeDatasetId = useDataStore((s) => s.activeDatasetId)
  const datasets = useDataStore((s) => s.datasets)
  const ensureToolState = useDataStore((s) => s.ensureToolState)
  const setCompareColumn = useDataStore((s) => s.setCompareColumn)
  const setCompareRef = useDataStore((s) => s.setCompareRef)
  const setMultiCompareRefs = useDataStore((s) => s.setMultiCompareRefs)
  const setToolResult = useDataStore((s) => s.setToolResult)

  const toolState = useDataStore((s) => (activeDatasetId ? s.toolStateByDatasetId[activeDatasetId] : undefined))
  const selectedCol = toolState?.selectedColumnIndex ?? null

  const [tab, setTab] = useState<TabKey>('dedupe')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const [normalize, setNormalize] = useState<NormalizeConfig>(defaultNormalize)
  const [regexPattern, setRegexPattern] = useState('^\\d+$')
  const [regexFlags, setRegexFlags] = useState('')
  const [matchIsValid, setMatchIsValid] = useState(true)

  const [splitMode, setSplitMode] = useState<'delimiter' | 'regex'>('delimiter')
  const [splitToken, setSplitToken] = useState(',')

  const compareA = toolState?.compareA ?? null
  const compareB = toolState?.compareB ?? null
  const compareARef = toolState?.compareARef
  const compareBRef = toolState?.compareBRef
  const multiCompareRefs = toolState?.multiCompareRefs ?? []

  const datasetById = useMemo(() => new Map(datasets.map((d) => [d.id, d])), [datasets])

  function coerceAxisRef(which: 'A' | 'B'): AxisRef | null {
    if (!activeDatasetId) return null
    const ref = which === 'A' ? compareARef : compareBRef
    if (ref) return ref
    // legacy fallback: current dataset column index
    const idx = which === 'A' ? compareA : compareB
    if (idx == null) return null
    return { datasetId: activeDatasetId, axis: 'col', index: idx }
  }

  function getAxisValues(ref: AxisRef): string[] {
    const d = datasetById.get(ref.datasetId)
    if (!d) return []
    if (ref.axis === 'col') return d.rows.map((r) => r[ref.index] ?? '')
    const row = d.rows[ref.index] ?? []
    const width = Math.max(d.headers.length, row.length)
    const out: string[] = []
    for (let i = 0; i < width; i++) out.push(row[i] ?? '')
    return out
  }

  function setAxisRef(which: 'A' | 'B', patch: Partial<AxisRef>) {
    if (!activeDatasetId) return
    const cur = coerceAxisRef(which) ?? { datasetId: activeDatasetId, axis: 'col' as Axis, index: 0 }
    const next: AxisRef = {
      datasetId: patch.datasetId ?? cur.datasetId,
      axis: patch.axis ?? cur.axis,
      index: patch.index ?? cur.index,
    }
    setCompareRef(activeDatasetId, which, next)
    // keep legacy indices in sync when selecting current dataset col compare
    if (next.datasetId === activeDatasetId && next.axis === 'col') {
      setCompareColumn(activeDatasetId, which, next.index)
    }
  }

  function axisRefLabel(ref: AxisRef): string {
    const d = datasetById.get(ref.datasetId)
    const base = d ? d.name : ref.datasetId
    if (ref.axis === 'col') {
      const h = d?.headers?.[ref.index] ?? `Col ${ref.index + 1}`
      return `${base} · 列 ${ref.index + 1} (${h})`
    }
    return `${base} · 行 ${ref.index + 1}`
  }

  const valuesSelected = useMemo(() => {
    if (!ds || selectedCol == null) return null
    return ds.rows.map((r) => r[selectedCol] ?? '')
  }, [ds, selectedCol])

  const valuesA = useMemo(() => {
    const ref = coerceAxisRef('A')
    if (!ref) return null
    return getAxisValues(ref)
  }, [compareARef, compareA, activeDatasetId, datasetById])

  const valuesB = useMemo(() => {
    const ref = coerceAxisRef('B')
    if (!ref) return null
    return getAxisValues(ref)
  }, [compareBRef, compareB, activeDatasetId, datasetById])

  async function runDedupe() {
    if (!ds || activeDatasetId == null || selectedCol == null) return
    setErr(null)
    setBusy(true)
    try {
      ensureToolState(activeDatasetId)
      const result = await workerDedupe(valuesSelected ?? [], normalize)
      setToolResult(activeDatasetId, {
        lastDedupe: result,
        lastCompare: toolState?.lastCompare,
        lastRegex: toolState?.lastRegex,
        marks: { ...(toolState?.marks ?? { duplicateRows: [], invalidRows: [] }), duplicateRows: result.duplicateRowIndices },
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : '查重失败')
    } finally {
      setBusy(false)
    }
  }

  async function runCompare() {
    if (!activeDatasetId) return
    const aRef = coerceAxisRef('A')
    const bRef = coerceAxisRef('B')
    if (!aRef || !bRef) return
    setErr(null)
    setBusy(true)
    try {
      ensureToolState(activeDatasetId)
      const result = await workerCompare(valuesA ?? [], valuesB ?? [], normalize)
      const highlight: { columns: number[]; rows?: number[] } = { columns: [] }
      if (activeDatasetId === aRef.datasetId) {
        if (aRef.axis === 'col') highlight.columns.push(aRef.index)
        else highlight.rows = [...(highlight.rows ?? []), aRef.index]
      }
      if (activeDatasetId === bRef.datasetId) {
        if (bRef.axis === 'col') highlight.columns.push(bRef.index)
        else highlight.rows = [...(highlight.rows ?? []), bRef.index]
      }
      setToolResult(activeDatasetId, {
        lastCompare: result,
        lastMultiCompare: toolState?.lastMultiCompare,
        lastDedupe: toolState?.lastDedupe,
        lastRegex: toolState?.lastRegex,
        compareHighlight: {
          mode: 'two',
          columns: highlight.columns,
          rows: highlight.rows,
          intersectionKeys: result.intersection.map((v) => normalizeValue(v, normalize)),
          normalize,
        },
        marks: toolState?.marks ?? { duplicateRows: [], invalidRows: [] },
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : '比对失败')
    } finally {
      setBusy(false)
    }
  }

  async function runMultiCompare() {
    if (!activeDatasetId) return
    const refs = (multiCompareRefs.length ? multiCompareRefs : [])
      .map((r) => ({ ...r }))
      .filter((r) => datasetById.has(r.datasetId))
    if (refs.length < 2) return
    setErr(null)
    setBusy(true)
    try {
      ensureToolState(activeDatasetId)
      const valuesByColumn = refs.map((r) => getAxisValues(r))
      const cols = refs.map((_, i) => i)
      const result = await workerMultiCompare(cols, valuesByColumn, normalize)

      const highlightCols: number[] = []
      const highlightRows: number[] = []
      for (const r of refs) {
        if (r.datasetId !== activeDatasetId) continue
        if (r.axis === 'col') highlightCols.push(r.index)
        else highlightRows.push(r.index)
      }
      setToolResult(activeDatasetId, {
        lastMultiCompare: result,
        lastCompare: toolState?.lastCompare,
        lastDedupe: toolState?.lastDedupe,
        lastRegex: toolState?.lastRegex,
        compareHighlight: {
          mode: 'multi',
          columns: highlightCols,
          rows: highlightRows.length ? highlightRows : undefined,
          intersectionKeys: result.allIntersection.map((v) => normalizeValue(v, normalize)),
          normalize,
        },
        marks: toolState?.marks ?? { duplicateRows: [], invalidRows: [] },
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : '多列比对失败')
    } finally {
      setBusy(false)
    }
  }

  async function runRegex() {
    if (!ds || activeDatasetId == null || selectedCol == null) return
    setErr(null)
    setBusy(true)
    try {
      ensureToolState(activeDatasetId)
      const result = await workerRegexCheck(valuesSelected ?? [], regexPattern, regexFlags, matchIsValid)
      setToolResult(activeDatasetId, {
        lastRegex: result,
        lastDedupe: toolState?.lastDedupe,
        lastCompare: toolState?.lastCompare,
        marks: { ...(toolState?.marks ?? { duplicateRows: [], invalidRows: [] }), invalidRows: result.invalidRowIndices },
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : '正则校验失败')
    } finally {
      setBusy(false)
    }
  }

  async function runSplit() {
    if (!ds || activeDatasetId == null || selectedCol == null) return
    setErr(null)
    setBusy(true)
    try {
      ensureToolState(activeDatasetId)
      const res = await workerSplit(valuesSelected ?? [], splitMode, splitToken)
      const baseRows = ds.rows
      const nextHeaders = [...ds.headers]
      const nextRows = baseRows.map((r) => [...r])

      for (let i = 0; i < res.maxParts; i++) {
        nextHeaders.push(`${ds.headers[selectedCol] ?? `Col ${selectedCol + 1}`}-part${i + 1}`)
      }
      for (let r = 0; r < nextRows.length; r++) {
        for (let i = 0; i < res.maxParts; i++) nextRows[r]!.push(res.columns[i]?.[r] ?? '')
      }

      useDataStore.getState().addDataset({
        ...ds,
        id: `${ds.id}_split_${Date.now()}`,
        name: `${ds.name}（分割结果）`,
        createdAt: Date.now(),
        headers: nextHeaders,
        rows: nextRows,
        sourceHint: `split from col ${selectedCol + 1}`,
      })
    } catch (e) {
      setErr(e instanceof Error ? e.message : '分割失败')
    } finally {
      setBusy(false)
    }
  }

  function exportCompare(kind: 'intersection' | 'aOnly' | 'bOnly' | 'union', format: 'csv' | 'xlsx') {
    if (!toolState?.lastCompare || !activeDatasetId) return
    const aRef = coerceAxisRef('A')
    const bRef = coerceAxisRef('B')
    if (!aRef || !bRef) return
    const aDs = datasetById.get(aRef.datasetId)
    const bDs = datasetById.get(bRef.datasetId)
    const r = toolState.lastCompare
    const values = r[kind]
    const headers = ['value', 'set']
    const rows = values.map((v) => [v, kind])
    const aLabel = `${aDs?.name ?? aRef.datasetId}_${aRef.axis}${aRef.index + 1}`
    const bLabel = `${bDs?.name ?? bRef.datasetId}_${bRef.axis}${bRef.index + 1}`
    const base = `compare_${aLabel}_vs_${bLabel}_${kind}`
    if (format === 'csv') exportCsv(`${base}.csv`, headers, rows)
    else exportXlsx(`${base}.xlsx`, 'result', headers, rows)
  }

  function exportMultiIntersection(format: 'csv' | 'xlsx') {
    if (!toolState?.lastMultiCompare || !activeDatasetId) return
    const refs = (toolState.multiCompareRefs ?? []).filter((r) => datasetById.has(r.datasetId))
    const values = toolState.lastMultiCompare.allIntersection
    const headers = ['value', 'set', 'columns']
    const rows = values.map((v) => [v, 'allIntersection', refs.map(axisRefLabel).join(' | ')])
    const base = `multicmp_${refs.map((_, i) => i + 1).join('-')}_allIntersection`
    if (format === 'csv') exportCsv(`${base}.csv`, headers, rows)
    else exportXlsx(`${base}.xlsx`, 'result', headers, rows)
  }

  return (
    <div className="panel">
      <div className="panelCard">
        <div className="panelHeader">
          <h2>工具区</h2>
          <span className="pill">{selectedCol == null ? '未选列' : `已选列：${selectedCol + 1}`}</span>
        </div>
        <div className="panelBody">
          {!ds ? (
            <div className="muted">需要先解析一份数据。</div>
          ) : (
            <div className="col">
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <button className={tab === 'dedupe' ? 'primary' : ''} onClick={() => setTab('dedupe')}>
                  查重
                </button>
                <button className={tab === 'compare' ? 'primary' : ''} onClick={() => setTab('compare')}>
                  双列比对
                </button>
                <button className={tab === 'split' ? 'primary' : ''} onClick={() => setTab('split')}>
                  智能分割
                </button>
                <button className={tab === 'regex' ? 'primary' : ''} onClick={() => setTab('regex')}>
                  正则异常
                </button>
              </div>

              <div className="col" style={{ gap: 10 }}>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <span className="muted">规范化：</span>
                  <label className="muted">
                    <input
                      type="checkbox"
                      checked={normalize.ignoreCase}
                      onChange={(e) => setNormalize((n) => ({ ...n, ignoreCase: e.target.checked }))}
                    />{' '}
                    忽略大小写
                  </label>
                  <label className="muted">
                    <input
                      type="checkbox"
                      checked={normalize.ignoreWhitespace}
                      onChange={(e) => setNormalize((n) => ({ ...n, ignoreWhitespace: e.target.checked }))}
                    />{' '}
                    忽略空格
                  </label>
                  <label className="muted">
                    <input
                      type="checkbox"
                      checked={normalize.ignorePunctuation}
                      onChange={(e) => setNormalize((n) => ({ ...n, ignorePunctuation: e.target.checked }))}
                    />{' '}
                    忽略标点
                  </label>
                </div>

                {tab === 'dedupe' ? (
                  <div className="col">
                    <div className="muted">用法：在展示区点击表头选择一列，然后点“查重”。</div>
                    <button className="primary" disabled={busy || selectedCol == null} onClick={() => void runDedupe()}>
                      查重（标记重复行）
                    </button>
                    {toolState?.lastDedupe ? (
                      <div className="kv">
                        <div className="k">总数</div>
                        <div>{toolState.lastDedupe.total}</div>
                        <div className="k">去重后</div>
                        <div>{toolState.lastDedupe.distinct}</div>
                        <div className="k">重复行数</div>
                        <div>{toolState.lastDedupe.duplicateRowIndices.length}</div>
                        <div className="k">Top 重复值</div>
                        <div className="mono">
                          {toolState.lastDedupe.duplicates.slice(0, 6).map((d, i) => (
                            <div key={i}>
                              {d.value} × {d.count}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {tab === 'compare' ? (
                  <div className="col">
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <span className="muted">A：</span>
                      <select
                        value={coerceAxisRef('A')?.datasetId ?? ''}
                        onChange={(e) => setAxisRef('A', { datasetId: e.target.value })}
                        title="可选择历史缓存数据集"
                      >
                        <option value="" disabled>
                          选择数据集
                        </option>
                        {datasets.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={coerceAxisRef('A')?.axis ?? 'col'}
                        onChange={(e) => setAxisRef('A', { axis: e.target.value as Axis, index: 0 })}
                        title="选择按列/按行比对"
                      >
                        <option value="col">列</option>
                        <option value="row">行</option>
                      </select>
                      {coerceAxisRef('A')?.axis === 'col' ? (
                        <select
                          value={coerceAxisRef('A')?.index ?? ''}
                          onChange={(e) => setAxisRef('A', { index: Number(e.target.value) })}
                        >
                          {(datasetById.get(coerceAxisRef('A')!.datasetId)?.headers ?? []).map((h, i) => (
                            <option key={i} value={i}>
                              {i + 1}. {h}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="mono"
                          value={(coerceAxisRef('A')?.index ?? 0) + 1}
                          onChange={(e) => {
                            const n = Math.max(1, Number(e.target.value || 1))
                            setAxisRef('A', { index: n - 1 })
                          }}
                          style={{ width: 70 }}
                          title="行号（从 1 开始）"
                        />
                      )}

                      <span className="muted">B：</span>
                      <select
                        value={coerceAxisRef('B')?.datasetId ?? ''}
                        onChange={(e) => setAxisRef('B', { datasetId: e.target.value })}
                        title="可选择历史缓存数据集"
                      >
                        <option value="" disabled>
                          选择数据集
                        </option>
                        {datasets.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={coerceAxisRef('B')?.axis ?? 'col'}
                        onChange={(e) => setAxisRef('B', { axis: e.target.value as Axis, index: 0 })}
                        title="选择按列/按行比对"
                      >
                        <option value="col">列</option>
                        <option value="row">行</option>
                      </select>
                      {coerceAxisRef('B')?.axis === 'col' ? (
                        <select
                          value={coerceAxisRef('B')?.index ?? ''}
                          onChange={(e) => setAxisRef('B', { index: Number(e.target.value) })}
                        >
                          {(datasetById.get(coerceAxisRef('B')!.datasetId)?.headers ?? []).map((h, i) => (
                            <option key={i} value={i}>
                              {i + 1}. {h}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="mono"
                          value={(coerceAxisRef('B')?.index ?? 0) + 1}
                          onChange={(e) => {
                            const n = Math.max(1, Number(e.target.value || 1))
                            setAxisRef('B', { index: n - 1 })
                          }}
                          style={{ width: 70 }}
                          title="行号（从 1 开始）"
                        />
                      )}

                      <button
                        className="primary"
                        disabled={busy || !coerceAxisRef('A') || !coerceAxisRef('B')}
                        onClick={() => void runCompare()}
                      >
                        比对
                      </button>
                    </div>

                    <div className="col" style={{ gap: 6 }}>
                      <div className="muted">多列比对（支持历史缓存 + 行/列切换；至少 2 项）。</div>
                      <div className="col" style={{ gap: 6 }}>
                        {multiCompareRefs.map((r, idx) => (
                          <div key={idx} className="row" style={{ flexWrap: 'wrap' }}>
                            <span className="muted">#{idx + 1}</span>
                            <select
                              value={r.datasetId}
                              onChange={(e) => {
                                if (!activeDatasetId) return
                                const next = [...multiCompareRefs]
                                next[idx] = { ...r, datasetId: e.target.value, index: 0 }
                                setMultiCompareRefs(activeDatasetId, next)
                              }}
                            >
                              {datasets.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name}
                                </option>
                              ))}
                            </select>
                            <select
                              value={r.axis}
                              onChange={(e) => {
                                if (!activeDatasetId) return
                                const next = [...multiCompareRefs]
                                next[idx] = { ...r, axis: e.target.value as Axis, index: 0 }
                                setMultiCompareRefs(activeDatasetId, next)
                              }}
                            >
                              <option value="col">列</option>
                              <option value="row">行</option>
                            </select>
                            {r.axis === 'col' ? (
                              <select
                                value={r.index}
                                onChange={(e) => {
                                  if (!activeDatasetId) return
                                  const next = [...multiCompareRefs]
                                  next[idx] = { ...r, index: Number(e.target.value) }
                                  setMultiCompareRefs(activeDatasetId, next)
                                }}
                              >
                                {(datasetById.get(r.datasetId)?.headers ?? []).map((h, i) => (
                                  <option key={i} value={i}>
                                    {i + 1}. {h}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                className="mono"
                                value={r.index + 1}
                                onChange={(e) => {
                                  const n = Math.max(1, Number(e.target.value || 1))
                                  if (!activeDatasetId) return
                                  const next = [...multiCompareRefs]
                                  next[idx] = { ...r, index: n - 1 }
                                  setMultiCompareRefs(activeDatasetId, next)
                                }}
                                style={{ width: 70 }}
                                title="行号（从 1 开始）"
                              />
                            )}
                            <button
                              className="danger"
                              onClick={() => {
                                if (!activeDatasetId) return
                                const next = multiCompareRefs.filter((_, i) => i !== idx)
                                setMultiCompareRefs(activeDatasetId, next)
                              }}
                            >
                              删除
                            </button>
                          </div>
                        ))}

                        <div className="row" style={{ flexWrap: 'wrap' }}>
                          <button
                            onClick={() => {
                              if (!activeDatasetId) return
                              const baseId = activeDatasetId
                              const next = [
                                ...multiCompareRefs,
                                { datasetId: baseId, axis: 'col' as Axis, index: 0 },
                              ]
                              setMultiCompareRefs(activeDatasetId, next)
                            }}
                          >
                            + 添加一项
                          </button>
                          <button className="primary" disabled={busy || multiCompareRefs.length < 2} onClick={() => void runMultiCompare()}>
                            多列比对
                          </button>
                          <button
                            disabled={!activeDatasetId || !multiCompareRefs.length}
                            onClick={() => activeDatasetId && setMultiCompareRefs(activeDatasetId, [])}
                          >
                            清空
                          </button>
                        </div>

                        <div className="muted">
                          当前选择：{multiCompareRefs.length ? multiCompareRefs.map(axisRefLabel).join('；') : '无'}
                        </div>
                      </div>
                    </div>

                    {toolState?.lastCompare ? (
                      <div className="col" style={{ gap: 8 }}>
                        <div className="kv">
                          <div className="k">交集</div>
                          <div>{toolState.lastCompare.intersection.length}</div>
                          <div className="k">A 独有</div>
                          <div>{toolState.lastCompare.aOnly.length}</div>
                          <div className="k">B 独有</div>
                          <div>{toolState.lastCompare.bOnly.length}</div>
                          <div className="k">并集</div>
                          <div>{toolState.lastCompare.union.length}</div>
                        </div>
                        <div className="row" style={{ flexWrap: 'wrap' }}>
                          <span className="muted">导出：</span>
                          <button onClick={() => exportCompare('intersection', 'csv')}>交集 CSV</button>
                          <button onClick={() => exportCompare('aOnly', 'csv')}>A独有 CSV</button>
                          <button onClick={() => exportCompare('bOnly', 'csv')}>B独有 CSV</button>
                          <button onClick={() => exportCompare('union', 'csv')}>并集 CSV</button>
                          <button onClick={() => exportCompare('intersection', 'xlsx')}>交集 XLSX</button>
                        </div>
                      </div>
                    ) : (
                      <div className="muted">提示：会先对 A/B 列做去重再计算交集/差集/并集。</div>
                    )}

                    {toolState?.lastMultiCompare ? (
                      <div className="col" style={{ gap: 8 }}>
                        <div className="kv">
                          <div className="k">共同（全交集）</div>
                          <div>{toolState.lastMultiCompare.allIntersection.length}</div>
                          <div className="k">并集</div>
                          <div>{toolState.lastMultiCompare.union.length}</div>
                          <div className="k">出现次数分布</div>
                          <div className="mono">
                            {Object.entries(toolState.lastMultiCompare.presentCountHistogram)
                              .sort((a, b) => Number(a[0]) - Number(b[0]))
                              .map(([k, v]) => (
                                <div key={k}>
                                  出现 {k} 列：{v}
                                </div>
                              ))}
                          </div>
                        </div>
                        <div className="row" style={{ flexWrap: 'wrap' }}>
                          <span className="muted">导出：</span>
                          <button onClick={() => exportMultiIntersection('csv')}>共同元素 CSV</button>
                          <button onClick={() => exportMultiIntersection('xlsx')}>共同元素 XLSX</button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {tab === 'split' ? (
                  <div className="col">
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <span className="muted">模式：</span>
                      <select value={splitMode} onChange={(e) => setSplitMode(e.target.value as any)}>
                        <option value="delimiter">分隔符</option>
                        <option value="regex">正则</option>
                      </select>
                      <span className="muted">{splitMode === 'delimiter' ? '分隔符：' : '正则：'}</span>
                      <input value={splitToken} onChange={(e) => setSplitToken(e.target.value)} style={{ width: 160 }} />
                      <button className="primary" disabled={busy || selectedCol == null} onClick={() => void runSplit()}>
                        分割并生成新数据集
                      </button>
                    </div>
                    <div className="muted">分割结果会追加新列，并保存为新的历史数据，方便对比。</div>
                  </div>
                ) : null}

                {tab === 'regex' ? (
                  <div className="col">
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <span className="muted">正则：</span>
                      <input value={regexPattern} onChange={(e) => setRegexPattern(e.target.value)} style={{ width: 220 }} />
                      <span className="muted">flags：</span>
                      <input value={regexFlags} onChange={(e) => setRegexFlags(e.target.value)} style={{ width: 70 }} />
                    </div>
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <label className="muted">
                        <input type="checkbox" checked={matchIsValid} onChange={(e) => setMatchIsValid(e.target.checked)} />{' '}
                        匹配视为“正常”（否则：不匹配为正常）
                      </label>
                      <button className="primary" disabled={busy || selectedCol == null} onClick={() => void runRegex()}>
                        校验并标记异常行
                      </button>
                    </div>
                    {toolState?.lastRegex ? (
                      <div className="kv">
                        <div className="k">总数</div>
                        <div>{toolState.lastRegex.total}</div>
                        <div className="k">异常行数</div>
                        <div>{toolState.lastRegex.invalidRowIndices.length}</div>
                      </div>
                    ) : (
                      <div className="muted">用法：选择一列后运行，异常单元格会以蓝色高亮。</div>
                    )}
                  </div>
                ) : null}

                {err ? <div className="muted" style={{ color: '#b91c1c' }}>{err}</div> : null}
              </div>

              <div style={{ borderTop: '1px solid #eef2f7', paddingTop: 10 }}>
                <div className="muted">统计面板（当前数据）</div>
                <div className="kv" style={{ marginTop: 8 }}>
                  <div className="k">数据集</div>
                  <div title={ds.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {ds.name}
                  </div>
                  <div className="k">行 / 列</div>
                  <div>
                    {ds.rows.length} / {ds.headers.length}
                  </div>
                  <div className="k">已标记重复行</div>
                  <div>{toolState?.marks.duplicateRows.length ?? 0}</div>
                  <div className="k">已标记异常行</div>
                  <div>{toolState?.marks.invalidRows.length ?? 0}</div>
                </div>
                <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
                  <button
                    onClick={() => {
                      if (!activeDatasetId) return
                      ensureToolState(activeDatasetId)
                      setToolResult(activeDatasetId, {
                        lastDedupe: toolState?.lastDedupe,
                        lastCompare: toolState?.lastCompare,
                        lastMultiCompare: toolState?.lastMultiCompare,
                        lastRegex: toolState?.lastRegex,
                        compareHighlight: undefined,
                        marks: { duplicateRows: [], invalidRows: [] },
                      })
                    }}
                    disabled={!activeDatasetId}
                  >
                    清除标记
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

