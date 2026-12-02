import { memo, useRef, useState } from 'react'
import { Captions, Download, PanelLeftClose, Plus, Search, Sparkles, Type, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FPS, timecode, type Media, type TextOverlay, type Transition } from '../../state/model.ts'
import { useEditor } from '../../state/store.ts'
import { exportSRT } from '../../domain/timeline/subtitles.ts'
import { MediaBin } from '../MediaBin/MediaBin.tsx'
import type { SidebarTab } from './ToolSidebar.tsx'

export const KAIRO_DND_MIME = 'application/x-kairo-preset'

const TEXT_PRESETS: Array<{ id: string; label: string; desc: string; text: TextOverlay }> = [
  {
    id: 'text',
    label: 'Text Overlay',
    desc: 'Drag onto timeline or click to insert; customize style in Inspector',
    text: { text: 'Text', fontSize: 48, color: '#ffffff', align: 'center', bold: true },
  },
]

const TRANSITION_PRESETS: Array<{ id: Transition['type']; label: string; category: 'Dissolve' | 'Wipe'; desc: string }> = [
  { id: 'crossfade', label: 'Cross Dissolve', category: 'Dissolve', desc: 'Smooth opacity blend' },
  { id: 'fade-black', label: 'Fade to Black', category: 'Dissolve', desc: 'Dip through #050607' },
  { id: 'wipe-left', label: 'Wipe Left', category: 'Wipe', desc: 'Horizontal reveal left' },
  { id: 'wipe-right', label: 'Wipe Right', category: 'Wipe', desc: 'Horizontal reveal right' },
  { id: 'slide-left', label: 'Slide In', category: 'Wipe', desc: 'Motion slide entry' },
]

const EFFECT_PRESETS: Array<{
  id: string
  label: string
  category: 'Color' | 'Tone'
  previewFilter: string
  color: { preset?: 'none' | 'bw' | 'warm' | 'cool' | 'vintage'; contrast?: number; brightness?: number; saturation?: number }
}> = [
  { id: 'bw', label: 'B&W Mono', category: 'Tone', previewFilter: 'grayscale(1)', color: { preset: 'bw', contrast: 1.1 } },
  { id: 'warm', label: 'Warm Amber', category: 'Color', previewFilter: 'sepia(0.25) saturate(1.15)', color: { preset: 'warm', saturation: 1.15 } },
  { id: 'cool', label: 'Cool Slate', category: 'Color', previewFilter: 'hue-rotate(15deg) saturate(0.9)', color: { preset: 'cool', saturation: 0.9 } },
  { id: 'vintage', label: 'Vintage Film', category: 'Tone', previewFilter: 'sepia(0.4) contrast(0.95)', color: { preset: 'vintage', contrast: 0.95 } },
  { id: 'punch', label: 'High Contrast', category: 'Tone', previewFilter: 'contrast(1.25) saturate(1.1)', color: { preset: 'none', contrast: 1.25, saturation: 1.1 } },
]

