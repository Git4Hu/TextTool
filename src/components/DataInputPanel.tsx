import { useMemo, useState } from 'react'
import { workerParse } from '../lib/dataWorkerClient'
import { makeId } from '../lib/id'
import { useActiveDataset, useDataStore } from '../store/useDataStore'

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onerror = () => reject(new Error('读取文件失败'))
    r.onload = () => resolve(String(r.result ?? ''))
    r.readAsText(file)
  })
}

export function DataInputPanel() {
  const datasets = useDataStore((s) => s.datasets)
  const activeDatasetId = useDataStore((s) => s.activeDatasetId)
  const addDataset = useDataStore((s) => s.addDataset)
  const removeDataset = useDataStore((s) => s.removeDataset)
  const clearAllDatasets = useDataStore((s) => s.clearAllDatasets)
  const parseConfig = useDataStore((s) => s.parseConfig)
  const setParseConfig = useDataStore((s) => s.setParseConfig)
  const active = useActiveDataset()

  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const stats = useMemo(() => {
    if (!active) return null
    const rowCount = active.rows.length
    const colCount = active.headers.length
    return { rowCount, colCount }
  }, [active])

  async function doParse(sourceHint?: string) {
    setErr(null)
    setBusy(true)
    try {
      const res = await workerParse(text, parseConfig)
      const dsName = (name || `数据 ${new Date().toLocaleString()}`).trim()
      addDataset({
        id: makeId(),
        name: dsName,
        createdAt: Date.now(),
        headers: res.headers,
        rows: res.rows,
        sourceHint,
      })
      setName('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : '解析失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel">
      <div className="panelCard">
        <div className="panelHeader">
          <h2>数据解析</h2>
          <span className="pill">{datasets.length} 份缓存</span>
        </div>
        <div className="panelBody">
          <div className="col" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="row">
                <input
                  type="text"
                  placeholder="数据名称（可选）"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={{ width: 180 }}
                />
                <button className="primary" onClick={() => void doParse('paste')} disabled={busy || !text.trim()}>
                  解析
                </button>
              </div>
              <div className="row">
                <label className="muted">
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      void readFileAsText(f)
                        .then((t) => setText(t))
                        .catch((ex) => setErr(ex instanceof Error ? ex.message : '读取失败'))
                    }}
                  />
                </label>
              </div>
            </div>

            <textarea
              className="textInput"
              placeholder={'粘贴 CSV/表格复制内容（支持逗号/Tab/分号/|）\n例：\nname\tid\nAlice\t1'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />

            <div className="col" style={{ gap: 6 }}>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <label className="muted">
                  分隔符：
                  <select
                    value={parseConfig.delimiter}
                    onChange={(e) => setParseConfig({ delimiter: e.target.value as any })}
                    style={{ marginLeft: 6 }}
                  >
                    <option value="auto">自动</option>
                    <option value=",">逗号</option>
                    <option value="\t">Tab</option>
                    <option value=";">分号</option>
                    <option value="|">|</option>
                  </select>
                </label>
                <label className="muted">
                  <input
                    type="checkbox"
                    checked={parseConfig.hasHeaderRow}
                    onChange={(e) => setParseConfig({ hasHeaderRow: e.target.checked })}
                  />{' '}
                  首行表头
                </label>
                <label className="muted">
                  <input
                    type="checkbox"
                    checked={parseConfig.trimCells}
                    onChange={(e) => setParseConfig({ trimCells: e.target.checked })}
                  />{' '}
                  去首尾空格
                </label>
                <label className="muted">
                  <input
                    type="checkbox"
                    checked={parseConfig.mergeInnerWhitespace}
                    onChange={(e) => setParseConfig({ mergeInnerWhitespace: e.target.checked })}
                  />{' '}
                  合并空白
                </label>
                <label className="muted">
                  <input
                    type="checkbox"
                    checked={parseConfig.allowNull}
                    onChange={(e) => setParseConfig({ allowNull: e.target.checked })}
                  />{' '}
                  允许空值
                </label>
                <label className="muted">
                  <input
                    type="checkbox"
                    checked={parseConfig.transpose}
                    onChange={(e) => setParseConfig({ transpose: e.target.checked })}
                  />{' '}
                  转置
                </label>
              </div>
              {err ? <div className="muted" style={{ color: '#b91c1c' }}>{err}</div> : null}
              {stats ? (
                <div className="muted">
                  当前展示：{active?.name}（{stats.rowCount} 行 / {stats.colCount} 列）
                </div>
              ) : (
                <div className="muted">当前无数据展示</div>
              )}
            </div>

            <div style={{ borderTop: '1px solid #eef2f7', paddingTop: 10 }}>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <div className="muted">历史缓存</div>
                <div className="row">
                  <button className="danger" onClick={() => clearAllDatasets()} disabled={!datasets.length}>
                    清空缓存
                  </button>
                </div>
              </div>
              <div className="list">
                {datasets.map((d) => (
                  <div key={d.id} className={['listItem', d.id === activeDatasetId ? 'active' : ''].join(' ')}>
                    <div className="listItemTop">
                      <div className="row" style={{ gap: 8 }}>
                        <strong style={{ fontSize: 12 }}>{d.name}</strong>
                        <span className="muted">
                          {new Date(d.createdAt).toLocaleTimeString()} · {d.rows.length}x{d.headers.length}
                        </span>
                      </div>
                      <div className="row">
                        <button onClick={() => useDataStore.getState().setActiveDatasetId(d.id)}>展示</button>
                        <button className="danger" onClick={() => removeDataset(d.id)}>
                          删除
                        </button>
                      </div>
                    </div>
                    {d.sourceHint ? <div className="muted">来源：{d.sourceHint}</div> : null}
                  </div>
                ))}
                {!datasets.length ? <div className="muted">暂无历史数据</div> : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
