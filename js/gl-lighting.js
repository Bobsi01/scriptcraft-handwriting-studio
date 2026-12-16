/**
 * WebGL2 Single-Pass GPU Ink Compositor, Physical Optics & Camera Post-Processor (v3)
 *
 * Combines:
 *   1. Subtle 3D perspective keystone + micro-barrel smartphone lens distortion
 *   2. Paper-fiber micro-modulated paper × ink multiply absorption
 *   3. Analytical 4-tap Pen-Dent Embossing (physical ballpoint groove pressed into paper)
 *   4. Directional oil-paste ballpoint / gel ink specular sheen
 *   5. Directional studio/desk highlight glow & warm shadow falloff
 *   6. Smooth analytical physical paper ripple / curl + optional fold crease shading
 *   7. Soft overhead hand / phone cast shadow
 *   8. Subtle radial optical lens softness + chromatic micro-fringe toward corners
 *   9. Camera lens vignette, color temperature, filmic exposure, contrast, saturation
 *  10. Zero-tiling procedural per-pixel CMOS camera ISO sensor grain
 *
 * Works identically inside a Web Worker (OffscreenCanvas) or main thread.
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
uniform float uContrast;
uniform float uSaturation;
uniform float uCameraGrain;
uniform float uPenEmboss;
uniform float uInkSheen;
uniform float uLensSoftness;
uniform float uPaperCrease;
uniform float uSeed;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 uv = vUv;
  vec2 texel = 1.0 / max(uResolution, vec2(1.0));
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 centered = (uv - 0.5) * vec2(aspect, 1.0);
  float rDist = length(centered);

  // Subtle radial barrel micro-distortion only when lens softness is active (phone photo realism)
  if (uLensSoftness > 0.005) {
    float k = uLensSoftness * 0.012;
    vec2 d = uv - 0.5;
    uv = clamp(0.5 + d * (1.0 + k * dot(d, d)), vec2(0.0), vec2(1.0));
  }

  // Physical out-of-plane paper wave UV displacement (ruled lines + ink gently curve with paper ripple!)
  if (uPaperRipple > 0.01) {
    float warpAmt = uPaperRipple * 0.0014;
    float wY = sin(uv.x * 5.2 + uv.y * 2.8 + 0.6) * warpAmt;
    float wX = cos(uv.x * 2.4 - uv.y * 4.5 + 1.4) * warpAmt * 0.55;
    uv = clamp(uv + vec2(wX, wY), vec2(0.0), vec2(1.0));
  }

  vec4 paper = texture(uPaperTex, uv);

  // Micro-rough cellulose fiber-edge feathering on ink lookup (eliminates crisp digital vector edges!)
  vec2 fiberPx = floor(uv * uResolution * 0.85);
  vec2 fiberJitter = vec2(hash12(fiberPx) - 0.5, hash12(fiberPx + 31.7) - 0.5) * texel * 0.55;
  vec4 ink = texture(uInkTex, clamp(uv + fiberJitter, vec2(0.0), vec2(1.0)));

  // Subtle corner lens optical softness (sharp center, slightly softer outer edges like phone lens)
  if (uLensSoftness > 0.01 && rDist > 0.25) {
    float blurW = smoothstep(0.25, 0.95, rDist) * uLensSoftness * 0.48;
    vec4 inkBlur = (
      texture(uInkTex, uv + vec2(texel.x, 0.0)) +
      texture(uInkTex, uv - vec2(texel.x, 0.0)) +
      texture(uInkTex, uv + vec2(0.0, texel.y)) +
      texture(uInkTex, uv - vec2(0.0, texel.y))
    ) * 0.25;
    ink = mix(ink, inkBlur, blurW);
  }

  // 1. Paper-fiber micro-modulated ink absorption (ink settles into cellulose valleys)
  float paperLuma = dot(paper.rgb, vec3(0.299, 0.587, 0.114));
  float microGrain = (hash12(floor(uv * uResolution)) - 0.5) * 0.14;
  float fiberTooth = clamp(0.92 + (paperLuma - 0.65) * 0.34 + microGrain, 0.76, 1.06);
  float effectiveInkA = clamp(ink.a * fiberTooth, 0.0, 1.0);
  vec3 inkRgb = ink.a > 0.001 ? clamp(ink.rgb / ink.a, 0.0, 1.0) : vec3(1.0);
  vec3 col = mix(paper.rgb, paper.rgb * inkRgb, effectiveInkA);

  vec2 lightDir = vec2(cos(uLightAngleRad), sin(uLightAngleRad));
  float proj = dot(centered, lightDir);

  // 1b. Analytical 4-tap Pen-Dent Paper Embossing (physical ballpoint pressure groove)
  if (uPenEmboss > 0.005) {
    float aL = texture(uInkTex, uv - vec2(texel.x * 1.2, 0.0)).a;
    float aR = texture(uInkTex, uv + vec2(texel.x * 1.2, 0.0)).a;
    float aU = texture(uInkTex, uv - vec2(0.0, texel.y * 1.2)).a;
    float aD = texture(uInkTex, uv + vec2(0.0, texel.y * 1.2)).a;
    vec2 inkGrad = vec2(aR - aL, aD - aU);
    float emboss = dot(inkGrad, lightDir) * uPenEmboss * 0.15;
    col *= (1.0 - emboss);
  }

  // 1c. Directional Ballpoint / Gel Ink Specular Sheen (oil-paste glint toward light source)
  if (ink.a > 0.16 && uInkSheen > 0.005) {
    float specAlign = smoothstep(-0.25, 0.92, proj) * smoothstep(0.16, 0.82, ink.a);
    vec3 sheenTint = vec3(0.46, 0.50, 0.64);
    col += sheenTint * (specAlign * uInkSheen * (0.35 + uLightIntensity * 0.85) * 0.19);
  }

  // 2. Directional light highlight glow
  if (uLightIntensity > 0.005) {
    vec2 lightOrigin = vec2(0.5) + lightDir * 0.62;
    float dLight = length((uv - lightOrigin) * vec2(aspect, 1.0));
    float glow = smoothstep(1.65, 0.0, dLight);
    glow = glow * glow;
    float gAmt = min(0.42, uLightIntensity * 0.52) * glow;
    vec3 highlightTint = vec3(1.0, 0.99, 0.94);
    col = 1.0 - (1.0 - col) * (1.0 - highlightTint * gAmt);
  }

  // 3. Warm-neutral directional shadow falloff
  if (uShadowDepth > 0.005) {
    float t = clamp(0.5 - proj * 0.85, 0.0, 1.0);
    float s = smoothstep(0.05, 1.0, t);
    vec3 shadowTint = mix(vec3(1.0), vec3(0.24, 0.19, 0.08), min(0.56, uShadowDepth * 0.56) * s);
    col *= shadowTint;
  }

  // 4. Smooth analytical paper surface wave / slight curl + optional center fold shading
  if (uPaperRipple > 0.005) {
    float wave1 = sin(uv.x * 5.2 + uv.y * 2.8 + 0.6);
    float wave2 = cos(uv.x * 2.4 - uv.y * 4.5 + 1.4) * 0.55;
    // Slight corner lift curl near bottom-right/top-right corners
    float cornerCurl = smoothstep(0.52, 0.96, rDist) * 0.35;
    float ripple = (wave1 + wave2 + cornerCurl) * 0.052 * uPaperRipple;
    col *= (1.0 + ripple);
  }

  if (uPaperCrease > 0.01) {
    float dyCrease = (uv.y - 0.502) * 32.0;
    float creaseBand = exp(-dyCrease * dyCrease) * sin(dyCrease * 1.4) * lightDir.y;
    col *= (1.0 + creaseBand * uPaperCrease * 0.075);
  }

  // 5. Soft realistic overhead phone / hand cast shadow opposite light source
  if (uCastShadow > 0.005) {
    vec2 shCenter = vec2(0.5) - lightDir * 0.44;
    float dSh = length((uv - shCenter) * vec2(aspect * 0.92, 1.08));
    float sh = smoothstep(0.68, 0.06, dSh);
    sh = sh * sh;
    vec3 shMul = mix(vec3(1.0), vec3(0.14, 0.11, 0.05), min(0.52, uCastShadow * 0.54) * sh);
    col *= shMul;
  }

  // 6. Camera lens vignette
  if (uVignette > 0.005) {
    float vig = smoothstep(0.38, 0.92, rDist);
    vec3 vigMul = mix(vec3(1.0), vec3(0.12, 0.09, 0.04), min(0.50, uVignette * 0.54) * vig);
    col *= vigMul;
  }

  // 7. Color temperature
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

  // 8b. Contrast
  if (abs(uContrast) > 0.003) {
    float cFac = max(0.35, 1.0 + uContrast * 0.95);
    col = (col - 0.5) * cFac + 0.5;
  }

  // 8c. Saturation
  if (abs(uSaturation) > 0.003) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(luma), col, max(0.0, 1.0 + uSaturation));
  }

  // 9. Per-pixel procedural CMOS camera ISO sensor grain
  if (uCameraGrain > 0.005) {
    vec2 px = floor(uv * uResolution) + vec2(uSeed * 0.013, uSeed * 0.029);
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
        'uContrast',
        'uSaturation',
        'uCameraGrain',
        'uPenEmboss',
        'uInkSheen',
        'uLensSoftness',
        'uPaperCrease',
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

  compose(paperCanvas, paperVersion, inkCanvas, inkVersion, lighting, seed = 42, inkOptics = {}) {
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
    gl.uniform1f(this.uniforms.uContrast, lighting.contrast ?? 0.0);
    gl.uniform1f(this.uniforms.uSaturation, lighting.saturation ?? 0.0);
    gl.uniform1f(this.uniforms.uCameraGrain, lighting.cameraGrain ?? 0.20);

    const embossBase = lighting.penEmboss ?? 0.48;
    const sheenBase = lighting.inkSheen ?? 0.42;
    gl.uniform1f(this.uniforms.uPenEmboss, embossBase * (inkOptics.emboss ?? 1.0));
    gl.uniform1f(this.uniforms.uInkSheen, sheenBase * (inkOptics.sheen ?? 1.0));
    gl.uniform1f(this.uniforms.uLensSoftness, lighting.lensSoftness ?? (lighting.photoFrame ? 0.28 : 0.0));
    gl.uniform1f(this.uniforms.uPaperCrease, lighting.paperCrease ?? 0.0);
    gl.uniform1f(this.uniforms.uSeed, (seed % 997) + 1);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.canvas;
  }
}
