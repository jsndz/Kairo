import type { Clip, ColorGrade } from '../../editor/state/model.ts'
import { evaluateKeyframes } from '../../editor/domain/timeline/keyframes.ts'

export type TransitionState = {
  opacityMul: number
  brightnessMul: number
  extraTranslateX: number
  wipeLeftRatio: number
  wipeRightRatio: number
}

export function computeTransitionState(clip: Clip, localFrame: number, width: number): TransitionState {
  let opacityMul = 1
  let brightnessMul = 1
  let extraTranslateX = 0
  let wipeLeftRatio = 0
  let wipeRightRatio = 0

  if (clip.transitionIn && clip.transitionIn.durationFrames > 0 && localFrame < clip.transitionIn.durationFrames) {
    const p = Math.max(0, Math.min(1, localFrame / clip.transitionIn.durationFrames))
    if (clip.transitionIn.type === 'crossfade') opacityMul *= p
    if (clip.transitionIn.type === 'fade-black') brightnessMul *= p
    if (clip.transitionIn.type === 'wipe-left') wipeRightRatio = 1 - p
    if (clip.transitionIn.type === 'wipe-right') wipeLeftRatio = 1 - p
    if (clip.transitionIn.type === 'slide-left') extraTranslateX = (1 - p) * width
  }
  if (clip.transitionOut && clip.transitionOut.durationFrames > 0) {
    const remaining = clip.length - localFrame
    if (remaining < clip.transitionOut.durationFrames) {
      const p = Math.max(0, Math.min(1, remaining / clip.transitionOut.durationFrames))
      if (clip.transitionOut.type === 'crossfade') opacityMul *= p
      if (clip.transitionOut.type === 'fade-black') brightnessMul *= p
      if (clip.transitionOut.type === 'wipe-left') wipeRightRatio = 1 - p
      if (clip.transitionOut.type === 'wipe-right') wipeLeftRatio = 1 - p
      if (clip.transitionOut.type === 'slide-left') extraTranslateX = -(1 - p) * width
    }
  }
  return { opacityMul, brightnessMul, extraTranslateX, wipeLeftRatio, wipeRightRatio }
}

export function buildCanvasFilter(color: ColorGrade | undefined, brightnessMul: number): string {
  const parts: string[] = []
  if (color?.brightness && color.brightness !== 0) parts.push(`brightness(${1 + color.brightness})`)
  if (color?.contrast && color.contrast !== 1) parts.push(`contrast(${color.contrast})`)
  if (color?.saturation !== undefined && color.saturation !== 1) parts.push(`saturate(${color.saturation})`)
  if (color?.preset === 'bw') parts.push('grayscale(1)')
  if (color?.preset === 'warm') parts.push('sepia(0.25) saturate(1.15)')
  if (color?.preset === 'cool') parts.push('hue-rotate(15deg) saturate(0.9)')
  if (color?.preset === 'vintage') parts.push('sepia(0.4) contrast(0.95)')
  if (brightnessMul < 1) parts.push(`brightness(${brightnessMul})`)
  return parts.length ? parts.join(' ') : 'none'
}

