import type { ColorGrade } from '../../editor/state/model.ts'

export type WebGPUDrawParams = {
  centerX: number
  centerY: number
  quadW: number
  quadH: number
  rotationRad: number
  opacity: number
  brightnessMul: number
  color?: ColorGrade
  clipLeft: number
  clipRight: number
  clipTop: number
  clipBottom: number
}

type GPUUniformSlot = {
  data: Float32Array
  offset: number
}

const UNIFORM_STRIDE = 256
const MAX_LAYERS_PER_FRAME = 64

const PRESET_INDEX: Record<string, number> = {
  none: 0,
  bw: 1,
  warm: 2,
  cool: 3,
  vintage: 4,
}

const COMMON_WGSL = /* wgsl */ `
struct LayerUniforms {
  rect: vec4<f32>,       // centerX, centerY, quadW, quadH (in canvas px)
  canvasRot: vec4<f32>,  // canvasW, canvasH, cosR, sinR
  clipRect: vec4<f32>,   // clipLeft, clipRight, clipTop, clipBottom (0..1)
  colorA: vec4<f32>,     // brightness, contrast, saturation, opacity
  colorB: vec4<f32>,     // brightnessMul, presetIndex, 0, 0
};

@group(0) @binding(0) var<uniform> u: LayerUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-0.5, -0.5),
    vec2<f32>( 0.5, -0.5),
    vec2<f32>(-0.5,  0.5),
    vec2<f32>(-0.5,  0.5),
    vec2<f32>( 0.5, -0.5),
    vec2<f32>( 0.5,  0.5),
  );
  let c = corners[vid];
  let px = c.x * u.rect.z;
  let py = c.y * u.rect.w;
  let cosR = u.canvasRot.z;
  let sinR = u.canvasRot.w;
  let rx = px * cosR - py * sinR + u.rect.x;
  let ry = px * sinR + py * cosR + u.rect.y;
  let ndcX = (rx / u.canvasRot.x) * 2.0 - 1.0;
  let ndcY = 1.0 - (ry / u.canvasRot.y) * 2.0;

  var out: VsOut;
  out.pos = vec4<f32>(ndcX, ndcY, 0.0, 1.0);
  out.uv = vec2<f32>(c.x + 0.5, c.y + 0.5);
  return out;
}

fn apply_color(rgb_in: vec3<f32>) -> vec3<f32> {
  var rgb = rgb_in;
  // Brightness (-1..1 -> 1 + brightness)
  rgb = rgb * max(0.0, 1.0 + u.colorA.x);
  // Contrast
  rgb = (rgb - 0.5) * u.colorA.y + 0.5;
  // Saturation
  let luma = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3<f32>(luma), rgb, u.colorA.z);

  let preset = i32(u.colorB.y + 0.5);
  if (preset == 1) {
    // bw
    let g = dot(rgb, vec3<f32>(0.299, 0.587, 0.114));
    rgb = vec3<f32>(g);
  } else if (preset == 2) {
    // warm
    let sepia = vec3<f32>(
      dot(rgb, vec3<f32>(0.393, 0.769, 0.189)),
      dot(rgb, vec3<f32>(0.349, 0.686, 0.168)),
      dot(rgb, vec3<f32>(0.272, 0.534, 0.131))
    );
    rgb = mix(rgb, sepia, 0.25);
  } else if (preset == 3) {
    // cool
    rgb = vec3<f32>(rgb.r * 0.92, rgb.g * 0.98, rgb.b * 1.08);
  } else if (preset == 4) {
    // vintage
    let sepia = vec3<f32>(
      dot(rgb, vec3<f32>(0.393, 0.769, 0.189)),
      dot(rgb, vec3<f32>(0.349, 0.686, 0.168)),
      dot(rgb, vec3<f32>(0.272, 0.534, 0.131))
    );
    rgb = (mix(rgb, sepia, 0.4) - 0.5) * 0.95 + 0.5;
  }
  rgb = rgb * u.colorB.x;
  return clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0));
}
`

const TEXTURE_2D_FS_WGSL = COMMON_WGSL + /* wgsl */ `
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tex: texture_2d<f32>;

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  if (in.uv.x < u.clipRect.x || in.uv.x > u.clipRect.y || in.uv.y < u.clipRect.z || in.uv.y > u.clipRect.w) {
    discard;
  }
  let sample = textureSample(tex, samp, in.uv);
  let rgb = apply_color(sample.rgb);
  return vec4<f32>(rgb, sample.a * u.colorA.w);
}
`

// Minimal structural interfaces for WebGPU APIs so TypeScript compiles cleanly without @webgpu/types.
type GPUAny = Record<string, any>

