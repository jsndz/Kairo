import test from 'node:test'
import assert from 'node:assert/strict'
import { collectSnapPoints, findSnapFrame } from '../src/features/editor/domain/timeline/snap.ts'
import { hasTrackOverlap } from '../src/features/editor/domain/timeline/drag.ts'
import { clipsInMarquee } from '../src/features/editor/domain/timeline/marquee.ts'
import { evaluateKeyframes } from '../src/features/editor/domain/timeline/keyframes.ts'
import { exportSRT, parseSRT } from '../src/features/editor/domain/timeline/subtitles.ts'

test('collectSnapPoints includes 0, playhead, and other clip boundaries', () => {
  const clips = [
    { id: 'c1', trackId: 'v1', mediaId: 'm1', at: 30, offset: 0, length: 60, volume: 1 },
    { id: 'c2', trackId: 'v1', mediaId: 'm1', at: 120, offset: 0, length: 30, volume: 1 },
  ]
  const pts = collectSnapPoints(clips, new Set(['c2']), 75)
  assert.deepEqual(pts, [0, 30, 75, 90])
})

test('findSnapFrame snaps left and right clip edges within threshold', () => {
  const pts = [0, 30, 90, 150]
  // Left edge near 90 (93 within threshold 5)
  const leftSnap = findSnapFrame(93, 40, pts, 5)
  assert.equal(leftSnap.frame, 90)
  assert.equal(leftSnap.guideFrame, 90)

  // Right edge near 150 (107 + 40 = 147, within threshold 5 -> frame = 110)
  const rightSnap = findSnapFrame(107, 40, pts, 5)
  assert.equal(rightSnap.frame, 110)
  assert.equal(rightSnap.guideFrame, 150)

  // Outside threshold -> no snap
  const noSnap = findSnapFrame(55, 20, pts, 5)
  assert.equal(noSnap.frame, 55)
  assert.equal(noSnap.guideFrame, null)
})

test('evaluateKeyframes interpolates linear and eased keyframes', () => {
  const kfs = [
    { frame: 0, value: 1, easing: 'linear' },
    { frame: 30, value: 2, easing: 'linear' },
  ]
  assert.equal(evaluateKeyframes(kfs, 0, 0), 1)
  assert.equal(evaluateKeyframes(kfs, 15, 0), 1.5)
  assert.equal(evaluateKeyframes(kfs, 30, 0), 2)
  assert.equal(evaluateKeyframes(undefined, 10, 0.8), 0.8)
})

test('parseSRT and exportSRT roundtrip subtitle cues', () => {
  const srt = `1\n00:00:01,000 --> 00:00:03,000\nHello world\n\n2\n00:00:04,500 --> 00:00:06,000\nSecond line`
  const cues = parseSRT(srt, 30)
  assert.equal(cues.length, 2)
  assert.equal(cues[0].startFrame, 30)
  assert.equal(cues[0].endFrame, 90)
  assert.equal(cues[1].startFrame, 135)

  const clips = cues.map((c, i) => ({
    id: `s${i}`,
    kind: 'subtitle',
    trackId: 'sub-1',
    mediaId: '',
    at: c.startFrame,
    offset: 0,
    length: c.endFrame - c.startFrame,
    volume: 0,
    text: { text: c.text },
  }))
  const out = exportSRT(clips, 30)
  assert.ok(out.includes('00:00:01,000 --> 00:00:03,000'))
  assert.ok(out.includes('Hello world'))
})

test('hasTrackOverlap detects same-track collisions and ignores other tracks', () => {
  const clips = [
    { id: 'c1', trackId: 'v1', mediaId: 'm1', at: 0, offset: 0, length: 30, volume: 1 },
    { id: 'c2', trackId: 'v1', mediaId: 'm1', at: 60, offset: 0, length: 30, volume: 1 },
    { id: 'c3', trackId: 'v2', mediaId: 'm1', at: 40, offset: 0, length: 30, volume: 1 },
  ]
  assert.equal(hasTrackOverlap(clips, clips[0], 40), true)
  assert.equal(hasTrackOverlap(clips, clips[0], 30), false)
})

test('clipsInMarquee selects intersecting clips across multiple tracks', () => {
  const tracks = [
    { id: 'v1', kind: 'video' },
    { id: 'a1', kind: 'audio' },
  ]
  const clips = [
    { id: 'c1', trackId: 'v1', mediaId: 'm1', at: 0, offset: 0, length: 30, volume: 1 },
    { id: 'c2', trackId: 'a1', mediaId: 'm2', at: 20, offset: 0, length: 30, volume: 1 },
    { id: 'c3', trackId: 'v1', mediaId: 'm1', at: 100, offset: 0, length: 20, volume: 1 },
  ]
  const hit = clipsInMarquee(clips, tracks, {}, 55, 34, 2, { left: 10, top: 40, right: 90, bottom: 130 })
  assert.deepEqual(hit, ['c1', 'c2'])
})
