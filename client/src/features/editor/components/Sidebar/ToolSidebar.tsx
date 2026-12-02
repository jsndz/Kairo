import { memo } from 'react'
import { AudioLines, Captions, Film, Settings, Sparkles, Type, Wand2 } from 'lucide-react'

export type SidebarTab = 'media' | 'text' | 'audio' | 'transitions' | 'effects' | 'captions' | 'settings'

const ITEMS: Array<{ id: SidebarTab; label: string; icon: typeof Film }> = [
  { id: 'media', label: 'Media', icon: Film },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'audio', label: 'Audio', icon: AudioLines },
  { id: 'transitions', label: 'Transitions', icon: Wand2 },
  { id: 'effects', label: 'Effects', icon: Sparkles },
  { id: 'captions', label: 'Captions', icon: Captions },
]

export const ToolSidebar = memo(function ToolSidebar({
  activeTab,
  collapsed,
  onSelectTab,
}: {
  activeTab: SidebarTab
  collapsed: boolean
  onSelectTab: (tab: SidebarTab) => void
}) {
  return (
    <nav className="tool-rail" aria-label="Editor tools">
      {ITEMS.map(item => {
        const Icon = item.icon
        const isActive = !collapsed && activeTab === item.id
        return (
          <button
            key={item.id}
            type="button"
            className={`tool-rail-btn ${isActive ? 'active' : ''}`}
            title={item.label}
            aria-label={item.label}
            aria-pressed={isActive}
            onClick={() => onSelectTab(item.id)}
          >
            <Icon size={17} />
            <span>{item.label}</span>
          </button>
        )
      })}
      <button
        type="button"
        className={`tool-rail-btn ${!collapsed && activeTab === 'settings' ? 'active' : ''}`}
        style={{ marginTop: 'auto' }}
        title="Settings"
        aria-label="Settings"
        aria-pressed={!collapsed && activeTab === 'settings'}
        onClick={() => onSelectTab('settings')}
      >
        <Settings size={17} />
        <span>Settings</span>
      </button>
    </nav>
  )
})
