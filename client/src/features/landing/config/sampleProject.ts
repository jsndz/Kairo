import approach from '../concrete-study.webp'
import seam from '../concrete-seam.webp'
import passage from '../concrete-passage.webp'

export const fps = 30
export const lastFrame = 8 * fps
export const finalCut = 6 * fps
export const earliestCut = fps
export const latestCut = 5 * fps
export const comparisonFrame = 2 * fps + 21
export const mayaFrame = 5 * fps + 6
export const sampleTitle = 'Concrete Study'

export const cuts = {
  earlier: { label: 'Cut earlier', frame: 2 * fps },
  hold: { label: 'Hold the shot', frame: 3 * fps + 15 },
}

export const shots = [
  { id: 'approach', title: 'Approach', image: approach, description: 'A low view of concrete stairs below an angular overhang.' },
  { id: 'seam', title: 'Concrete seam', image: seam, description: 'A close view of intersecting concrete planes and diagonal shadows.' },
  { id: 'passage', title: 'Passage', image: passage, description: 'A concrete corridor opens onto a band of daylight.' },
]

export function getShotIndex(frame: number, firstCut: number) {
  if (frame >= finalCut) return 2
  return frame >= firstCut ? 1 : 0
}

export function formatTimecode(frame: number) {
  const seconds = String(Math.floor(frame / fps)).padStart(2, '0')
  const frames = String(frame % fps).padStart(2, '0')
  return `00:${seconds}:${frames}`
}

export function timelinePosition(frame: number) {
  return `${100 * frame / lastFrame}%`
}
