/**
 * WebGL2 Single-Pass GPU Ink Compositor, Physical Lighting & Camera Post-Processor
 *
 * Combines:
 *   1. Physically accurate paper × ink multiply absorption
 *   2. Directional studio/desk highlight glow & warm shadow falloff
 *   3. Smooth analytical physical paper ripple / curl shading
 *   4. Soft overhead hand / phone cast shadow
 *   5. Camera lens vignette
 *   6. Color temperature (warm tungsten <-> cool window daylight)
 *   7. Smooth exposure curve with natural highlight roll-off
 *   8. Zero-tiling procedural per-pixel CMOS camera ISO sensor grain
 *
 * Works identically inside a Web Worker (OffscreenCanvas) or main thread.
 * When lighting sliders scrub, cached GPU textures are reused directly (~0.2ms/frame).
 */

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  // Flip Y so canvas top-left maps to (0, 0)
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPaperTex;
uniform sampler2D uInkTex;

uniform vec2  uResolution;
uniform float uLightAngleRad;
uniform float uLightIntensity;
uniform float uShadowDepth;
uniform float uPaperRipple;
uniform float uCastShadow;
uniform float uVignette;
uniform float uWarmth;
uniform float uExposure;
uniform float uCameraGrain;
uniform float uSeed;

// Fast, artifact-free hash for per-pixel CMOS sensor grain
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec4 paper = texture(uPaperTex, vUv);
  vec4 ink = texture(uInkTex, vUv);

  // 1. Physically accurate ink absorption into paper fibers (premultiplied-safe multiply blend)
  vec3 inkRgb = ink.a > 0.001 ? clamp(ink.rgb / ink.a, 0.0, 1.0) : vec3(1.0);
  vec3 col = mix(paper.rgb, paper.rgb * inkRgb, ink.a);

  // Normalized aspect-corrected coordinates around paper center
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 centered = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 lightDir = vec2(cos(uLightAngleRad), sin(uLightAngleRad));
  float proj = dot(centered, lightDir); // positive toward light source, negative away

  // 2. Directional light highlight glow (screen-like gentle highlight)
  if (uLightIntensity > 0.005) {
    vec2 lightOrigin = vec2(0.5) + lightDir * 0.62;
    float dLight = length((vUv - lightOrigin) * vec2(aspect, 1.0));
    float glow = smoothstep(1.65, 0.0, dLight);
    glow = glow * glow;
    float gAmt = min(0.42, uLightIntensity * 0.52) * glow;
    vec3 highlightTint = vec3(1.0, 0.99, 0.94);
    col = 1.0 - (1.0 - col) * (1.0 - highlightTint * gAmt);
  }

  // 3. Warm-neutral directional shadow falloff (preserves golden yellow warmth)
  if (uShadowDepth > 0.005) {
    float t = clamp(0.5 - proj * 0.85, 0.0, 1.0);
    float s = smoothstep(0.05, 1.0, t);
    vec3 shadowTint = mix(vec3(1.0), vec3(0.24, 0.19, 0.08), min(0.56, uShadowDepth * 0.56) * s);
    col *= shadowTint;
  }

  // 4. Smooth analytical paper surface wave / slight curl shading (no gradient banding)
  if (uPaperRipple > 0.005) {
    float wave1 = sin(vUv.x * 5.2 + vUv.y * 2.8 + 0.6);
    float wave2 = cos(vUv.x * 2.4 - vUv.y * 4.5 + 1.4) * 0.55;
    float ripple = (wave1 + wave2) * 0.052 * uPaperRipple;
    col *= (1.0 + ripple);
  }

  // 5. Soft realistic overhead phone / hand cast shadow opposite light source
  if (uCastShadow > 0.005) {
    vec2 shCenter = vec2(0.5) - lightDir * 0.44;
    float dSh = length((vUv - shCenter) * vec2(aspect * 0.92, 1.08));
    float sh = smoothstep(0.68, 0.06, dSh);
    sh = sh * sh;
    vec3 shMul = mix(vec3(1.0), vec3(0.14, 0.11, 0.05), min(0.52, uCastShadow * 0.54) * sh);
    col *= shMul;
  }

  // 6. Camera lens vignette
  if (uVignette > 0.005) {
    float r = length(centered);
    float vig = smoothstep(0.38, 0.92, r);
    vec3 vigMul = mix(vec3(1.0), vec3(0.12, 0.09, 0.04), min(0.50, uVignette * 0.54) * vig);
    col *= vigMul;
  }

  // 7. Color temperature (warm tungsten vs cool window daylight)
  if (abs(uWarmth) > 0.005) {
    if (uWarmth > 0.0) {
      float w = min(0.45, uWarmth * 0.36);
      col *= vec3(1.0 + w * 0.24, 1.0 + w * 0.05, 1.0 - w * 0.22);
    } else {
      float c = min(0.40, abs(uWarmth) * 0.32);
      col *= vec3(1.0 - c * 0.14, 1.0 + c * 0.02, 1.0 + c * 0.20);
    }
  }

  // 8. Exposure / brightness with soft filmic highlight roll-off
  if (abs(uExposure) > 0.003) {
    if (uExposure > 0.0) {
      float e = min(0.40, uExposure * 0.72);
      col = 1.0 - (1.0 - col) * (1.0 - e);
    } else {
      col *= max(0.45, 1.0 + uExposure * 0.85);
    }
  }

  // 9. Per-pixel procedural CMOS camera ISO sensor grain (zero tile seams!)
  if (uCameraGrain > 0.005) {
    vec2 px = floor(vUv * uResolution) + vec2(uSeed * 0.013, uSeed * 0.029);
    float nLum = hash12(px) - 0.5;
    float nR = (hash12(px + 17.3) - 0.5) * 0.28;
    float nB = (hash12(px + 41.7) - 0.5) * 0.28;
    float gAmt = uCameraGrain * 0.085;
    col += vec3(nLum + nR, nLum, nLum + nB) * gAmt;
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`WebGL2 shader compile failed: ${log}`);
  }
  return sh;
}