export class WebGPUCompositor {
  private device: GPUAny
  private context: GPUAny
  private canvas: HTMLCanvasElement | OffscreenCanvas
  private width: number
  private height: number
  private sampler: GPUAny
  private uniformBuffer: GPUAny
  private tex2dPipeline: GPUAny
  private cachedImages = new Map<string, GPUAny>()
  private videoTexture: GPUAny | null = null
  private videoTexW = 0
  private videoTexH = 0
  private overlayTexture: GPUAny | null = null
  private overlayTexW = 0
  private overlayTexH = 0
  private encoder: GPUAny | null = null
  private pass: GPUAny | null = null
  private layerIndex = 0
  private lost = false

  private constructor(
    device: GPUAny,
    context: GPUAny,
    canvas: HTMLCanvasElement | OffscreenCanvas,
    width: number,
    height: number,
    sampler: GPUAny,
    uniformBuffer: GPUAny,
    tex2dPipeline: GPUAny,
  ) {
    this.device = device
    this.context = context
    this.canvas = canvas
    this.width = width
    this.height = height
    this.sampler = sampler
    this.uniformBuffer = uniformBuffer
    this.tex2dPipeline = tex2dPipeline

    if (device.lost && typeof device.lost.then === 'function') {
      void device.lost.then(() => {
        this.lost = true
      })
    }
    if (typeof device.addEventListener === 'function') {
      device.addEventListener('uncapturederror', () => {
        this.lost = true
      })
    }
  }

  isLost(): boolean {
    return this.lost
  }

  static async create(width: number, height: number): Promise<WebGPUCompositor | null> {
    const nav = typeof navigator !== 'undefined' ? (navigator as unknown as { gpu?: GPUAny }) : null
    if (!nav?.gpu) return null

    try {
      const adapter =
        (await nav.gpu.requestAdapter({ powerPreference: 'high-performance' })) ??
        (await nav.gpu.requestAdapter())
      if (!adapter) return null
      const device = await adapter.requestDevice()
      if (!device) return null

      const canvas =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(width, height)
          : typeof document !== 'undefined'
            ? Object.assign(document.createElement('canvas'), { width, height })
            : null
      if (!canvas) {
        device.destroy()
        return null
      }
      const context = canvas.getContext('webgpu') as unknown as GPUAny | null
      if (!context) {
        device.destroy()
        return null
      }

      const format = nav.gpu.getPreferredCanvasFormat()
      context.configure({
        device,
        format,
        alphaMode: 'opaque',
        usage: 0x10 /* GPUTextureUsage.RENDER_ATTACHMENT */ | 0x01 /* GPUTextureUsage.COPY_SRC */,
      })

      const sampler = device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
      })

      const uniformBuffer = device.createBuffer({
        size: UNIFORM_STRIDE * MAX_LAYERS_PER_FRAME,
        usage: 0x40 /* GPUBufferUsage.UNIFORM */ | 0x08 /* GPUBufferUsage.COPY_DST */,
      })

      const blendState = {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      }

      const tex2dModule = device.createShaderModule({ code: TEXTURE_2D_FS_WGSL })
      const pipelineDesc = {
        layout: 'auto',
        vertex: { module: tex2dModule, entryPoint: 'vs_main' },
        fragment: {
          module: tex2dModule,
          entryPoint: 'fs_main',
          targets: [{ format, blend: blendState }],
        },
        primitive: { topology: 'triangle-list' },
      }
      const tex2dPipeline =
        typeof device.createRenderPipelineAsync === 'function'
          ? await device.createRenderPipelineAsync(pipelineDesc)
          : device.createRenderPipeline(pipelineDesc)

