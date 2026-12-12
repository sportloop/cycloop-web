import * as THREE from "three";
import { ATMO_UNIFORMS } from "./uniforms";

/**
 * Minimal post pipeline for the toon look (no EffectComposer):
 *
 *  1. scene → HDR target (half float, MSAA on "high") with a depth texture.
 *     Materials that opt out of ink write alpha 0 (see `toon.ts` ink mask).
 *  2. bloom: threshold + downsample to ½, ¼ and ⅛ res, separable blur at ¼/⅛.
 *     (tilt-shift adds a non-thresholded ¼-res blur, only when enabled.)
 *  3. composite (full res, one pass): screen-space ink from depth
 *     (silhouettes via depth discontinuities that can't be explained by the
 *     local plane, creases via the bend of view-space positions), height mist,
 *     bloom, tilt-shift, exposure + Neutral tone mapping, colour grade,
 *     vignette → 8-bit target.
 *  4. FXAA → canvas.
 *
 * Full-res cost: one MSAA resolve, one 9-depth-tap composite, one FXAA pass.
 */
export type ToonPostOptions = {
  quality?: "high" | "low";
  /** MSAA samples for the scene target (default 4 on high, 0 on low). */
  samples?: number;
  /** Keep the canvas background transparent (for previews over UI). */
  transparent?: boolean;
  bloom?: boolean;
  fxaa?: boolean;
  /**
   * false = render with neutral weather (no cloud shadows / wetness / night
   * glow) — for previews that share materials with a running game.
   */
  atmosphere?: boolean;
};

export type ToonPostSettings = {
  outline: boolean;
  /** Ink width in CSS pixels (scaled by the device pixel ratio, 1..2.5 device px). */
  outlineWidth: number;
  inkColor: THREE.Color;
  /** Silhouette threshold: relative depth jump (fraction of distance). */
  silhouette: number;
  /** Crease threshold: cosine of the bend angle above which a crease is inked. */
  creaseCos: number;
  /** Crease lines fade out between these distances (m). */
  creaseFade: [number, number];
  /** Silhouette lines fade out between these distances (m). */
  inkFade: [number, number];
  bloom: number;
  bloomThreshold: number;
  exposure: number;
  saturation: number;
  contrast: number;
  /** Additive shadow tint (display space). */
  lift: THREE.Color;
  /** Multiplicative highlight tint. */
  gain: THREE.Color;
  vignette: number;
  /** Height mist: density per metre at `mistBase`, falloff height (m), colour (linear). */
  mistDensity: number;
  mistBase: number;
  mistFalloff: number;
  mistColor: THREE.Color;
  /** 0..1 tilt-shift strength (aerial camera). */
  tiltShift: number;
  /** 0 = final, 1 = ink only, 2 = linear depth, 3 = ink mask, 4 = bloom. */
  debug: number;
};

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string | number> = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader,
    uniforms,
    defines,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

const BRIGHT_FRAG = /* glsl */ `
  uniform sampler2D tSrc;
  uniform vec2 texel;
  uniform float threshold;
  varying vec2 vUv;
  vec3 tap(vec2 o) {
    vec3 c = min(texture2D(tSrc, vUv + o * texel).rgb, vec3(16.0));
    float l = max(c.r, max(c.g, c.b));
    #ifdef THRESHOLD
      return c * smoothstep(threshold, threshold * 1.6 + 0.2, l);
    #else
      return c;
    #endif
  }
  void main() {
    vec3 c = tap(vec2(-0.75, -0.75)) + tap(vec2(0.75, -0.75)) + tap(vec2(-0.75, 0.75)) + tap(vec2(0.75, 0.75));
    gl_FragColor = vec4(c * 0.25, 1.0);
  }
`;

const DOWN_FRAG = /* glsl */ `
  uniform sampler2D tSrc;
  uniform vec2 texel;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tSrc, vUv + vec2(-1.0, -1.0) * texel).rgb + texture2D(tSrc, vUv + vec2(1.0, -1.0) * texel).rgb
           + texture2D(tSrc, vUv + vec2(-1.0, 1.0) * texel).rgb + texture2D(tSrc, vUv + vec2(1.0, 1.0) * texel).rgb;
    gl_FragColor = vec4(c * 0.25, 1.0);
  }
`;