export class WebGLPaperCompositor {
  constructor() {
    this.canvas = null;
    this.gl = null;
    this.program = null;
    this.paperTex = null;
    this.inkTex = null;
    this.uniforms = {};
    this.supported = false;
    this.lastPaperVersion = -1;
    this.lastInkVersion = -1;
    this._init();
  }

  _init() {
    try {
      if (typeof OffscreenCanvas !== 'undefined') {
        this.canvas = new OffscreenCanvas(1, 1);
      } else if (typeof document !== 'undefined') {
        this.canvas = document.createElement('canvas');
      } else {
        return;
      }

      const gl = this.canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance'
      });
      if (!gl) return;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return;
      }

      const createTex = () => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return t;
      };

      this.gl = gl;
      this.program = prog;
      this.paperTex = createTex();
      this.inkTex = createTex();

      const names = [
        'uPaperTex',
        'uInkTex',
        'uResolution',
        'uLightAngleRad',
        'uLightIntensity',
        'uShadowDepth',
        'uPaperRipple',
        'uCastShadow',
        'uVignette',
        'uWarmth',
        'uExposure',
        'uCameraGrain',
        'uSeed'
      ];
      for (const n of names) {
        this.uniforms[n] = gl.getUniformLocation(prog, n);
      }

      gl.useProgram(prog);
      gl.uniform1i(this.uniforms.uPaperTex, 0);
      gl.uniform1i(this.uniforms.uInkTex, 1);

      this.supported = true;
    } catch {
      this.supported = false;
    }
  }

  /**
   * Uploads paper/ink textures ONLY when their cache version changed,
   * then runs the single-pass GPU lighting shader.
   */
  compose(paperCanvas, paperVersion, inkCanvas, inkVersion, lighting, seed = 42) {
    if (!this.supported) return null;
    const gl = this.gl;
    const w = paperCanvas.width;
    const h = paperCanvas.height;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      gl.viewport(0, 0, w, h);
    }

    if (this.lastPaperVersion !== paperVersion) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.paperTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paperCanvas);
      this.lastPaperVersion = paperVersion;
    }

    if (this.lastInkVersion !== inkVersion) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.inkTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, inkCanvas);
      this.lastInkVersion = inkVersion;
    }

    gl.useProgram(this.program);
    gl.uniform2f(this.uniforms.uResolution, w, h);
    gl.uniform1f(this.uniforms.uLightAngleRad, ((lighting.lightAngle ?? 315) * Math.PI) / 180);
    gl.uniform1f(this.uniforms.uLightIntensity, lighting.lightIntensity ?? 0.42);
    gl.uniform1f(this.uniforms.uShadowDepth, lighting.shadowDepth ?? 0.30);
    gl.uniform1f(this.uniforms.uPaperRipple, lighting.paperRipple ?? 0.26);
    gl.uniform1f(this.uniforms.uCastShadow, lighting.castShadow ?? 0.16);
    gl.uniform1f(this.uniforms.uVignette, lighting.vignette ?? 0.20);
    gl.uniform1f(this.uniforms.uWarmth, lighting.warmth ?? 0.12);
    gl.uniform1f(this.uniforms.uExposure, lighting.exposure ?? 0.05);
    gl.uniform1f(this.uniforms.uCameraGrain, lighting.cameraGrain ?? 0.20);
    gl.uniform1f(this.uniforms.uSeed, (seed % 997) + 1);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.canvas;
  }
}
