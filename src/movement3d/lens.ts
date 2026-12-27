/**
 * The camera. Each displayed frame is the average of several exposures
 * taken at slightly different instants, through different points on the
 * lens, with the lamp at different points on its softbox. One mechanism
 * then yields everything a macro photograph has and a render usually
 * fakes separately: motion blur on the balance, shallow focus, soft
 * shadows and clean edges.
 */
import * as THREE from 'three';

export interface Exposure {
  /** Position in the shutter interval, 0 (open) → 1 (close). */
  time: number;
  /** Two uniform randoms for the lamp's position on its softbox. */
  lamp: [number, number];
  /** Extra offsets for reflection tracing. */
  seed: THREE.Vector4;
}

const QUAD_VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
const PHI2 = 1.32471795724;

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

  constructor(private renderer: THREE.WebGLRenderer) {
    this.exposure = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.film = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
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
    this.developMat.uniforms.uAspect.value = w / h;
  }

  /**
   * Take one frame. `focus` is the distance to the plane kept sharp;
   * `pose` moves the scene to each exposure's instant.
   */
  shoot(scene: THREE.Scene, camera: THREE.PerspectiveCamera, focus: number, pose: (e: Exposure) => void): void {
    const { renderer } = this;
    const n = this.samples;
    const { width, height } = this.exposure;
    const home = camera.position.clone();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    camera.updateProjectionMatrix();
    const projection = camera.projectionMatrix.clone();
    const spin = (this.frame * 0.61803398875) % 1;
    this.frame++;

    renderer.setRenderTarget(this.film);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();

    for (let i = 0; i < n; i++) {
      const r = Math.sqrt((i + 0.5) / n) * this.aperture;
      const a = (i * 2.39996323 + spin * Math.PI * 2) % (Math.PI * 2);
      const lx = r * Math.cos(a);
      const ly = r * Math.sin(a);
      const jx = ((0.5 + (i + 1) / PHI2 + spin) % 1) - 0.5;
      const jy = ((0.5 + (i + 1) / (PHI2 * PHI2) + spin) % 1) - 0.5;

      // Shift the eye across the lens, and shear the view so the plane of
      // focus stays put.
      camera.position.copy(home).addScaledVector(right, lx).addScaledVector(up, ly);
      camera.projectionMatrix.copy(projection);
      const e = camera.projectionMatrix.elements;
      e[8] += (2 * jx) / width - (projection.elements[0] * lx) / focus;
      e[9] += (2 * jy) / height - (projection.elements[5] * ly) / focus;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.updateMatrixWorld();

      // Shutter times are shuffled so blur and focus do not correlate.
      const slot = (i * 5 + 3) % n;
      const time = ((n % 5 === 0 ? i : slot) + spin) / n;
      const u = (i * 0.754877666 + spin) % 1;
      const v = (i * 0.569840291 + spin * 0.5) % 1;
      pose({ time, lamp: [u, v], seed: new THREE.Vector4(u, v, (i * 0.438579 + spin) % 1, (i + spin) / n) });

      renderer.setRenderTarget(this.exposure);
      renderer.setClearColor(0x060608, 1);
      renderer.clear();
      renderer.render(scene, camera);

      this.quad.material = this.addMat;
      this.addMat.uniforms.tMap.value = this.exposure.texture;
      this.addMat.uniforms.uWeight.value = 1 / n;
      // Mip levels feed the halation; only the finished film needs them.
      this.film.texture.generateMipmaps = i === n - 1;
      renderer.setRenderTarget(this.film);
      renderer.render(this.quadScene, this.quadCam);
    }

    camera.position.copy(home);
    camera.projectionMatrix.copy(projection);
    camera.projectionMatrixInverse.copy(projection).invert();
    camera.updateMatrixWorld();

    this.quad.material = this.developMat;
    this.developMat.uniforms.tMap.value = this.film.texture;
    this.developMat.uniforms.uTime.value = this.frame % 61;
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
  }

  dispose(): void {
    this.exposure.dispose();
    this.film.dispose();
    this.quad.geometry.dispose();
    this.addMat.dispose();
    this.developMat.dispose();
  }
}
