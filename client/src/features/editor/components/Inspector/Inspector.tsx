import { memo, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { AudioLines, Captions, Film, Lock, LockOpen, SlidersHorizontal, Type } from 'lucide-react'
import { FPS, MAX_FRAMES, timecode, trackKind, type Clip, type Media, type Transition } from '../../state/model.ts'
import type { Edit } from '../../state/operations.ts'
import { useEditor } from '../../state/store.ts'
import { importMedia } from '../../media/mediaManager.ts'
import { NumberField } from './NumberField.tsx'

function buildClipStyle(
  clip: Clip,
  patch: Partial<Extract<Edit, { type: 'clip-style' }>>,
): Extract<Edit, { type: 'clip-style' }> {
  return {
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
    transitionIn: clip.transitionIn,
    transitionOut: clip.transitionOut,
    ...patch,
  }
}

export const Inspector = memo(function Inspector({ media }: { media: Media[] }) {
  const clip = useEditor(state => state.project.clips.find(item => item.id === state.selected))
  const selectedIds = useEditor(state => state.selectedIds)
  const duplicateSelected = useEditor(state => state.duplicateSelected)
  const remove = useEditor(state => state.remove)
  const asset = useEditor(state => (clip && clip.mediaId ? state.project.assets[clip.mediaId] : undefined))
  const tracks = useEditor(state => state.project.tracks)
  const dispatch = useEditor(state => state.dispatch)
  const owner = useEditor(state => (clip ? state.owners[clip.id] : undefined))
  const ownershipState = useEditor(state => (clip ? state.ownershipStates[clip.id] : undefined))
  const myClientId = useEditor(state => state.myClientId)
  const preserveClip = useEditor(state => state.preserveClip)
  const detachAudio = useEditor(state => state.detachAudio)
  const missing = asset && !media.some(item => item.id === asset.id)
  const input = useRef<HTMLInputElement>(null)
  const canPreserve = Boolean(clip && (!owner || (myClientId && owner === myClientId)))
  const isPreserved = Boolean(ownershipState?.preserved)

  const isVirtual = Boolean(clip && (clip.kind === 'text' || clip.kind === 'subtitle'))
  const kind = asset?.kind ?? (clip?.kind === 'subtitle' ? 'subtitle' : clip?.kind === 'text' ? 'text' : 'video')
  const assetFrames = asset?.frames ?? MAX_FRAMES
  const expectedTrackKind =
    kind === 'subtitle' ? 'subtitle' : kind === 'text' ? 'video' : trackKind(asset?.kind ?? 'video')

  return (
    <aside className="inspector-panel" aria-label="Clip inspector">
      <div className="panel-heading">
        <h2>Inspector</h2>
        <SlidersHorizontal size={16} />
      </div>
      {selectedIds.length > 1 ? (
        <div className="inspector-group">
          <h3>{selectedIds.length} Clips Selected</h3>
          <p className="media-empty" style={{ padding: 0 }}>
            Drag any selected clip on the timeline to move the group together.
          </p>
          <Button variant="outline" size="sm" className="w-full justify-start" onClick={duplicateSelected}>
            Duplicate Selected (Ctrl+D)
          </Button>
          <Button variant="destructive" size="sm" className="w-full justify-start" onClick={remove}>
            Delete Selected (Del)
          </Button>
        </div>
      ) : clip && (asset || isVirtual) ? (
        <>
          <div className="inspector-asset">
            <span className={'inspector-icon ' + kind}>
              {kind === 'audio' ? (
                <AudioLines size={18} />
              ) : kind === 'subtitle' ? (
                <Captions size={18} />
              ) : kind === 'text' ? (
                <Type size={18} />
              ) : (
                <Film size={18} />
              )}
            </span>
            <div className="media-details">
              <strong>{asset?.name ?? clip.text?.text ?? 'Overlay'}</strong>
              <small>
                {kind} clip · {timecode(clip.length)}
              </small>
            </div>
          </div>
          {missing && asset && (
            <div className="inspector-group">
              <p role="status">Media unavailable. Relink the original file to restore playback.</p>
              <Button variant="outline" onClick={() => input.current?.click()}>
                Relink media
              </Button>
              <input
                ref={input}
                type="file"
                hidden
                accept={asset.kind === 'video' ? 'video/*' : asset.kind === 'audio' ? 'audio/*' : 'image/*'}
                onChange={event => {
                  const file = event.currentTarget.files?.[0]
                  if (file) void importMedia([file], asset)
                  event.currentTarget.value = ''
                }}
              />
            </div>
          )}

          {isVirtual && (
            <div className="inspector-group" key={clip.id + '-text'}>
              <h3>{clip.kind === 'subtitle' ? 'Caption' : 'Title Text'}</h3>
              <label className="number-field">
                <span>Text</span>
                <input
                  type="text"
                  className="number-input"
                  value={clip.text?.text ?? ''}
                  onChange={e =>
                    void dispatch(
                      buildClipStyle(clip, {
                        text: { ...clip.text, text: e.target.value },
                      }),
                    )
                  }
                />
              </label>
              <NumberField
                label="Font size"
                value={clip.text?.fontSize ?? (clip.kind === 'subtitle' ? 28 : 48)}
                min={12}
                max={160}
                step={2}
                unit="px"
                change={value =>
                  void dispatch(
                    buildClipStyle(clip, {
                      text: { text: clip.text?.text ?? '', ...clip.text, fontSize: Math.round(value) },
                    }),
                  )
                }
              />
              <label className="number-field">
                <span>Color</span>
                <input
                  type="color"
                  value={clip.text?.color ?? '#ffffff'}
                  onChange={e =>
                    void dispatch(
                      buildClipStyle(clip, {
                        text: { text: clip.text?.text ?? '', ...clip.text, color: e.target.value },
                      }),
                    )
                  }
                />
              </label>
              <label className="number-field">
                <span>Align</span>
                <select
                  aria-label="Text align"
                  className="number-input"
                  value={clip.text?.align ?? 'center'}
                  onChange={e =>
                    void dispatch(
                      buildClipStyle(clip, {
                        text: {
                          text: clip.text?.text ?? '',
                          ...clip.text,
                          align: e.target.value as 'left' | 'center' | 'right',
                        },
                      }),
                    )
                  }
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </label>
              <label className="number-field">
                <span>Bold</span>
                <input
                  type="checkbox"
                  checked={Boolean(clip.text?.bold)}
                  onChange={e =>
                    void dispatch(
                      buildClipStyle(clip, {
                        text: { text: clip.text?.text ?? '', ...clip.text, bold: e.target.checked },
                      }),
                    )
                  }
                />
              </label>
            </div>
          )}

          <div className="inspector-group" key={clip.id}>
            <h3>Timing</h3>
            <label className="number-field">
              <span>Track</span>
              <select
                aria-label="Track"
                className="number-input"
                value={clip.trackId}
                onChange={event =>
                  void dispatch({ type: 'move', clipId: clip.id, trackId: event.target.value, at: clip.at })
                }
              >
                {tracks
                  .filter(track => track.kind === expectedTrackKind)
                  .map((track, i) => (
                    <option key={track.id} value={track.id}>
                      {track.name || `${track.kind} ${i + 1}`}
                    </option>
                  ))}
              </select>
            </label>
            <NumberField
              label="Timeline start"
              value={clip.at / FPS}
              max={(MAX_FRAMES - clip.length) / FPS}
              step={0.001}
              change={value =>
                void dispatch({
                  type: 'move',
                  clipId: clip.id,
                  trackId: clip.trackId,
                  at: Math.round(value * FPS),
                })
              }
            />
            {!isVirtual && (
              <NumberField
                label="Source in"
                value={clip.offset / FPS}
                max={(assetFrames - 1) / FPS}
                step={0.001}
                change={value => {
                  const offset = Math.round(value * FPS)
                  void dispatch({
                    type: 'trim',
                    clipId: clip.id,
                    at: clip.at,
                    offset,
                    length: Math.min(clip.length, assetFrames - offset),
                  })
                }}
              />
            )}
            <NumberField
              label="Duration"
              value={clip.length / FPS}
              min={1 / FPS}
              max={Math.min(assetFrames - clip.offset, MAX_FRAMES - clip.at) / FPS}
              step={0.001}
              change={value =>
                void dispatch({
                  type: 'trim',
                  clipId: clip.id,
                  at: clip.at,
                  offset: clip.offset,
                  length: Math.round(value * FPS),
                })
              }
            />
          </div>

          {!isVirtual && (
            <div className="inspector-group" key={clip.id + '-audio'}>
              <h3>Audio</h3>
              <NumberField
                key={clip.id}
                label="Volume"
                value={Math.round(clip.volume * 100)}
                max={100}
                unit="%"
                slider
                onReset={() => void dispatch({ type: 'volume', clipId: clip.id, volume: 1 })}
                change={value => void dispatch({ type: 'volume', clipId: clip.id, volume: value / 100 })}
              />
              <NumberField
                label="Fade in"
                value={(clip.fadeIn ?? 0) / FPS}
                min={0}
                max={clip.length / FPS}
                step={0.1}
                unit="s"
                change={value => void dispatch(buildClipStyle(clip, { fadeIn: Math.round(value * FPS) }))}
              />
              <NumberField
                label="Fade out"
                value={(clip.fadeOut ?? 0) / FPS}
                min={0}
                max={clip.length / FPS}
                step={0.1}
                unit="s"
                change={value => void dispatch(buildClipStyle(clip, { fadeOut: Math.round(value * FPS) }))}
              />
              {asset?.kind === 'video' && (
                <Button variant="outline" size="sm" className="w-full justify-start gap-2" onClick={detachAudio}>
                  <AudioLines size={14} />
                  Detach Audio (Ctrl+Shift+A)
                </Button>
              )}
            </div>
          )}

          <div className="inspector-group" key={clip.id + '-transform'}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3>Transform & Speed</h3>
              <Button
                variant="ghost"
                size="sm"
                title="Reset transform and speed"
                onClick={() =>
                  void dispatch(
                    buildClipStyle(clip, { opacity: 1, scale: 1, x: 0, y: 0, rotation: 0, speed: 1 }),
                  )
                }
              >
                Reset
              </Button>
            </div>
            {!isVirtual && (
              <NumberField
                label="Speed"
                value={clip.speed ?? 1}
                min={0.25}
                max={4}
                step={0.25}
                unit="x"
                change={value => void dispatch(buildClipStyle(clip, { speed: value }))}
              />
            )}
            {kind !== 'audio' && (
              <>
                <NumberField
                  label="Opacity"
                  value={Math.round((clip.opacity ?? 1) * 100)}
                  min={0}
                  max={100}
                  unit="%"
                  slider
                  onReset={() => void dispatch(buildClipStyle(clip, { opacity: 1 }))}
                  change={value => void dispatch(buildClipStyle(clip, { opacity: value / 100 }))}
                />
                <NumberField
                  label="Scale"
                  value={clip.scale ?? 1}
                  min={0.1}
                  max={4}
                  step={0.05}
                  unit="x"
                  slider
                  onReset={() => void dispatch(buildClipStyle(clip, { scale: 1 }))}
                  change={value => void dispatch(buildClipStyle(clip, { scale: value }))}
                />
                <NumberField
                  label="Rotation"
                  value={clip.rotation ?? 0}
                  min={-360}
                  max={360}
                  step={5}
                  unit="°"
                  slider
                  onReset={() => void dispatch(buildClipStyle(clip, { rotation: 0 }))}
                  change={value => void dispatch(buildClipStyle(clip, { rotation: value }))}
                />
                <NumberField
                  label="Offset X"
                  value={clip.x ?? 0}
                  min={-1920}
                  max={1920}
                  step={5}
                  unit="px"
                  change={value => void dispatch(buildClipStyle(clip, { x: Math.round(value) }))}
                />
                <NumberField
                  label="Offset Y"
                  value={clip.y ?? 0}
                  min={-1080}
                  max={1080}
                  step={5}
                  unit="px"
                  change={value => void dispatch(buildClipStyle(clip, { y: Math.round(value) }))}
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full justify-start"
                  onClick={() =>
                    void dispatch(
                      buildClipStyle(clip, {
                        keyframes: {
                          ...clip.keyframes,
                          scale: [
                            { frame: 0, value: clip.scale ?? 1, easing: 'ease-out' },
                            { frame: Math.max(1, clip.length - 1), value: (clip.scale ?? 1) * 1.15, easing: 'ease-out' },
                          ],
                        },
                      }),
                    )
                  }
                >
                  Animate Scale (Keyframe In → Out)
                </Button>
              </>
            )}
          </div>

          {kind !== 'audio' && !isVirtual && (
            <>
              <div className="inspector-group" key={clip.id + '-crop'}>
                <h3>Crop & Color</h3>
                <label className="number-field">
                  <span>Fit mode</span>
                  <select
                    aria-label="Fit mode"
                    className="number-input"
                    value={clip.fitMode ?? 'contain'}
                    onChange={e =>
                      void dispatch(
                        buildClipStyle(clip, { fitMode: e.target.value as 'contain' | 'cover' | 'fill' }),
                      )
                    }
                  >
                    <option value="contain">Contain</option>
                    <option value="cover">Cover</option>
                    <option value="fill">Fill</option>
                  </select>
                </label>
                <NumberField
                  label="Crop top"
                  value={Math.round((clip.crop?.top ?? 0) * 100)}
                  min={0}
                  max={45}
                  unit="%"
                  change={value =>
                    void dispatch(buildClipStyle(clip, { crop: { ...clip.crop, top: value / 100 } }))
                  }
                />
                <NumberField
                  label="Crop bottom"
                  value={Math.round((clip.crop?.bottom ?? 0) * 100)}
                  min={0}
                  max={45}
                  unit="%"
                  change={value =>
                    void dispatch(buildClipStyle(clip, { crop: { ...clip.crop, bottom: value / 100 } }))
                  }
                />
                <label className="number-field">
                  <span>Color preset</span>
                  <select
                    aria-label="Color preset"
                    className="number-input"
                    value={clip.color?.preset ?? 'none'}
                    onChange={e =>
                      void dispatch(
                        buildClipStyle(clip, {
                          color: { ...clip.color, preset: e.target.value as 'none' | 'bw' | 'warm' | 'cool' | 'vintage' },
                        }),
                      )
                    }
                  >
                    <option value="none">None</option>
                    <option value="bw">B&W</option>
                    <option value="warm">Warm</option>
                    <option value="cool">Cool</option>
                    <option value="vintage">Vintage</option>
                  </select>
                </label>
                <NumberField
                  label="Brightness"
                  value={Math.round((clip.color?.brightness ?? 0) * 100)}
                  min={-100}
                  max={100}
                  step={5}
                  unit="%"
                  slider
                  onReset={() => void dispatch(buildClipStyle(clip, { color: { ...clip.color, brightness: 0 } }))}
                  change={value =>
                    void dispatch(buildClipStyle(clip, { color: { ...clip.color, brightness: value / 100 } }))
                  }
                />
                <NumberField
                  label="Contrast"
                  value={Math.round((clip.color?.contrast ?? 1) * 100)}
                  min={0}
                  max={200}
                  step={5}
                  unit="%"
                  slider
                  onReset={() => void dispatch(buildClipStyle(clip, { color: { ...clip.color, contrast: 1 } }))}
                  change={value =>
                    void dispatch(buildClipStyle(clip, { color: { ...clip.color, contrast: value / 100 } }))
                  }
                />
              </div>

              <div className="inspector-group" key={clip.id + '-trans'}>
                <h3>Transitions</h3>
                <label className="number-field">
                  <span>In</span>
                  <select
                    aria-label="Transition in"
                    className="number-input"
                    value={clip.transitionIn?.type ?? 'none'}
                    onChange={e => {
                      const t = e.target.value
                      void dispatch(
                        buildClipStyle(clip, {
                          transitionIn:
                            t === 'none'
                              ? undefined
                              : { type: t as Transition['type'], durationFrames: clip.transitionIn?.durationFrames ?? 15 },
                        }),
                      )
                    }}
                  >
                    <option value="none">None</option>
                    <option value="crossfade">Crossfade</option>
                    <option value="fade-black">Fade Black</option>
                    <option value="wipe-left">Wipe Left</option>
                    <option value="wipe-right">Wipe Right</option>
                    <option value="slide-left">Slide Left</option>
                  </select>
                </label>
                {clip.transitionIn && (
                  <NumberField
                    label="In duration"
                    value={clip.transitionIn.durationFrames / FPS}
                    min={0.1}
                    max={clip.length / FPS}
                    step={0.1}
                    unit="s"
                    change={value =>
                      void dispatch(
                        buildClipStyle(clip, {
                          transitionIn: {
                            ...clip.transitionIn!,
                            durationFrames: Math.max(1, Math.round(value * FPS)),
                          },
                        }),
                      )
                    }
                  />
                )}
                <label className="number-field">
                  <span>Out</span>
                  <select
                    aria-label="Transition out"
                    className="number-input"
                    value={clip.transitionOut?.type ?? 'none'}
                    onChange={e => {
                      const t = e.target.value
                      void dispatch(
                        buildClipStyle(clip, {
                          transitionOut:
                            t === 'none'
                              ? undefined
                              : { type: t as Transition['type'], durationFrames: clip.transitionOut?.durationFrames ?? 15 },
                        }),
                      )
                    }}
                  >
                    <option value="none">None</option>
                    <option value="crossfade">Crossfade</option>
                    <option value="fade-black">Fade Black</option>
                    <option value="wipe-left">Wipe Left</option>
                    <option value="wipe-right">Wipe Right</option>
                  </select>
                </label>
                {clip.transitionOut && (
                  <NumberField
                    label="Out duration"
                    value={clip.transitionOut.durationFrames / FPS}
                    min={0.1}
                    max={clip.length / FPS}
                    step={0.1}
                    unit="s"
                    change={value =>
                      void dispatch(
                        buildClipStyle(clip, {
                          transitionOut: {
                            ...clip.transitionOut!,
                            durationFrames: Math.max(1, Math.round(value * FPS)),
                          },
                        }),
                      )
                    }
                  />
                )}
              </div>
            </>
          )}

          {canPreserve && (
            <div className="inspector-group" key={clip.id + '-ownership'}>
              <h3>Collaboration</h3>
              <Button
                variant={isPreserved ? 'default' : 'outline'}
                size="sm"
                className="w-full justify-start gap-2"
                onClick={() => preserveClip(clip.id, !isPreserved)}
              >
                {isPreserved ? <Lock size={14} /> : <LockOpen size={14} />}
                {isPreserved ? 'Preserved (Click to Release Lock)' : 'Preserve Clip'}
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="media-empty">Select a clip to edit its timing, audio, and effects.</p>
      )}
    </aside>
  )
})