export function drawTextOverlay(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  clip: Clip,
  localFrame: number,
  width: number,
  height: number,
  compW: number,
  compH: number,
) {
  const text = clip.text?.text ?? ''
  if (!text) return

  const isSub = clip.kind === 'subtitle'
  const scale = evaluateKeyframes(clip.keyframes?.scale, localFrame, clip.scale && clip.scale > 0 ? clip.scale : 1)
  const x = evaluateKeyframes(clip.keyframes?.x, localFrame, clip.x ?? 0)
  const y = evaluateKeyframes(clip.keyframes?.y, localFrame, clip.y ?? 0)
  const rotation = evaluateKeyframes(clip.keyframes?.rotation, localFrame, clip.rotation ?? 0)
  const baseOpacity = evaluateKeyframes(clip.keyframes?.opacity, localFrame, clip.opacity ?? 1)
  const trans = computeTransitionState(clip, localFrame, width)
  const opacity = Math.max(0, Math.min(1, baseOpacity * trans.opacityMul * trans.brightnessMul))
  if (opacity <= 0) return

  const cx = (0.5 + x / compW) * width + trans.extraTranslateX
  const cy = ((isSub ? 0.88 : 0.5) + y / compH) * height
  const boxW = (isSub ? 0.88 : 0.52) * width
  const fontSize = ((clip.text?.fontSize || (isSub ? 28 : 48)) * width) / compW
  const fontWeight = clip.text?.bold ? 700 : 500
  const fontFamily = clip.text?.fontFamily || 'system-ui, sans-serif'
  const align = clip.text?.align || 'center'
  const lines = text.split('\n')
  const lineHeight = fontSize * 1.25
  const totalH = lines.length * lineHeight

  ctx.save()
  ctx.globalAlpha = opacity
  ctx.filter = 'none'
  ctx.translate(cx, cy)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.scale(scale, scale)

  if (trans.wipeLeftRatio > 0 || trans.wipeRightRatio > 0) {
    const clipLeft = -boxW / 2 + boxW * trans.wipeLeftRatio
    const clipRight = boxW / 2 - boxW * trans.wipeRightRatio
    ctx.beginPath()
    ctx.rect(clipLeft, -height / 2, Math.max(0, clipRight - clipLeft), height)
    ctx.clip()
  }

  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = align

  const maxLineW = lines.reduce((m, line) => Math.max(m, ctx.measureText(line).width), 0)
  const bgColor = clip.text?.bgColor || (isSub ? 'rgba(0,0,0,0.68)' : '')
  if (bgColor) {
    const padX = (14 * width) / compW
    const padY = (6 * width) / compW
    const pillW = maxLineW + padX * 2
    const pillH = totalH + padY * 2
    const pillX = align === 'left' ? -boxW / 2 : align === 'right' ? boxW / 2 - pillW : -pillW / 2
    ctx.fillStyle = bgColor
    ctx.beginPath()
    ctx.roundRect(pillX, -pillH / 2, pillW, pillH, (6 * width) / compW)
    ctx.fill()
  }

  ctx.fillStyle = clip.text?.color || '#ffffff'
  ctx.shadowColor = 'rgba(0,0,0,0.65)'
  ctx.shadowBlur = (8 * width) / compW
  ctx.shadowOffsetY = (2 * width) / compW

  const textX =
    align === 'left'
      ? -boxW / 2 + (bgColor ? (14 * width) / compW : 0)
      : align === 'right'
        ? boxW / 2 - (bgColor ? (14 * width) / compW : 0)
        : 0
  lines.forEach((line, idx) => {
    const lineY = -totalH / 2 + lineHeight * (idx + 0.5)
    ctx.fillText(line, textX, lineY)
  })
  ctx.restore()
}

export function drawVisualClip2D(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  drawSrc: CanvasImageSource,
  clip: Clip,
  trans: TransitionState,
  rect: { dx: number; dy: number; dWidth: number; dHeight: number },
  transform: { x: number; y: number; scale: number; rotation: number; opacity: number },
  width: number,
  height: number,
  projectWidth: number,
  projectHeight: number,
) {
  ctx.save()
  ctx.globalAlpha = transform.opacity
  ctx.filter = buildCanvasFilter(clip.color, 1)
  ctx.translate(
    width / 2 + (transform.x * width) / projectWidth + trans.extraTranslateX,
    height / 2 + (transform.y * height) / projectHeight,
  )
  ctx.rotate((transform.rotation * Math.PI) / 180)
  ctx.scale(transform.scale, transform.scale)

  const cropTop = (clip.crop?.top ?? 0) * height
  const cropRight = (clip.crop?.right ?? 0) * width
  const cropBottom = (clip.crop?.bottom ?? 0) * height
  const cropLeft = (clip.crop?.left ?? 0) * width
  const wipeLeft = Math.max(cropLeft, width * trans.wipeLeftRatio)
  const wipeRight = Math.max(wipeLeft, width * (1 - trans.wipeRightRatio) - cropRight)
  const clipTop = cropTop
  const clipBottom = Math.max(clipTop, height - cropBottom)
  if (wipeLeft > 0 || wipeRight < width || clipTop > 0 || clipBottom < height) {
    ctx.beginPath()
    ctx.rect(
      wipeLeft - width / 2,
      clipTop - height / 2,
      Math.max(0, wipeRight - wipeLeft),
      Math.max(0, clipBottom - clipTop),
    )
    ctx.clip()
  }

  ctx.drawImage(drawSrc, rect.dx - width / 2, rect.dy - height / 2, rect.dWidth, rect.dHeight)
  if (trans.brightnessMul < 1) {
    ctx.filter = 'none'
    ctx.globalAlpha = Math.max(0, Math.min(1, transform.opacity * (1 - trans.brightnessMul)))
    ctx.fillStyle = '#000000'
    ctx.fillRect(rect.dx - width / 2, rect.dy - height / 2, rect.dWidth, rect.dHeight)
  }
  ctx.restore()
}