      return new WebGPUCompositor(
        device,
        context,
        canvas,
        width,
        height,
        sampler,
        uniformBuffer,
        tex2dPipeline,
      )
    } catch {
      return null
    }
  }

  getCanvas(): HTMLCanvasElement | OffscreenCanvas {
    return this.canvas
  }

  beginFrame() {
    this.layerIndex = 0
    const encoder: GPUAny = this.device.createCommandEncoder()
    this.encoder = encoder
    const view = this.context.getCurrentTexture().createView()
    this.pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view,
          clearValue: { r: 0.0196, g: 0.0235, b: 0.0275, a: 1.0 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    })
  }

  private writeUniforms(params: WebGPUDrawParams): GPUUniformSlot {
    const slot = Math.min(this.layerIndex, MAX_LAYERS_PER_FRAME - 1)
    this.layerIndex += 1
    const offset = slot * UNIFORM_STRIDE
    const data = new Float32Array(20)
    data[0] = params.centerX
    data[1] = params.centerY
    data[2] = params.quadW
    data[3] = params.quadH
    data[4] = this.width
    data[5] = this.height
    data[6] = Math.cos(params.rotationRad)
    data[7] = Math.sin(params.rotationRad)
    data[8] = params.clipLeft
    data[9] = params.clipRight
    data[10] = params.clipTop
    data[11] = params.clipBottom
    data[12] = params.color?.brightness ?? 0
    data[13] = params.color?.contrast ?? 1
    data[14] = params.color?.saturation ?? 1
    data[15] = params.opacity
    data[16] = params.brightnessMul
    data[17] = PRESET_INDEX[params.color?.preset ?? 'none'] ?? 0
    this.device.queue.writeBuffer(this.uniformBuffer, offset, data)
    return { data, offset }
  }

  drawVideo(video: HTMLVideoElement | VideoFrame, params: WebGPUDrawParams) {
    if (!this.pass || this.layerIndex >= MAX_LAYERS_PER_FRAME) return
    if ('readyState' in video && video.readyState < 2) return
    const w = Math.max(1, 'displayWidth' in video ? video.displayWidth : video.videoWidth)
    const h = Math.max(1, 'displayHeight' in video ? video.displayHeight : video.videoHeight)
    let videoTex = this.videoTexture
    if (!videoTex || this.videoTexW !== w || this.videoTexH !== h) {
      videoTex?.destroy()
      this.videoTexW = w
      this.videoTexH = h
      const created: GPUAny = this.device.createTexture({
        size: [w, h],
        format: 'rgba8unorm',
        usage: 0x04 /* TEXTURE_BINDING */ | 0x02 /* COPY_DST */ | 0x10 /* RENDER_ATTACHMENT */,
      })
      this.videoTexture = created
      videoTex = created
    }
    this.device.queue.copyExternalImageToTexture(
      { source: video },
      { texture: videoTex },
      [w, h],
    )
    this.draw2DTexture(videoTex, params)
  }

  drawImage(id: string, img: HTMLImageElement | ImageBitmap, params: WebGPUDrawParams) {
    if (!this.pass || this.layerIndex >= MAX_LAYERS_PER_FRAME) return
    let texture = this.cachedImages.get(id)
    if (!texture) {
      const w = Math.max(1, 'naturalWidth' in img ? img.naturalWidth : img.width)
      const h = Math.max(1, 'naturalHeight' in img ? img.naturalHeight : img.height)
      const created: GPUAny = this.device.createTexture({
        size: [w, h],
        format: 'rgba8unorm',
        usage: 0x04 /* TEXTURE_BINDING */ | 0x02 /* COPY_DST */ | 0x10 /* RENDER_ATTACHMENT */,
      })
      this.device.queue.copyExternalImageToTexture(
        { source: img },
        { texture: created },
        [w, h],
      )
      this.cachedImages.set(id, created)
      texture = created
    }
    this.draw2DTexture(texture, params)
  }

  drawOverlayCanvas(canvas: HTMLCanvasElement | OffscreenCanvas, params: WebGPUDrawParams) {
    if (!this.pass || this.layerIndex >= MAX_LAYERS_PER_FRAME) return
    let overlayTex = this.overlayTexture
    if (!overlayTex || this.overlayTexW !== canvas.width || this.overlayTexH !== canvas.height) {
      overlayTex?.destroy()
      this.overlayTexW = Math.max(1, canvas.width)
      this.overlayTexH = Math.max(1, canvas.height)
      const created: GPUAny = this.device.createTexture({
        size: [this.overlayTexW, this.overlayTexH],
        format: 'rgba8unorm',
        usage: 0x04 /* TEXTURE_BINDING */ | 0x02 /* COPY_DST */ | 0x10 /* RENDER_ATTACHMENT */,
      })
      this.overlayTexture = created
      overlayTex = created
    }
    this.device.queue.copyExternalImageToTexture(
      { source: canvas },
      { texture: overlayTex },
      [this.overlayTexW, this.overlayTexH],
    )
    this.draw2DTexture(overlayTex, params)
  }

  private draw2DTexture(texture: GPUAny, params: WebGPUDrawParams) {
    if (!this.pass) return
    const { offset } = this.writeUniforms(params)
    const bindGroup = this.device.createBindGroup({
      layout: this.tex2dPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuffer, offset, size: 80 } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: texture.createView() },
      ],
    })
    this.pass.setPipeline(this.tex2dPipeline)
    this.pass.setBindGroup(0, bindGroup)
    this.pass.draw(6)
  }

  endFrame() {
    if (!this.pass || !this.encoder) return
    this.pass.end()
    this.device.queue.submit([this.encoder.finish()])
    this.pass = null
    this.encoder = null
  }

  async sync() {
    if (this.lost) return
    if (typeof this.device.queue?.onSubmittedWorkDone === 'function') {
      await this.device.queue.onSubmittedWorkDone()
    }
  }

  dispose() {
    for (const tex of this.cachedImages.values()) {
      tex.destroy()
    }
    this.cachedImages.clear()
    this.videoTexture?.destroy()
    this.videoTexture = null
    this.overlayTexture?.destroy()
    this.overlayTexture = null
    this.uniformBuffer?.destroy()
    this.device?.destroy()
  }
}
