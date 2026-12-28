/**
 * The camera. Each displayed frame is the average of several exposures
 * taken at slightly different instants, through different points on the
 * lens, with the lamp at different points on its softbox. One mechanism
 * then yields everything a macro photograph has and a render usually
 * fakes separately: motion blur on the balance, shallow focus, soft
 * shadows and clean edges.
 *
 * A few exposures leave steps in the shadows. While the view is still,
 * frames with different exposures are blended to smooth those out; while
 * it turns, every frame uses the same ones. Either way the picture holds
 * still: showing the differences would make the light tremble.
 */
import * as THREE from 'three';

export interface Exposure {
  /** Position in the shutter interval, 0 (open) → 1 (close). */
  time: number;
  /** The lamp's position on its softbox, around 0.5. */
  lamp: [number, number];
  /** Extra offsets for reflection tracing. */
  seed: THREE.Vector4;
}

const QUAD_VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
const PHI2 = 1.32471795724;

interface Take {
  /** Place on the lens, of radius 1, and shift within the pixel. */
  lens: [number, number];
  pixel: [number, number];
  time: number;
  lamp: [number, number];
  seed: [number, number, number, number];
}

/** Move a set of points so that they balance around `middle`. */
function centred(points: [number, number][], middle: number): [number, number][] {
  const mean = [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);
  return points.map(([x, y]) => [x - mean[0] + middle, y - mean[1] + middle]);
}

/** Different sets of exposures to go through, and the share of each new
 *  frame in the blend. */
const SETS = 16;
const FRESH = 0.1;
/** Movement of the view between two frames from which it is turning, px. */
const TURNING = 0.25;

/**
 * The exposures of one frame. They balance around the middle, so that
 * the light and the blur stay in place from one set to the next, and
 * when their number changes.
 */
function takes(n: number, set: number): Take[] {
  const spin = (set * 0.61803398875) % 1;
  const each = Array.from({ length: n }, (_, i) => i);
  const lens = centred(each.map((i) => {
    const r = Math.sqrt((i + 0.5) / n);
    const a = i * 2.39996323 + spin * 2 * Math.PI;
    return [r * Math.cos(a), r * Math.sin(a)];
  }), 0);
  const pixel = centred(each.map((i) => [(0.5 + (i + 1) / PHI2 + spin) % 1, (0.5 + (i + 1) / (PHI2 * PHI2) + spin * PHI2) % 1]), 0);
  const lamp = centred(each.map((i) => [(i * 0.754877666 + spin) % 1, (i * 0.569840291 + spin * PHI2) % 1]), 0.5);
  return each.map((i) => ({
    lens: lens[i],
    pixel: pixel[i],
    // Shutter times are shuffled so blur and focus do not correlate.
    time: ((n % 5 === 0 ? i : (i * 5 + 3) % n) + 0.5) / n,
    lamp: lamp[i],
    seed: [(i * 0.754877666 + spin) % 1, (i * 0.569840291 + spin * PHI2) % 1, (i * 0.438579 + spin) % 1, (i + spin) / n],
  }));
}

export class Lens {
  samples = 8;
  /** Lens opening (caliber units): larger = shallower focus. */
  aperture = 13;

  private exposure: THREE.WebGLRenderTarget;
  private film: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private addMat: THREE.ShaderMaterial;
  private developMat: THREE.ShaderMaterial;
  private frame = 0;
  private sets: Take[][] = [];
  /** The blend so far, and the one being made from it. */
  private blend: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private blendMat: THREE.ShaderMaterial;
  /** Where a few points of the movement were in the last frame; empty
   *  when there is nothing to blend with. */
  private seen: THREE.Vector3[] = [];