// 9-tap gaussian with linear sampling (5 fetches).
const BLUR_FRAG = /* glsl */ `
  uniform sampler2D tSrc;
  uniform vec2 dir;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
    c += texture2D(tSrc, vUv + dir * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tSrc, vUv - dir * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tSrc, vUv + dir * 3.2307692308).rgb * 0.0702702703;
    c += texture2D(tSrc, vUv - dir * 3.2307692308).rgb * 0.0702702703;
    gl_FragColor = vec4(c, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform sampler2D tBloomA;
  uniform sampler2D tBloomB;
  uniform sampler2D tBlur;
  uniform vec2 texel;
  uniform float cameraNear;
  uniform float cameraFar;
  uniform float isPerspective;
  uniform float reversedDepth;
  uniform mat4 projInv;
  uniform mat4 camWorld;
  uniform float outlineOn;
  uniform float lineWidth;
  uniform vec3 inkColor;
  uniform float silhouette;
  uniform float creaseCos;
  uniform vec2 creaseFade;
  uniform vec2 inkFade;
  uniform vec2 fogRange;
  uniform float bloomStrength;
  uniform float exposure;
  uniform float saturation;
  uniform float contrast;
  uniform vec3 lift;
  uniform vec3 gain;
  uniform float vignette;
  uniform vec4 mist;       // density, base height, falloff, -
  uniform vec3 mistColor;
  uniform float tiltShift;
  uniform float transparentBg;
  uniform int debugMode;
  varying vec2 vUv;

  // Depth in the standard convention (0 near .. 1 far / background) whether or not the
  // scene was drawn with a reversed (1 near .. 0 far) depth buffer.
  float rawDepth(vec2 uv) { float d = texture2D(tDepth, uv).x; return reversedDepth > 0.5 ? 1.0 - d : d; }

  // View-space position from screen uv + raw depth (works for ortho and perspective).
  vec3 viewPos(vec2 uv, float d) {
    // Reversed depth: projInv is the reversed ([0, 1] clip-control) projection's inverse.
    vec4 p = projInv * vec4(uv * 2.0 - 1.0, reversedDepth > 0.5 ? 1.0 - d : d * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }

  // One axis of the edge detector at pixel offset o. Returns (silhouette, crease).
  vec2 edgeAxis(vec3 pc, vec2 o) {
    float dl = rawDepth(vUv - o);
    float dr = rawDepth(vUv + o);
    vec3 pl = viewPos(vUv - o, dl);
    vec3 pr = viewPos(vUv + o, dr);
    float zc = -pc.z;
    float zl = dl >= 1.0 ? cameraFar * 4.0 : -pl.z;
    float zr = dr >= 1.0 ? cameraFar * 4.0 : -pr.z;
    // Distance beyond what the local surface plane predicts (≈0 on planes,
    // even at grazing angles). Positive only on the *near* side of a jump.
    float thr = silhouette * zc + 0.02;
    float lap = zl + zr - 2.0 * zc;
    float jump = max(zl - zc, zr - zc);
    float sil = smoothstep(thr, thr * 1.5, lap) * step(thr, jump);
    // Crease: bend between the two half-segments, only where there's no jump.
    vec3 a = normalize(pr - pc);
    vec3 b = normalize(pc - pl);
    float bend = dot(a, b);
    float noJump = step(abs(lap), thr);
    float crease = (1.0 - smoothstep(creaseCos - 0.08, creaseCos, bend)) * noJump;
    return vec2(sil, crease);
  }

  vec2 edgesAt(vec3 pc, float w) {
    vec2 e = max(edgeAxis(pc, vec2(texel.x * w, 0.0)), edgeAxis(pc, vec2(0.0, texel.y * w)));
    return e;
  }

  vec3 neutralTonemap(vec3 color) {
    const float startCompression = 0.8 - 0.04;
    const float desaturation = 0.15;
    float x = min(color.r, min(color.g, color.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < startCompression) return color;
    float d = 1.0 - startCompression;
    float newPeak = 1.0 - d * d / (peak + d - startCompression);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
    return mix(color, vec3(newPeak), g);
  }

  vec3 toSRGB(vec3 c) {
    c = max(c, vec3(0.0));
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }

  void main() {
    vec4 src = texture2D(tColor, vUv);
    vec3 col = src.rgb;
    float d = rawDepth(vUv);
    vec3 pc = viewPos(vUv, d);
    float z = d >= 1.0 ? cameraFar * 4.0 : -pc.z;

    // --- Height mist (thicker low down: valleys, over the sea) ------------
    float mistAmt = 0.0;
    if (mist.x > 0.0) {
      vec3 wc = (camWorld * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 vdir = normalize(pc);
      float dist = d >= 1.0 ? 2500.0 : min(length(pc), 2500.0);
      vec3 wdir = (camWorld * vec4(vdir, 0.0)).xyz;
      float y0 = wc.y - mist.y;
      float dy = wdir.y * dist;
      float k = 1.0 / mist.z;
      float e0 = exp(-y0 * k);
      float integral = abs(dy) > 0.01 ? mist.x * mist.z * e0 * (1.0 - exp(-dy * k)) / (dy / dist) : mist.x * e0 * dist;
      mistAmt = clamp(1.0 - exp(-max(integral, 0.0)), 0.0, 0.92);
      col = mix(col, mistColor, mistAmt);
    }

    // --- Tilt-shift (aerial) ----------------------------------------------
    float blurAmt = 0.0;
    if (tiltShift > 0.0) {
      blurAmt = smoothstep(0.16, 0.46, abs(vUv.y - 0.47)) * tiltShift;
      col = mix(col, texture2D(tBlur, vUv).rgb, blurAmt);
    }

    // --- Bloom ------------------------------------------------------------
    vec3 bloom = texture2D(tBloomA, vUv).rgb * 0.55 + texture2D(tBloomB, vUv).rgb * 0.8;
    col += bloom * bloomStrength;

    // --- Ink ----------------------------------------------------------------
    float ink = 0.0;
    if (outlineOn > 0.5 && src.a > 0.5 && d < 1.0) {
      float w0 = floor(lineWidth);
      float frac = lineWidth - w0;
      vec2 e = edgesAt(pc, w0);
      if (frac > 0.05) e = max(e, edgesAt(pc, w0 + 1.0) * frac);
      float sil = e.x * (1.0 - smoothstep(inkFade.x, inkFade.y, z));
      float crease = e.y * 0.85 * (1.0 - smoothstep(creaseFade.x, creaseFade.y, z));
      ink = max(sil, crease);
      float fogF = smoothstep(fogRange.x, fogRange.y, z);
      ink *= (1.0 - fogF) * (1.0 - mistAmt) * (1.0 - blurAmt);
    }
    // Ink keeps a hint of the surface hue so lines don't look stuck-on.
    vec3 inkCol = inkColor + col * 0.12;
    col = mix(col, inkCol, ink);

    // --- Grade ------------------------------------------------------------
    col *= exposure;
    col = neutralTonemap(col);
    col = toSRGB(col);
    col = (col - 0.5) * contrast + 0.5;
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(luma), col, saturation);
    col = col * gain + lift * (1.0 - col);
    vec2 vc = vUv - 0.5;
    col *= 1.0 - vignette * smoothstep(0.35, 0.85, length(vc * vec2(1.25, 1.0)));

    if (debugMode == 1) col = vec3(1.0 - ink);
    else if (debugMode == 2) col = vec3(fract(z / 20.0));
    else if (debugMode == 3) col = vec3(src.a);
    else if (debugMode == 4) col = toSRGB(neutralTonemap(bloom));

    float alpha = 1.0;
    if (transparentBg > 0.5) alpha = max(d < 1.0 ? 1.0 : 0.0, ink);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
  }
`;

