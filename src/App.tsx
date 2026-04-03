import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { DataInputPanel } from './components/DataInputPanel.tsx'
import { DataTablePanel } from './components/DataTablePanel.tsx'
import { ToolsPanel } from './components/ToolsPanel.tsx'
import './styles/app.css'

export default function App() {
  return (
    <div className="appRoot">
      <header className="appHeader">
        <div className="appTitle">TextTool</div>
        <div className="appSubTitle">解析 / 展示 / 比对（本地运行）</div>
      </header>

      <PanelGroup direction="horizontal" className="appBody">
        <Panel defaultSize={26} minSize={18}>
          <DataInputPanel />
        </Panel>
        <PanelResizeHandle className="resizeHandle" />
        <Panel defaultSize={48} minSize={28}>
          <DataTablePanel />
        </Panel>
        <PanelResizeHandle className="resizeHandle" />
        <Panel defaultSize={26} minSize={18}>
          <ToolsPanel />
        </Panel>
      </PanelGroup>
    </div>
  )
}
