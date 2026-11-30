import { FPS, type Clip } from '../../state/model.ts'

export type SubtitleCue = {
  startFrame: number
  endFrame: number
  text: string
}

function parseTimestamp(ts: string, fps: number): number {
  const m = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/)
  if (!m) return 0
  const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000
  return Math.max(0, Math.round(seconds * fps))
}

function formatTimestamp(frame: number, fps: number): string {
  const totalMs = Math.max(0, Math.round((frame / fps) * 1000))
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const s = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  const min = totalMin % 60
  const h = Math.floor(totalMin / 60)
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

/**
 * Parses SRT (or VTT) subtitle text into frame-aligned cue ranges.
 */
export function parseSRT(content: string, fps: number = FPS): SubtitleCue[] {
  const blocks = content.replace(/\r\n/g, '\n').replace(/^WEBVTT.*\n+/i, '').trim().split(/\n\s*\n/)
  const cues: SubtitleCue[] = []
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean)
    const timeIdx = lines.findIndex(l => l.includes('-->'))
    if (timeIdx < 0) continue
    const [startRaw, endRaw] = lines[timeIdx].split('-->')
    const startFrame = parseTimestamp(startRaw, fps)
    const endFrame = Math.max(startFrame + 1, parseTimestamp(endRaw.trim().split(' ')[0], fps))
    const text = lines.slice(timeIdx + 1).join('\n').trim()
    if (text) cues.push({ startFrame, endFrame, text })
  }
  return cues
}

/**
 * Exports subtitle clips on the timeline back to standard SRT format.
 */
export function exportSRT(clips: Clip[], fps: number = FPS): string {
  const subs = clips
    .filter(c => c.kind === 'subtitle' && c.text?.text)
    .sort((a, b) => a.at - b.at)
  return subs
    .map(
      (c, idx) =>
        `${idx + 1}\n${formatTimestamp(c.at, fps)} --> ${formatTimestamp(c.at + c.length, fps)}\n${c.text!.text}`,
    )
    .join('\n\n')
}