const FXAA_FRAG = /* glsl */ `
  uniform sampler2D tSrc;
  uniform vec2 texel;
  varying vec2 vUv;
  #define FXAA_REDUCE_MIN (1.0 / 128.0)
  #define FXAA_REDUCE_MUL (1.0 / 8.0)
  #define FXAA_SPAN_MAX 8.0
  void main() {
    vec4 m = texture2D(tSrc, vUv);
    vec3 rgbNW = texture2D(tSrc, vUv + vec2(-1.0, -1.0) * texel).rgb;
    vec3 rgbNE = texture2D(tSrc, vUv + vec2(1.0, -1.0) * texel).rgb;
    vec3 rgbSW = texture2D(tSrc, vUv + vec2(-1.0, 1.0) * texel).rgb;
    vec3 rgbSE = texture2D(tSrc, vUv + vec2(1.0, 1.0) * texel).rgb;
    vec3 L = vec3(0.299, 0.587, 0.114);
    float lNW = dot(rgbNW, L);
    float lNE = dot(rgbNE, L);
    float lSW = dot(rgbSW, L);
    float lSE = dot(rgbSE, L);
    float lM = dot(m.rgb, L);
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    if (lMax - lMin < max(0.0312, lMax * 0.125)) { gl_FragColor = m; return; }
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
    float dirReduce = max((lNW + lNE + lSW + lSE) * (0.25 * FXAA_REDUCE_MUL), FXAA_REDUCE_MIN);
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, vec2(-FXAA_SPAN_MAX), vec2(FXAA_SPAN_MAX)) * texel;
    vec4 a = 0.5 * (texture2D(tSrc, vUv + dir * (1.0 / 3.0 - 0.5)) + texture2D(tSrc, vUv + dir * (2.0 / 3.0 - 0.5)));
    vec4 b = a * 0.5 + 0.25 * (texture2D(tSrc, vUv - dir * 0.5) + texture2D(tSrc, vUv + dir * 0.5));
    float lB = dot(b.rgb, L);
    gl_FragColor = (lB < lMin || lB > lMax) ? a : b;
  }
`;