  constructor(private renderer: THREE.WebGLRenderer) {
    this.exposure = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.film = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    // Mip levels feed the halation.
    const blend = (): THREE.WebGLRenderTarget =>
      new THREE.WebGLRenderTarget(4, 4, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
      });
    this.blend = [blend(), blend()];
    // What moves must not leave a trail, so the past is kept within reach
    // of what is there now. Exposures differ by about their share of the
    // light, which `uSlack` allows for.
    this.blendMat = new THREE.ShaderMaterial({
      uniforms: { tNow: { value: null }, tPast: { value: null }, uFresh: { value: 1 }, uSlack: { value: 0.2 } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tNow; uniform sampler2D tPast; uniform float uFresh; uniform float uSlack;
        void main() {
          vec3 now = texture2D( tNow, vUv ).rgb;
          if ( uFresh < 1.0 ) {
            ivec2 at = ivec2( gl_FragCoord.xy ), last = textureSize( tNow, 0 ) - 1;
            vec3 low = now, high = now;
            for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
              vec3 c = texelFetch( tNow, clamp( at + ivec2( x, y ), ivec2( 0 ), last ), 0 ).rgb;
              low = min( low, c );
              high = max( high, c );
            }
            vec3 slack = high * uSlack + 0.004;
            now = mix( clamp( texture2D( tPast, vUv ).rgb, low - slack, high + slack ), now, uFresh );
          }
          gl_FragColor = vec4( now, 1.0 );
        }`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.addMat = new THREE.ShaderMaterial({
      uniforms: { tMap: { value: null }, uWeight: { value: 1 } },
      vertexShader: QUAD_VERTEX,
      // A highlight can be far brighter than the metal around it. Averaging
      // a compressed value keeps its edges smooth with few exposures; the
      // develop pass undoes the compression.
      fragmentShader: `varying vec2 vUv; uniform sampler2D tMap; uniform float uWeight;
        void main() {
          vec3 c = min( texture2D( tMap, vUv ).rgb, vec3( 20.0 ) );
          gl_FragColor = vec4( c / ( 1.0 + 0.35 * max( c.r, max( c.g, c.b ) ) ) * uWeight, 1.0 );
        }`,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendEquation: THREE.AddEquation,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.developMat = new THREE.ShaderMaterial({
      uniforms: { tMap: { value: null }, uTime: { value: 0 }, uAspect: { value: 1 } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tMap; uniform float uTime; uniform float uAspect;
        vec3 soft( float lod, float r ) {
          vec2 px = r * exp2( lod ) / vec2( textureSize( tMap, 0 ) );
          return ( textureLod( tMap, vUv + px * vec2( 0.5, 0.5 ), lod ).rgb + textureLod( tMap, vUv + px * vec2( -0.5, 0.5 ), lod ).rgb
            + textureLod( tMap, vUv + px * vec2( 0.5, -0.5 ), lod ).rgb + textureLod( tMap, vUv + px * vec2( -0.5, -0.5 ), lod ).rgb ) * 0.25;
        }
        void main() {
          vec3 c = texture2D( tMap, vUv ).rgb;
          // Halation: bright bevels bleed a little, as they do in glass.
          vec3 glow = soft( 3.0, 1.0 ) * 0.4 + soft( 4.0, 1.0 ) * 0.3 + soft( 5.5, 1.0 ) * 0.3;
          c = mix( c, glow, 0.05 );
          c /= max( 0.05, 1.0 - 0.35 * max( c.r, max( c.g, c.b ) ) );
          vec2 d = ( vUv - 0.5 ) * vec2( min( uAspect, 1.4 ), 1.0 );
          c *= mix( 1.0, 0.3, smoothstep( 0.3, 0.85, length( d ) ) );
          gl_FragColor = vec4( c, 1.0 );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          float g = fract( sin( dot( gl_FragCoord.xy + uTime, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
          gl_FragColor.rgb += ( g - 0.5 ) * 0.014;
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.addMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setSize(w: number, h: number): void {
    this.exposure.setSize(w, h);
    this.film.setSize(w, h);
    for (const b of this.blend) b.setSize(w, h);
    this.seen = [];
    this.developMat.uniforms.uAspect.value = w / h;
  }

  /** Get the scene's shaders ready without holding up the page. */
  async prepare(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Promise<void> {
    // They depend on what is drawn into, so that has to be the film's.
    this.renderer.setRenderTarget(this.exposure);
    const ready = this.renderer.compileAsync(scene, camera);
    this.renderer.setRenderTarget(null);
    await ready;
  }

  /**
   * Take one frame. `focus` is the distance to the plane kept sharp;
   * `pose` moves the scene to each exposure's instant. `still` says that
   * nothing but the watch's own works is moving.
   */
  shoot(scene: THREE.Scene, camera: THREE.PerspectiveCamera, focus: number, still: boolean, pose: (e: Exposure) => void): void {
    const { renderer } = this;
    const n = this.samples;
    const { width, height } = this.exposure;
    const home = camera.position.clone();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    camera.updateProjectionMatrix();
    const projection = camera.projectionMatrix.clone();
    this.frame++;
    if (this.sets[0]?.length !== n) this.sets = Array.from({ length: SETS }, (_, set) => takes(n, set));
    const turned = this.turned(camera);
    const fresh = still && turned < TURNING ? FRESH + (1 - FRESH) * (turned / TURNING) : 1;
    const set = this.sets[fresh < 1 ? this.frame % SETS : 0];

    renderer.setRenderTarget(this.film);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();

    for (let i = 0; i < n; i++) {
      const { lens, pixel, time, lamp, seed } = set[i];
      const lx = lens[0] * this.aperture;
      const ly = lens[1] * this.aperture;

      // Shift the eye across the lens, and shear the view so the plane of
      // focus stays put.
      camera.position.copy(home).addScaledVector(right, lx).addScaledVector(up, ly);
      camera.projectionMatrix.copy(projection);
      const e = camera.projectionMatrix.elements;
      e[8] += (2 * pixel[0]) / width - (projection.elements[0] * lx) / focus;
      e[9] += (2 * pixel[1]) / height - (projection.elements[5] * ly) / focus;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.updateMatrixWorld();

      pose({ time, lamp, seed: new THREE.Vector4(...seed) });

      renderer.setRenderTarget(this.exposure);
      renderer.setClearColor(0x060608, 1);
      renderer.clear();
      renderer.render(scene, camera);

      this.quad.material = this.addMat;
      this.addMat.uniforms.tMap.value = this.exposure.texture;
      this.addMat.uniforms.uWeight.value = 1 / n;
      renderer.setRenderTarget(this.film);
      renderer.render(this.quadScene, this.quadCam);
    }

    camera.position.copy(home);
    camera.projectionMatrix.copy(projection);
    camera.projectionMatrixInverse.copy(projection).invert();
    camera.updateMatrixWorld();

    const [past, next] = this.blend;
    this.quad.material = this.blendMat;
    this.blendMat.uniforms.tNow.value = this.film.texture;
    this.blendMat.uniforms.tPast.value = past.texture;
    this.blendMat.uniforms.uFresh.value = fresh;
    this.blendMat.uniforms.uSlack.value = 1.5 / n;
    renderer.setRenderTarget(next);
    renderer.render(this.quadScene, this.quadCam);
    this.blend = [next, past];

    this.quad.material = this.developMat;
    this.developMat.uniforms.tMap.value = next.texture;
    this.developMat.uniforms.uTime.value = this.frame % 61;
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
  }

  /** How far the picture has moved since the last frame, px. */
  private turned(camera: THREE.PerspectiveCamera): number {
    const { width, height } = this.exposure;
    const now = [[0, 0, 60], [450, 0, 0], [-450, 0, 0], [0, 450, 0], [0, -450, 0]].map((p) => new THREE.Vector3(...p).project(camera));
    const past = this.seen;
    this.seen = now;
    if (!past.length) return Infinity;
    return Math.max(...now.map((p, i) => Math.hypot(((p.x - past[i].x) * width) / 2, ((p.y - past[i].y) * height) / 2)));
  }

  dispose(): void {
    this.exposure.dispose();
    this.film.dispose();
    for (const b of this.blend) b.dispose();
    this.blendMat.dispose();
    this.quad.geometry.dispose();
    this.addMat.dispose();
    this.developMat.dispose();
  }
}
