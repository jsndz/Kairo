import type { WebGPUDrawParams } from './webgpuCompositor.ts'

const PRESET_INDEX: Record<string, number> = {
  none: 0,
  bw: 1,
  warm: 2,
  cool: 3,
  vintage: 4,
}

const VS_SRC = `#version 300 es
precision highp float;

uniform vec4 u_rect;      // centerX, centerY, quadW, quadH (px)
uniform vec4 u_canvasRot; // canvasW, canvasH, cosR, sinR

out vec2 v_uv;

void main() {
  vec2 corners[6] = vec2[6](
    vec2(-0.5, -0.5),
    vec2( 0.5, -0.5),
    vec2(-0.5,  0.5),
    vec2(-0.5,  0.5),
    vec2( 0.5, -0.5),
    vec2( 0.5,  0.5)
  );
  vec2 c = corners[gl_VertexID];
  float px = c.x * u_rect.z;
  float py = c.y * u_rect.w;
  float cosR = u_canvasRot.z;
  float sinR = u_canvasRot.w;
  float rx = px * cosR - py * sinR + u_rect.x;
  float ry = px * sinR + py * cosR + u_rect.y;
  float ndcX = (rx / u_canvasRot.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (ry / u_canvasRot.y) * 2.0;
  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
  v_uv = vec2(c.x + 0.5, c.y + 0.5);
}
`

const FS_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_tex;
uniform vec4 u_clipRect; // clipLeft, clipRight, clipTop, clipBottom
uniform vec4 u_colorA;   // brightness, contrast, saturation, opacity
uniform vec4 u_colorB;   // brightnessMul, presetIndex, 0, 0

in vec2 v_uv;
out vec4 outColor;

vec3 apply_color(vec3 rgb_in) {
  vec3 rgb = rgb_in * max(0.0, 1.0 + u_colorA.x);
  rgb = (rgb - 0.5) * u_colorA.y + 0.5;
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(luma), rgb, u_colorA.z);

  int preset = int(u_colorB.y + 0.5);
  if (preset == 1) {
    float g = dot(rgb, vec3(0.299, 0.587, 0.114));
    rgb = vec3(g);
  } else if (preset == 2) {
    vec3 sepia = vec3(
      dot(rgb, vec3(0.393, 0.769, 0.189)),
      dot(rgb, vec3(0.349, 0.686, 0.168)),
      dot(rgb, vec3(0.272, 0.534, 0.131))
    );
    rgb = mix(rgb, sepia, 0.25);
  } else if (preset == 3) {
    rgb = vec3(rgb.r * 0.92, rgb.g * 0.98, rgb.b * 1.08);
  } else if (preset == 4) {
    vec3 sepia = vec3(
      dot(rgb, vec3(0.393, 0.769, 0.189)),
      dot(rgb, vec3(0.349, 0.686, 0.168)),
      dot(rgb, vec3(0.272, 0.534, 0.131))
    );
    rgb = (mix(rgb, sepia, 0.4) - 0.5) * 0.95 + 0.5;
  }
  rgb = rgb * u_colorB.x;
  return clamp(rgb, 0.0, 1.0);
}

