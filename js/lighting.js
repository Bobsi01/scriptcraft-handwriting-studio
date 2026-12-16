/**
 * Realistic Lighting, Shadow, Color Temperature & Camera Sensor Pipeline
 * Applied OVER both the paper and the handwriting ink so the entire sheet
 * looks naturally illuminated and photographed rather than flat-rendered.
 */

export const LIGHTING_PRESETS = {
  'natural-desk': {
    id: 'natural-desk',
    name: 'Natural Desk Photo',
    lightAngle: 315,        // Top-left warm desk lamp / window
    lightIntensity: 0.44,
    shadowDepth: 0.30,
    vignette: 0.20,
    warmth: 0.12,           // Slightly warm indoor light
    exposure: 0.05,
    contrast: 0.0,
    saturation: 0.0,
    paperRipple: 0.26,      // Subtle physical paper wave shading
    castShadow: 0.16,       // Soft phone/hand corner shadow
    cameraGrain: 0.20,
    penEmboss: 0.48,
    inkSheen: 0.42,
    lensSoftness: 0.28,
    paperCrease: 0.14,
    photoFrame: true,
    deskStyle: 'office-desk',
    tiltDeg: -0.6
  },
  'window-daylight': {
    id: 'window-daylight',
    name: 'Window Daylight',
    lightAngle: 285,
    lightIntensity: 0.38,
    shadowDepth: 0.22,
    vignette: 0.14,
    warmth: -0.08,          // Cool-neutral daylight
    exposure: 0.08,
    contrast: 0.04,
    saturation: 0.0,
    paperRipple: 0.20,
    castShadow: 0.06,
    cameraGrain: 0.14,
    penEmboss: 0.42,
    inkSheen: 0.48,
    lensSoftness: 0.22,
    paperCrease: 0.08,
    photoFrame: true,
    deskStyle: 'office-desk',
    tiltDeg: 0.4
  },
  'warm-lamp': {
    id: 'warm-lamp',
    name: 'Warm Study Lamp',
    lightAngle: 225,        // Top-right warm lamp
    lightIntensity: 0.56,
    shadowDepth: 0.48,
    vignette: 0.38,
    warmth: 0.36,           // Rich tungsten lamp warmth
    exposure: -0.03,
    contrast: 0.06,
    saturation: 0.08,
    paperRipple: 0.34,
    castShadow: 0.32,
    cameraGrain: 0.28,
    penEmboss: 0.58,
    inkSheen: 0.54,
    lensSoftness: 0.34,
    paperCrease: 0.18,
    photoFrame: true,
    deskStyle: 'warm-wood',
    tiltDeg: -1.1
  },
  'overhead-phone': {
    id: 'overhead-phone',
    name: 'Phone Overhead Shadow',
    lightAngle: 335,
    lightIntensity: 0.36,
    shadowDepth: 0.42,
    vignette: 0.30,
    warmth: 0.10,
    exposure: 0.0,
    contrast: 0.04,
    saturation: 0.0,
    paperRipple: 0.32,
    castShadow: 0.48,       // Prominent soft hand/phone shadow from bottom-right
    cameraGrain: 0.26,
    penEmboss: 0.50,
    inkSheen: 0.38,
    lensSoftness: 0.36,
    paperCrease: 0.20,
    photoFrame: true,
    deskStyle: 'office-desk',
    tiltDeg: 0.85
  },
  'clean-scan': {
    id: 'clean-scan',
    name: 'Clean Flat Scan',
    lightAngle: 315,
    lightIntensity: 0.10,
    shadowDepth: 0.06,
    vignette: 0.05,
    warmth: 0.0,
    exposure: 0.04,
    contrast: 0.06,
    saturation: 0.0,
    paperRipple: 0.05,
    castShadow: 0.0,
    cameraGrain: 0.05,
    penEmboss: 0.14,
    inkSheen: 0.10,
    lensSoftness: 0.04,
    paperCrease: 0.0,
    photoFrame: false,
    deskStyle: 'office-desk',
    tiltDeg: 0
  },
  'flat-scan': {
    id: 'flat-scan',
    name: 'Flat Scan (Paper Only)',
    lightAngle: 315,
    lightIntensity: 0.0,
    shadowDepth: 0.0,
    vignette: 0.0,
    warmth: 0.0,
    exposure: 0.06,
    contrast: 0.10,
    saturation: 0.04,
    paperRipple: 0.0,
    castShadow: 0.0,
    cameraGrain: 0.02,
    penEmboss: 0.0,
    inkSheen: 0.0,
    lensSoftness: 0.0,
    paperCrease: 0.0,
    photoFrame: false,
    deskStyle: 'office-desk',
    tiltDeg: 0
  }
};