function target(w: number, h: number, type: THREE.TextureDataType, extra: THREE.RenderTargetOptions = {}) {
  return new THREE.WebGLRenderTarget(w, h, {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    generateMipmaps: false,
    ...extra,
  });
}

export class ToonPostPipeline {
  readonly settings: ToonPostSettings = {
    outline: true,
    outlineWidth: 1.25,
    inkColor: new THREE.Color(0.045, 0.035, 0.07),
    silhouette: 0.035,
    creaseCos: 0.55,
    creaseFade: [30, 110],
    inkFade: [220, 900],
    bloom: 0.55,
    bloomThreshold: 1.15,
    exposure: 1,
    saturation: 1.05,
    contrast: 1.02,
    lift: new THREE.Color(0, 0, 0),
    gain: new THREE.Color(1, 1, 1),
    vignette: 0.12,
    mistDensity: 0,
    mistBase: 0,
    mistFalloff: 25,
    mistColor: new THREE.Color(0.8, 0.85, 0.95),
    tiltShift: 0,
    debug: 0,
  };

  private sceneRT: THREE.WebGLRenderTarget;
  private ldrRT: THREE.WebGLRenderTarget;
  private half: THREE.WebGLRenderTarget;
  private quarterA: THREE.WebGLRenderTarget;
  private quarterB: THREE.WebGLRenderTarget;
  private eighthA: THREE.WebGLRenderTarget;
  private eighthB: THREE.WebGLRenderTarget;
  private tiltA: THREE.WebGLRenderTarget;
  private tiltB: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private bright: THREE.ShaderMaterial;
  private brightAll: THREE.ShaderMaterial;
  private down: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  private composite: THREE.ShaderMaterial;
  private fxaa: THREE.ShaderMaterial;
  private size = new THREE.Vector2();
  private width = 0;
  private height = 0;
  private useBloom: boolean;
  private useFxaa: boolean;
  private transparent: boolean;
  private atmosphere: boolean;
  private black: THREE.DataTexture;