void main() {
  if (v_uv.x < u_clipRect.x || v_uv.x > u_clipRect.y || v_uv.y < u_clipRect.z || v_uv.y > u_clipRect.w) {
    discard;
  }
  vec4 s = texture(u_tex, v_uv);
  outColor = vec4(apply_color(s.rgb), s.a * u_colorA.w);
}
`

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, src)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

/**
 * Hardware-accelerated WebGL2 compositor fallback when WebGPU is unavailable
 * (e.g. Linux Brave/Chrome without Vulkan). Uses OpenGL/ANGLE on the GPU.
 */
export class WebGL2Compositor {
  private gl: WebGL2RenderingContext
  private canvas: HTMLCanvasElement | OffscreenCanvas
  private width: number
  private height: number
  private program: WebGLProgram
  private vao: WebGLVertexArrayObject | null
  private videoTex: WebGLTexture
  private overlayTex: WebGLTexture
  private videoTexW = 0
  private videoTexH = 0
  private overlayTexW = 0
  private overlayTexH = 0
  private cachedImages = new Map<string, WebGLTexture>()
  private uRect: WebGLUniformLocation | null
  private uCanvasRot: WebGLUniformLocation | null
  private uClipRect: WebGLUniformLocation | null
  private uColorA: WebGLUniformLocation | null
  private uColorB: WebGLUniformLocation | null
  private uTex: WebGLUniformLocation | null

  private constructor(
    gl: WebGL2RenderingContext,
    canvas: HTMLCanvasElement | OffscreenCanvas,
    width: number,
    height: number,
    program: WebGLProgram,
    vao: WebGLVertexArrayObject | null,
    videoTex: WebGLTexture,
    overlayTex: WebGLTexture,
  ) {
    this.gl = gl
    this.canvas = canvas
    this.width = width
    this.height = height
    this.program = program
    this.vao = vao
    this.videoTex = videoTex
    this.overlayTex = overlayTex
    this.uRect = gl.getUniformLocation(program, 'u_rect')
    this.uCanvasRot = gl.getUniformLocation(program, 'u_canvasRot')
    this.uClipRect = gl.getUniformLocation(program, 'u_clipRect')
    this.uColorA = gl.getUniformLocation(program, 'u_colorA')
    this.uColorB = gl.getUniformLocation(program, 'u_colorB')
    this.uTex = gl.getUniformLocation(program, 'u_tex')
  }

  static create(width: number, height: number): WebGL2Compositor | null {
    try {
      const canvas =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(width, height)
          : typeof document !== 'undefined'
            ? Object.assign(document.createElement('canvas'), { width, height })
            : null
      if (!canvas) return null
      const gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        failIfMajorPerformanceCaveat: true,
        powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null
      if (!gl) return null

      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
      const renderer = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '') : ''
      if (/swiftshader|llvmpipe|software/i.test(renderer)) {
        gl.getExtension('WEBGL_lose_context')?.loseContext()
        return null
      }

      const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC)
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC)
      if (!vs || !fs) {
        if (vs) gl.deleteShader(vs)
        if (fs) gl.deleteShader(fs)
        return null
      }
      const program = gl.createProgram()
      if (!program) {
        gl.deleteShader(vs)
        gl.deleteShader(fs)
        return null
      }
      gl.attachShader(program, vs)
      gl.attachShader(program, fs)
      gl.linkProgram(program)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program)
        return null
      }

      const vao = gl.createVertexArray()
      const initTex = () => {
        const tex = gl.createTexture()
        if (!tex) return null
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        return tex
      }

      const videoTex = initTex()
      const overlayTex = initTex()
      if (!videoTex || !overlayTex) {
        if (videoTex) gl.deleteTexture(videoTex)
        if (overlayTex) gl.deleteTexture(overlayTex)
        gl.deleteProgram(program)
        return null
      }

      gl.viewport(0, 0, width, height)
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

      return new WebGL2Compositor(gl, canvas, width, height, program, vao, videoTex, overlayTex)
    } catch {
      return null
    }
  }

  getCanvas(): HTMLCanvasElement | OffscreenCanvas {
    return this.canvas
  }

  beginFrame() {
    const gl = this.gl
    gl.useProgram(this.program)
    if (this.vao) gl.bindVertexArray(this.vao)
    gl.clearColor(0.0196, 0.0235, 0.0275, 1.0)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  private drawBoundTexture(tex: WebGLTexture, params: WebGPUDrawParams) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(this.uTex, 0)
    gl.uniform4f(this.uRect, params.centerX, params.centerY, params.quadW, params.quadH)
    gl.uniform4f(
      this.uCanvasRot,
      this.width,
      this.height,
      Math.cos(params.rotationRad),
      Math.sin(params.rotationRad),
    )
    gl.uniform4f(this.uClipRect, params.clipLeft, params.clipRight, params.clipTop, params.clipBottom)
    gl.uniform4f(
      this.uColorA,
      params.color?.brightness ?? 0,
      params.color?.contrast ?? 1,
      params.color?.saturation ?? 1,
      params.opacity,
    )
    gl.uniform4f(
      this.uColorB,
      params.brightnessMul,
      PRESET_INDEX[params.color?.preset ?? 'none'] ?? 0,
      0,
      0,
    )
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  isLost(): boolean {
    return this.gl.isContextLost()
  }

  drawVideo(video: HTMLVideoElement | VideoFrame, params: WebGPUDrawParams) {
    const gl = this.gl
    const w = 'displayWidth' in video ? video.displayWidth : video.videoWidth
    const h = 'displayHeight' in video ? video.displayHeight : video.videoHeight
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    if (w > 0 && h > 0 && w === this.videoTexW && h === this.videoTexH) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video)
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
      this.videoTexW = w
      this.videoTexH = h
    }
    this.drawBoundTexture(this.videoTex, params)
  }

  drawImage(id: string, img: HTMLImageElement | ImageBitmap, params: WebGPUDrawParams) {
    const gl = this.gl
    let tex = this.cachedImages.get(id)
    if (!tex) {
      const created = gl.createTexture()
      if (!created) return
      gl.bindTexture(gl.TEXTURE_2D, created)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
      this.cachedImages.set(id, created)
      tex = created
    }
    this.drawBoundTexture(tex, params)
  }

  drawOverlayCanvas(canvas: HTMLCanvasElement | OffscreenCanvas, params: WebGPUDrawParams) {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.overlayTex)
    if (canvas.width > 0 && canvas.height > 0 && canvas.width === this.overlayTexW && canvas.height === this.overlayTexH) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
      this.overlayTexW = canvas.width
      this.overlayTexH = canvas.height
    }
    this.drawBoundTexture(this.overlayTex, params)
  }

  endFrame() {
    this.gl.flush()
  }

  dispose() {
    const gl = this.gl
    for (const tex of this.cachedImages.values()) {
      gl.deleteTexture(tex)
    }
    this.cachedImages.clear()
    gl.deleteTexture(this.videoTex)
    gl.deleteTexture(this.overlayTex)
    if (this.vao) gl.deleteVertexArray(this.vao)
    gl.deleteProgram(this.program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