let cachedSensorNoise = null;

function getSensorNoiseTile() {
  if (cachedSensorNoise) return cachedSensorNoise;
  const size = 256;
  const c =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(size, size)
      : Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  let a = 1337901;
  const rand = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    const lum = (rand() - 0.5) * 60;
    // Slight chroma variance like real phone CMOS sensors
    d[idx] = Math.max(0, Math.min(255, 128 + lum + (rand() - 0.5) * 14));
    d[idx + 1] = Math.max(0, Math.min(255, 128 + lum + (rand() - 0.5) * 10));
    d[idx + 2] = Math.max(0, Math.min(255, 128 + lum + (rand() - 0.5) * 16));
    d[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  cachedSensorNoise = c;
  return c;
}

/**
 * Applies physical paper lighting, subtle surface ripple, directional gradient,
 * cast shadow, color temperature, exposure, and camera sensor grain.
 */
export function applyPaperLighting(ctx, w, h, lighting) {
  const {
    lightAngle = 315,
    lightIntensity = 0.4,
    shadowDepth = 0.34,
    vignette = 0.22,
    warmth = 0.12,
    exposure = 0.0,
    contrast = 0.0,
    saturation = 0.0,
    paperRipple = 0.25,
    castShadow = 0.18,
    cameraGrain = 0.20
  } = lighting;

  ctx.save();

  // 1. Directional light source + natural falloff across paper
  const rad = (lightAngle * Math.PI) / 180;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const diag = Math.hypot(w, h) * 0.62;
  const sx = cx + Math.cos(rad) * diag;
  const sy = cy + Math.sin(rad) * diag;
  const ex = cx - Math.cos(rad) * diag;
  const ey = cy - Math.sin(rad) * diag;

  if (lightIntensity > 0.01) {
    // Highlight glow near light source
    const glow = ctx.createRadialGradient(sx, sy, w * 0.05, sx, sy, diag * 1.65);
    glow.addColorStop(0, `rgba(255, 252, 238, ${Math.min(0.45, lightIntensity * 0.58)})`);
    glow.addColorStop(0.55, `rgba(255, 250, 235, ${lightIntensity * 0.12})`);
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  if (shadowDepth > 0.01) {
    // Warm-neutral shadow falloff toward opposite side (keeps yellow vibrant, white clean)
    const dirShadow = ctx.createLinearGradient(sx, sy, ex, ey);
    dirShadow.addColorStop(0, 'rgba(0, 0, 0, 0)');
    dirShadow.addColorStop(0.50, `rgba(68, 54, 24, ${shadowDepth * 0.14})`);
    dirShadow.addColorStop(1, `rgba(54, 42, 16, ${Math.min(0.58, shadowDepth * 0.58)})`);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = dirShadow;
    ctx.fillRect(0, 0, w, h);
  }

  // 2. Subtle physical paper surface wave / slight curl shading
  if (paperRipple > 0.01) {
    ctx.globalCompositeOperation = 'soft-light';
    const ripple = ctx.createLinearGradient(0, h * 0.1, w, h * 0.9);
    const a = paperRipple * 0.22;
    ripple.addColorStop(0.0, `rgba(255, 255, 255, ${a * 0.8})`);
    ripple.addColorStop(0.28, `rgba(0, 0, 0, ${a * 0.55})`);
    ripple.addColorStop(0.58, `rgba(255, 255, 255, ${a * 0.75})`);
    ripple.addColorStop(0.84, `rgba(0, 0, 0, ${a * 0.65})`);
    ripple.addColorStop(1.0, `rgba(255, 255, 255, ${a * 0.3})`);
    ctx.fillStyle = ripple;
    ctx.fillRect(0, 0, w, h);
  }

  // 3. Soft realistic hand / phone overhead cast shadow (positioned opposite light)
  if (castShadow > 0.01) {
    ctx.globalCompositeOperation = 'multiply';
    const shadowX = cx - Math.cos(rad) * w * 0.42;
    const shadowY = cy - Math.sin(rad) * h * 0.48;
    const shGrad = ctx.createRadialGradient(
      shadowX,
      shadowY,
      w * 0.04,
      shadowX,
      shadowY,
      w * 0.62
    );
    shGrad.addColorStop(0, `rgba(24, 18, 8, ${Math.min(0.55, castShadow * 0.56)})`);
    shGrad.addColorStop(0.55, `rgba(28, 22, 10, ${castShadow * 0.24})`);
    shGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = shGrad;
    ctx.fillRect(0, 0, w, h);
  }

  // 4. Camera lens vignette
  if (vignette > 0.01) {
    ctx.globalCompositeOperation = 'multiply';
    const vig = ctx.createRadialGradient(
      cx,
      cy,
      Math.min(w, h) * 0.34,
      cx,
      cy,
      Math.hypot(w, h) * 0.6
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(0.7, `rgba(24, 18, 8, ${vignette * 0.16})`);
    vig.addColorStop(1, `rgba(18, 14, 6, ${Math.min(0.55, vignette * 0.58)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  // 5. Color temperature (warm tungsten vs cool window daylight)
  if (Math.abs(warmth) > 0.01) {
    ctx.globalCompositeOperation = warmth > 0 ? 'soft-light' : 'color';
    if (warmth > 0) {
      ctx.fillStyle = `rgba(255, 188, 92, ${Math.min(0.36, warmth * 0.45)})`;
    } else {
      ctx.fillStyle = `rgba(145, 195, 255, ${Math.min(0.24, Math.abs(warmth) * 0.35)})`;
    }
    ctx.fillRect(0, 0, w, h);
  }

  // 6. Brightness / Exposure adjustment
  if (Math.abs(exposure) > 0.005) {
    if (exposure > 0) {
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = `rgba(255, 253, 245, ${Math.min(0.38, exposure * 0.8)})`;
    } else {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.42, Math.abs(exposure) * 0.85)})`;
    }
    ctx.fillRect(0, 0, w, h);
  }

  // 6b. Paper & ink contrast fallback
  if (Math.abs(contrast) > 0.01) {
    ctx.globalCompositeOperation = contrast > 0 ? 'overlay' : 'source-over';
    ctx.fillStyle = contrast > 0
      ? `rgba(128, 128, 128, ${Math.min(0.45, contrast * 0.6)})`
      : `rgba(128, 128, 128, ${Math.min(0.38, Math.abs(contrast) * 0.5)})`;
    ctx.fillRect(0, 0, w, h);
  }

  // 6c. Paper saturation fallback
  if (Math.abs(saturation) > 0.01) {
    ctx.globalCompositeOperation = saturation > 0 ? 'saturation' : 'color';
    ctx.fillStyle = saturation > 0
      ? `rgba(255, 220, 40, ${Math.min(0.35, saturation * 0.5)})`
      : `rgba(128, 128, 128, ${Math.min(0.55, Math.abs(saturation) * 0.7)})`;
    ctx.fillRect(0, 0, w, h);
  }

  // 7. Unified smartphone sensor ISO micro-grain (blends vector ink seamlessly into photo!)
  if (cameraGrain > 0.01) {
    const noisePat = ctx.createPattern(getSensorNoiseTile(), 'repeat');
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = Math.min(0.32, cameraGrain * 0.34);
    ctx.fillStyle = noisePat;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.restore();
}