  constructor(
    private renderer: THREE.WebGLRenderer,
    options: ToonPostOptions = {}
  ) {
    const quality = options.quality ?? "high";
    const samples = options.samples ?? (quality === "high" ? 4 : 0);
    this.useBloom = options.bloom ?? true;
    this.useFxaa = options.fxaa ?? true;
    this.transparent = options.transparent ?? false;
    this.atmosphere = options.atmosphere ?? true;
    const hdr = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
    const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    if (!hdr) this.settings.bloomThreshold = 0.92;

    // 32-bit float depth: with the renderer's reversed depth buffer (GameRenderer) it holds
    // precision out to the far plane — a 24-bit buffer z-fought the sea against the sand
    // on distant beaches (shore flicker as the camera moved).
    const depthTexture = new THREE.DepthTexture(1, 1);
    depthTexture.type = THREE.FloatType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    this.sceneRT = target(1, 1, type, { depthBuffer: true, depthTexture, samples });
    this.ldrRT = target(1, 1, THREE.UnsignedByteType);
    this.half = target(1, 1, type);
    this.quarterA = target(1, 1, type);
    this.quarterB = target(1, 1, type);
    this.eighthA = target(1, 1, type);
    this.eighthB = target(1, 1, type);
    this.tiltA = target(1, 1, type);
    this.tiltB = target(1, 1, type);

    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;

    const srcUniforms = () => ({ tSrc: { value: null as THREE.Texture | null }, texel: { value: new THREE.Vector2() } });
    this.bright = pass(BRIGHT_FRAG, { ...srcUniforms(), threshold: { value: 1 } }, { THRESHOLD: 1 });
    this.brightAll = pass(BRIGHT_FRAG, { ...srcUniforms(), threshold: { value: 0 } });
    this.down = pass(DOWN_FRAG, srcUniforms());
    this.blur = pass(BLUR_FRAG, { tSrc: { value: null }, dir: { value: new THREE.Vector2() } });
    this.fxaa = pass(FXAA_FRAG, srcUniforms());
    this.composite = pass(COMPOSITE_FRAG, {
      tColor: { value: null },
      tDepth: { value: null },
      tBloomA: { value: null },
      tBloomB: { value: null },
      tBlur: { value: null },
      texel: { value: new THREE.Vector2() },
      cameraNear: { value: 0.1 },
      cameraFar: { value: 1000 },
      isPerspective: { value: 1 },
      reversedDepth: { value: 0 },
      projInv: { value: new THREE.Matrix4() },
      camWorld: { value: new THREE.Matrix4() },
      outlineOn: { value: 1 },
      lineWidth: { value: 1 },
      inkColor: { value: new THREE.Color() },
      silhouette: { value: 0.035 },
      creaseCos: { value: 0.55 },
      creaseFade: { value: new THREE.Vector2() },
      inkFade: { value: new THREE.Vector2() },
      fogRange: { value: new THREE.Vector2(1e8, 1e9) },
      bloomStrength: { value: 0 },
      exposure: { value: 1 },
      saturation: { value: 1 },
      contrast: { value: 1 },
      lift: { value: new THREE.Color() },
      gain: { value: new THREE.Color() },
      vignette: { value: 0 },
      mist: { value: new THREE.Vector4() },
      mistColor: { value: new THREE.Color() },
      tiltShift: { value: 0 },
      transparentBg: { value: this.transparent ? 1 : 0 },
      debugMode: { value: 0 },
    });
    if (this.transparent) {
      this.composite.transparent = false;
      this.fxaa.transparent = false;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(geo, this.composite);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** Called automatically from the drawing-buffer size; exposed for API parity with OutlineEffect. */
  setSize(width: number, height: number) {
    width = Math.max(1, Math.floor(width));
    height = Math.max(1, Math.floor(height));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.sceneRT.setSize(width, height);
    this.ldrRT.setSize(width, height);
    const h2 = [Math.max(1, width >> 1), Math.max(1, height >> 1)] as const;
    const h4 = [Math.max(1, width >> 2), Math.max(1, height >> 2)] as const;
    const h8 = [Math.max(1, width >> 3), Math.max(1, height >> 3)] as const;
    this.half.setSize(...h2);
    this.quarterA.setSize(...h4);
    this.quarterB.setSize(...h4);
    this.eighthA.setSize(...h8);
    this.eighthB.setSize(...h8);
    this.tiltA.setSize(...h4);
    this.tiltB.setSize(...h4);
  }

  private draw(material: THREE.ShaderMaterial, out: THREE.WebGLRenderTarget | null) {
    this.quad.material = material;
    this.renderer.setRenderTarget(out);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  private downsample(material: THREE.ShaderMaterial, src: THREE.WebGLRenderTarget, out: THREE.WebGLRenderTarget) {
    material.uniforms.tSrc.value = src.texture;
    material.uniforms.texel.value.set(1 / src.width, 1 / src.height);
    this.draw(material, out);
  }

  private blurInto(rt: THREE.WebGLRenderTarget, tmp: THREE.WebGLRenderTarget, spread = 1) {
    const u = this.blur.uniforms;
    u.tSrc.value = rt.texture;
    u.dir.value.set(spread / rt.width, 0);
    this.draw(this.blur, tmp);
    u.tSrc.value = tmp.texture;
    u.dir.value.set(0, spread / rt.height);
    this.draw(this.blur, rt);
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    const renderer = this.renderer;
    renderer.getDrawingBufferSize(this.size);
    this.setSize(this.size.x, this.size.y);
    const s = this.settings;

    const autoReset = renderer.info.autoReset;
    if (autoReset) renderer.info.reset();
    renderer.info.autoReset = false;
    const prevTarget = renderer.getRenderTarget();

    // 1. Scene (ink mask active).
    const U = ATMO_UNIFORMS;
    const saved = [U.atmoCloud.value.w, U.atmoWet.value, U.atmoGlow.value];
    if (!this.atmosphere) {
      U.atmoCloud.value.w = 0;
      U.atmoWet.value = 0;
      U.atmoGlow.value = 1;
    }
    U.atmoMask.value = 1;
    renderer.setRenderTarget(this.sceneRT);
    renderer.render(scene, camera);
    U.atmoMask.value = 0;
    if (!this.atmosphere) [U.atmoCloud.value.w, U.atmoWet.value, U.atmoGlow.value] = saved;

    // 2. Bloom chain.
    const bloomOn = this.useBloom && s.bloom > 0;
    if (bloomOn) {
      this.bright.uniforms.threshold.value = s.bloomThreshold;
      this.downsample(this.bright, this.sceneRT, this.half);
      this.downsample(this.down, this.half, this.quarterA);
      this.blurInto(this.quarterA, this.quarterB);
      this.downsample(this.down, this.quarterA, this.eighthA);
      this.blurInto(this.eighthA, this.eighthB, 1.5);
    }
    const tilt = s.tiltShift > 0.001;
    if (tilt) {
      this.downsample(this.brightAll, this.sceneRT, this.half);
      this.downsample(this.down, this.half, this.tiltA);
      this.blurInto(this.tiltA, this.tiltB, 1.2);
      this.blurInto(this.tiltA, this.tiltB, 2.2);
    }

    // 3. Composite.
    const u = this.composite.uniforms;
    u.tColor.value = this.sceneRT.texture;
    u.tDepth.value = this.sceneRT.depthTexture;
    u.tBloomA.value = bloomOn ? this.quarterA.texture : this.black;
    u.tBloomB.value = bloomOn ? this.eighthA.texture : this.black;
    u.tBlur.value = tilt ? this.tiltA.texture : this.black;
    u.texel.value.set(1 / this.width, 1 / this.height);
    const cam = camera as THREE.PerspectiveCamera;
    u.cameraNear.value = cam.near ?? 0.1;
    u.cameraFar.value = cam.far ?? 1000;
    u.isPerspective.value = cam.isPerspectiveCamera ? 1 : 0;
    u.reversedDepth.value = renderer.state.buffers.depth.getReversed() ? 1 : 0;
    u.projInv.value.copy(camera.projectionMatrixInverse);
    u.camWorld.value.copy(camera.matrixWorld);
    u.outlineOn.value = s.outline ? 1 : 0;
    u.lineWidth.value = THREE.MathUtils.clamp(s.outlineWidth * renderer.getPixelRatio(), 1, 2.5);
    u.inkColor.value.copy(s.inkColor);
    u.silhouette.value = s.silhouette;
    u.creaseCos.value = s.creaseCos;
    u.creaseFade.value.set(s.creaseFade[0], s.creaseFade[1]);
    u.inkFade.value.set(s.inkFade[0], s.inkFade[1]);
    const fog = scene.fog as THREE.Fog | null;
    if (fog && (fog as THREE.Fog).isFog) u.fogRange.value.set(fog.near, fog.far);
    else u.fogRange.value.set(1e8, 1e9);
    u.bloomStrength.value = bloomOn ? s.bloom : 0;
    u.exposure.value = s.exposure;
    u.saturation.value = s.saturation;
    u.contrast.value = s.contrast;
    u.lift.value.copy(s.lift);
    u.gain.value.copy(s.gain);
    u.vignette.value = s.vignette;
    u.mist.value.set(s.mistDensity, s.mistBase, Math.max(1, s.mistFalloff), 0);
    u.mistColor.value.copy(s.mistColor);
    u.tiltShift.value = tilt ? s.tiltShift : 0;
    u.debugMode.value = s.debug;
    this.draw(this.composite, this.useFxaa ? this.ldrRT : prevTarget);

    // 4. FXAA.
    if (this.useFxaa) {
      this.fxaa.uniforms.tSrc.value = this.ldrRT.texture;
      this.fxaa.uniforms.texel.value.set(1 / this.width, 1 / this.height);
      this.draw(this.fxaa, prevTarget);
    }
    renderer.setRenderTarget(prevTarget);
    renderer.info.autoReset = autoReset;
  }

  dispose() {
    [this.sceneRT, this.ldrRT, this.half, this.quarterA, this.quarterB, this.eighthA, this.eighthB, this.tiltA, this.tiltB].forEach((t) => {
      t.depthTexture?.dispose();
      t.dispose();
    });
    [this.bright, this.brightAll, this.down, this.blur, this.composite, this.fxaa].forEach((m) => m.dispose());
    this.quad.geometry.dispose();
    this.black.dispose();
  }
}
