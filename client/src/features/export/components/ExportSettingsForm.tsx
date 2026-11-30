import { useState } from 'react'
import {
  AlertCircle,
  Film,
  Sparkles,
  Check,
  Cpu,
  Zap,
  HelpCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useExportStore } from '../state/useExportStore.ts'
import type { FrameRate, Quality, Resolution } from '../domain/types.ts'
import { duration, type Clip, type Media, type Track } from '../../editor/state/model.ts'

type Props = {
  revision: number
  clipsCount: number
  hasIncompleteAssets: boolean
  projectId?: string
  clips?: Clip[]
  tracks?: Track[]
  media?: Media[]
}

export function ExportSettingsForm({
  revision,
  clipsCount,
  hasIncompleteAssets,
  projectId,
  clips,
  tracks,
  media,
}: Props) {
  const settings = useExportStore(state => state.settings)
  const updateSettings = useExportStore(state => state.updateSettings)
  const startExport = useExportStore(state => state.startExport)
  const isSubmitting = useExportStore(state => state.isSubmitting)
  const checkPreflight = useExportStore(state => state.checkPreflight)
  const accelerationMode = useExportStore(state => state.accelerationMode)
  const error = useExportStore(state => state.error)

  const preflight = checkPreflight(clipsCount, hasIncompleteAssets)
  const [filenameInput, setFilenameInput] = useState(settings.filename)

  const handleFilenameBlur = () => {
    let clean = filenameInput.trim()
    if (!clean) clean = 'export.mp4'
    if (!clean.toLowerCase().endsWith('.mp4')) clean += '.mp4'
    setFilenameInput(clean)
    updateSettings({ filename: clean })
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    handleFilenameBlur()
    void startExport({
      revision,
      clipsCount,
      hasIncompleteAssets,
      projectId,
      clips,
      tracks,
      media,
    })
  }

  const isLocalUnsupported = accelerationMode === 'unsupported'
  const totalSec = duration(clips ?? []) / 30
  const mbps =
    settings.resolution === '4k'
      ? settings.quality === 'high'
        ? 35
        : 20
      : settings.resolution === '1080p'
        ? settings.quality === 'high'
          ? 12
          : 8
        : settings.quality === 'high'
          ? 6
          : 4
  const estMB = ((totalSec * mbps) / 8).toFixed(1)

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      {/* Preflight Warning or Error */}
      {(!preflight.valid || error) && (
        <div className="flex items-start gap-3 p-3 bg-accent-sunset-soft/10 border border-accent-sunset-soft/30 rounded-sm text-accent-sunset-soft text-xs">
          <AlertCircle size={16} className="shrink-0 mt-0.5 text-accent-sunset-soft" />
          <span>{error || preflight.warning}</span>
        </div>
      )}

      {/* Filename Input */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="export-filename" className="text-xs font-medium text-body">
          File Name
        </label>
        <div className="flex items-center bg-canvas border border-canvas-mid rounded-sm px-3 py-1.5 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
          <input
            id="export-filename"
            type="text"
            value={filenameInput}
            onChange={e => setFilenameInput(e.target.value)}
            onBlur={handleFilenameBlur}
            placeholder="export.mp4"
            className="w-full bg-transparent text-sm text-foreground placeholder-body-mid focus:outline-hidden"
          />
        </div>
      </div>

      {/* Export Method Selection */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-body">Export Method</label>
        <div className="grid grid-cols-2 gap-2">
          {/* Server Rendering */}
          <button
            type="button"
            onClick={() => updateSettings({ method: 'server' })}
            className={`flex items-center justify-between p-3 rounded-sm border text-xs text-left transition-all ${
              settings.method === 'server'
                ? 'border-accent-twilight/80 bg-accent-twilight/15 text-accent-twilight'
                : 'border-hairline bg-canvas/60 text-body hover:border-canvas-mid hover:text-foreground'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Sparkles
                size={16}
                className={settings.method === 'server' ? 'text-accent-twilight' : 'text-body'}
              />
              <div>
                <div className="font-semibold">Server Cloud</div>
                <div className="text-[10px] text-body">FFmpeg background worker</div>
              </div>
            </div>
            {settings.method === 'server' && <Check size={14} className="text-accent-twilight shrink-0" />}
          </button>

          {/* Local In-Browser Rendering */}
          <button
            type="button"
            disabled={isLocalUnsupported}
            onClick={() => updateSettings({ method: 'local' })}
            className={`flex items-center justify-between p-3 rounded-sm border text-xs text-left transition-all ${
              isLocalUnsupported
                ? 'border-hairline/50 bg-canvas/30 text-body-mid cursor-not-allowed opacity-60'
                : settings.method === 'local'
                  ? 'border-accent-breeze/80 bg-accent-breeze/15 text-accent-breeze'
                  : 'border-hairline bg-canvas/60 text-body hover:border-canvas-mid hover:text-foreground'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {accelerationMode === 'hardware' ? (
                <Zap size={16} className="text-accent-breeze shrink-0" />
              ) : accelerationMode === 'software' ? (
                <Cpu size={16} className="text-accent-sunset-soft shrink-0" />
              ) : (
                <HelpCircle size={16} className="text-body-mid shrink-0" />
              )}
              <div className="min-w-0">
                <div className="font-semibold flex items-center gap-1.5 truncate">
                  <span>Local Browser</span>
                </div>
                <div className="text-[10px] truncate">
                  {accelerationMode === 'hardware' ? (
                    <span className="text-accent-breeze font-mono">GPU Hardware</span>
                  ) : accelerationMode === 'software' ? (
                    <span className="text-accent-sunset-soft font-mono">CPU Software</span>
                  ) : accelerationMode === 'checking' ? (
                    <span className="text-body">Probing GPU…</span>
                  ) : (
                    <span className="text-destructive">Unsupported</span>
                  )}
                </div>
              </div>
            </div>
            {settings.method === 'local' && (
              <Check size={14} className="text-accent-breeze shrink-0" />
            )}
          </button>
        </div>
      </div>

      {/* Resolution Selector */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-body">Resolution</label>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: '720p', label: '720p HD', desc: '1280 × 720' },
              { id: '1080p', label: '1080p FHD', desc: '1920 × 1080' },
              { id: '4k', label: '4K UHD', desc: '3840 × 2160' },
            ] as const
          ).map(res => (
            <button
              type="button"
              key={res.id}
              onClick={() => updateSettings({ resolution: res.id as Resolution })}
              className={`flex flex-col items-center justify-center p-2.5 rounded-sm border text-xs transition-all ${
                settings.resolution === res.id
                  ? 'border-accent-twilight bg-accent-twilight/10 text-foreground font-medium'
                  : 'border-hairline bg-canvas text-body hover:border-canvas-mid hover:text-foreground'
              }`}
            >
              <span>{res.label}</span>
              <span className="text-[10px] text-body-mid font-mono mt-0.5">{res.desc}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Frame Rate & Quality Grid */}
      <div className="grid grid-cols-2 gap-4">
        {/* Frame Rate */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-body">Frame Rate</label>
          <div className="flex gap-1.5 bg-canvas p-1 rounded-sm border border-hairline">
            {([24, 30, 60] as const).map(fps => (
              <button
                type="button"
                key={fps}
                onClick={() => updateSettings({ frameRate: fps as FrameRate })}
                className={`flex-1 py-1 text-xs rounded-sm transition-colors ${
                  settings.frameRate === fps
                    ? 'bg-canvas-soft text-foreground font-semibold'
                    : 'text-body hover:text-foreground'
                }`}
              >
                {fps} fps
              </button>
            ))}
          </div>
        </div>

        {/* Quality */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-body">Quality</label>
          <div className="flex gap-1.5 bg-canvas p-1 rounded-sm border border-hairline">
            {(
              [
                { id: 'standard', label: 'Standard' },
                { id: 'high', label: 'High' },
              ] as const
            ).map(q => (
              <button
                type="button"
                key={q.id}
                onClick={() => updateSettings({ quality: q.id as Quality })}
                className={`flex-1 py-1 text-xs rounded-sm transition-colors ${
                  settings.quality === q.id
                    ? 'bg-canvas-soft text-foreground font-semibold'
                    : 'text-body hover:text-foreground'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Submit Button */}
      <div className="flex items-center justify-between text-xs text-body-mid pt-1">
        <span>Estimated output size</span>
        <span className="technical">~{estMB} MB ({totalSec.toFixed(1)}s)</span>
      </div>
      <div className="pt-2">
        <Button
          type="submit"
          disabled={!preflight.valid || isSubmitting}
          className="w-full font-medium"
        >
          {isSubmitting ? (
            'Preparing Export…'
          ) : (
            <span className="flex items-center justify-center gap-2">
              <Film size={16} />
              {settings.method === 'local' ? 'Export in Browser' : 'Start Cloud Export'}
            </span>
          )}
        </Button>
      </div>
    </form>
  )
}