export const LibraryDrawer = memo(function LibraryDrawer({
  tab,
  media,
  playheadFrame,
  onAdd,
  onCollapse,
}: {
  tab: SidebarTab
  media: Media[]
  playheadFrame: number
  onAdd: (item: Media) => void
  onCollapse: () => void
}) {
  const [query, setQuery] = useState('')
  const [transCat, setTransCat] = useState<'All' | 'Dissolve' | 'Wipe'>('All')
  const srtInputRef = useRef<HTMLInputElement>(null)
  const project = useEditor(state => state.project)
  const selected = useEditor(state => state.selected)
  const dispatch = useEditor(state => state.dispatch)
  const importSRT = useEditor(state => state.importSRT)
  const addTextClip = useEditor(state => state.addTextClip)
  const select = useEditor(state => state.select)

  if (tab === 'media') {
    return <MediaBin assets={project.assets} media={media} add={onAdd} onCollapse={onCollapse} />
  }

  if (tab === 'audio') {
    const audioOnly = media.filter(m => m.kind === 'audio')
    return <MediaBin assets={project.assets} media={audioOnly} add={onAdd} onCollapse={onCollapse} title="Audio" />
  }

  return (
    <aside className="media-panel" aria-label={`${tab} library`}>
      <div className="panel-heading">
        <h2 style={{ textTransform: 'capitalize' }}>{tab}</h2>
        <Button variant="ghost" size="icon-sm" title="Collapse panel" aria-label="Collapse panel" onClick={onCollapse}>
          <PanelLeftClose size={15} />
        </Button>
      </div>

      {tab === 'text' && (
        <div className="library-body">
          <p className="library-hint">Drag a text preset onto the timeline or click to insert at playhead.</p>
          <div className="preset-grid">
            {TEXT_PRESETS.map(p => (
              <div
                key={p.id}
                draggable
                className="preset-card"
                onDragStart={e => {
                  e.dataTransfer.setData(KAIRO_DND_MIME, JSON.stringify({ kind: 'text', text: p.text }))
                }}
                onClick={() => addTextClip(playheadFrame, p.text)}
              >
                <div className="preset-thumb text-thumb">
                  <Type size={18} />
                </div>
                <div className="preset-meta">
                  <strong>{p.label}</strong>
                  <small>{p.desc}</small>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'transitions' && (
        <div className="library-body">
          <label className="search">
            <Search size={14} />
            <input
              type="search"
              placeholder="Search transitions"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </label>
          <div className="filters">
            {(['All', 'Dissolve', 'Wipe'] as const).map(cat => (
              <Button
                key={cat}
                variant={transCat === cat ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setTransCat(cat)}
              >
                {cat}
              </Button>
            ))}
          </div>
          <p className="library-hint">Drag onto a clip edge or click to apply to selected clip.</p>
          <div className="preset-grid">
            {TRANSITION_PRESETS.filter(
              t =>
                (transCat === 'All' || t.category === transCat) &&
                t.label.toLowerCase().includes(query.toLowerCase()),
            ).map(t => (
              <div
                key={t.id}
                draggable
                className="preset-card transition-card"
                onDragStart={e => {
                  e.dataTransfer.setData(
                    KAIRO_DND_MIME,
                    JSON.stringify({ kind: 'transition', transition: { type: t.id, durationFrames: 15 } }),
                  )
                }}
                onClick={() => {
                  const clip = project.clips.find(c => c.id === selected)
                  if (!clip) return
                  void dispatch({
                    type: 'clip-style',
                    clipId: clip.id,
                    fadeIn: clip.fadeIn ?? 0,
                    fadeOut: clip.fadeOut ?? 0,
                    opacity: clip.opacity,
                    scale: clip.scale ?? 1,
                    x: clip.x ?? 0,
                    y: clip.y ?? 0,
                    speed: clip.speed ?? 1,
                    rotation: clip.rotation ?? 0,
                    crop: clip.crop,
                    fitMode: clip.fitMode,
                    color: clip.color,
                    text: clip.text,
                    keyframes: clip.keyframes,
                    transitionIn: { type: t.id, durationFrames: 15 },
                    transitionOut: clip.transitionOut,
                  })
                }}
              >
                <div className={`preset-thumb transition-thumb transition-preview-${t.id}`}>
                  <span className="trans-layer-a" />
                  <span className="trans-layer-b" />
                </div>
                <div className="preset-meta">
                  <strong>{t.label}</strong>
                  <small>{t.desc}</small>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'effects' && (
        <div className="library-body">
          <label className="search">
            <Search size={14} />
            <input
              type="search"
              placeholder="Search effects"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </label>
          <p className="library-hint">Drag onto any video clip or click to apply to selected clip.</p>
          <div className="preset-grid">
            {EFFECT_PRESETS.filter(ef => ef.label.toLowerCase().includes(query.toLowerCase())).map(ef => (
              <div
                key={ef.id}
                draggable
                className="preset-card"
                onDragStart={e => {
                  e.dataTransfer.setData(KAIRO_DND_MIME, JSON.stringify({ kind: 'effect', color: ef.color }))
                }}
                onClick={() => {
                  const clip = project.clips.find(c => c.id === selected)
                  if (!clip) return
                  void dispatch({
                    type: 'clip-style',
                    clipId: clip.id,
                    fadeIn: clip.fadeIn ?? 0,
                    fadeOut: clip.fadeOut ?? 0,
                    opacity: clip.opacity,
                    scale: clip.scale ?? 1,
                    x: clip.x ?? 0,
                    y: clip.y ?? 0,
                    speed: clip.speed ?? 1,
                    rotation: clip.rotation ?? 0,
                    crop: clip.crop,
                    fitMode: clip.fitMode,
                    color: ef.color,
                    text: clip.text,
                    keyframes: clip.keyframes,
                    transitionIn: clip.transitionIn,
                    transitionOut: clip.transitionOut,
                  })
                }}
              >
                <div className="preset-thumb effect-thumb" style={{ filter: ef.previewFilter }}>
                  <Sparkles size={16} />
                </div>
                <div className="preset-meta">
                  <strong>{ef.label}</strong>
                  <small>{ef.category}</small>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'captions' && (
        <div className="library-body">
          <div style={{ display: 'flex', gap: 6 }}>
            <Button
              variant="outline"
              size="sm"
              className="flex-1 gap-1"
              onClick={() => {
                void (async () => {
                  let subTrack = project.tracks.find(t => t.kind === 'subtitle' && !t.locked)
                  if (!subTrack) {
                    const trackId = crypto.randomUUID()
                    const ok = await dispatch({ type: 'add-track', trackId, kind: 'subtitle' })
                    if (!ok) return
                    subTrack = { id: trackId, kind: 'subtitle' }
                  }
                  await dispatch({
                    type: 'add',
                    clip: {
                      id: crypto.randomUUID(),
                      kind: 'subtitle',
                      trackId: subTrack.id,
                      mediaId: '',
                      at: playheadFrame,
                      offset: 0,
                      length: FPS * 2,
                      volume: 0,
                      text: { text: 'New caption', fontSize: 28, color: '#ffffff', bgColor: 'rgba(0,0,0,0.68)', align: 'center' },
                    },
                  })
                })()
              }}
            >
              <Plus size={13} /> Add Cue
            </Button>
            <Button variant="outline" size="sm" onClick={() => srtInputRef.current?.click()} title="Import SRT/VTT">
              <Upload size={13} />
            </Button>
            <Button
              variant="outline"
              size="sm"
              title="Export SRT"
              onClick={() => {
                const srt = exportSRT(project.clips, FPS)
                const blob = new Blob([srt], { type: 'text/plain' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `${project.name || 'captions'}.srt`
                a.click()
                URL.revokeObjectURL(url)
              }}
            >
              <Download size={13} />
            </Button>
            <input
              ref={srtInputRef}
              type="file"
              hidden
              accept=".srt,.vtt,text/plain"
              onChange={e => {
                const file = e.currentTarget.files?.[0]
                if (file) void file.text().then(text => importSRT(text))
                e.currentTarget.value = ''
              }}
            />
          </div>

          <div className="caption-list">
            {project.clips
              .filter(c => c.kind === 'subtitle')
              .sort((a, b) => a.at - b.at)
              .map(c => (
                <button
                  key={c.id}
                  type="button"
                  className={`caption-item ${selected === c.id ? 'active' : ''}`}
                  onClick={() => select(c.id)}
                >
                  <Captions size={13} />
                  <div className="caption-item-meta">
                    <span className="technical">{timecode(c.at)}</span>
                    <strong>{c.text?.text || 'Caption'}</strong>
                  </div>
                </button>
              ))}
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <div className="drawer-section">
          <div style={{ fontSize: 12, color: 'var(--quiet)', lineHeight: 1.5 }}>
            Local browser exports run on CPU in a background Web Worker using WebCodecs.
          </div>
        </div>
      )}
    </aside>
  )
})
