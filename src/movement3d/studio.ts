/**
 * The photographic studio around the movement: softboxes on black, the
 * way watches are shot. Polished metal has no look of its own, only
 * reflections, so this room is most of what the eye reads as "real".
 */
import * as THREE from 'three';

/** Direction of the main softbox before the bench lamp is moved. */
export const KEY_DIR = new THREE.Vector3(-0.42, 0.5, 0.76).normalize();

/** A panel whose light falls off toward its edges, like a real softbox. */
function panel(w: number, h: number, color: THREE.ColorRepresentation, power: number, falloff = 0.55): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(color).multiplyScalar(power) },
      uFalloff: { value: falloff },
    },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: `varying vec2 vUv; uniform vec3 uColor; uniform float uFalloff;
      void main() {
        vec2 e = smoothstep( vec2( 1.0 ), vec2( 1.0 - uFalloff ), abs( vUv ) );
        gl_FragColor = vec4( uColor * e.x * e.y * mix( 0.6, 1.0, exp( - dot( vUv, vUv ) * 1.4 ) ), 1.0 );
      }`,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
}

export function buildStudio(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const room = new THREE.Scene();
  room.background = new THREE.Color(0.016, 0.017, 0.021);

  const place = (m: THREE.Mesh, dir: THREE.Vector3, d: number): void => {
    m.position.copy(dir).normalize().multiplyScalar(d);
    m.up.set(0, 0, 1);
    m.lookAt(0, 0, 0);
    room.add(m);
  };

  // Light tent: a dim ceiling, brighter to one side, so polished tops
  // shade from grey to dark instead of dropping to black.
  place(panel(30, 26, '#e6ebf5', 0.62, 1), new THREE.Vector3(-0.1, 0.5, 1), 8);

  // The bench it stands on, which the flanks of the bridges reflect.
  place(panel(34, 34, '#aeb4c0', 0.3, 0.9), new THREE.Vector3(0, 0, -1), 6);

  // Main overhead softbox, slightly warm.
  place(panel(10, 7, '#fff1de', 4.6, 0.8), KEY_DIR, 7.5);
  // Cool fill on the far side, low and long.
  place(panel(15, 3.2, '#cfe0ff', 2.6), new THREE.Vector3(0.85, -0.3, 0.42), 10);
  // Strips just above the horizon: these draw the bright bevel lines.
  place(panel(9, 1.5, '#ffffff', 9), new THREE.Vector3(-0.95, -0.35, 0.2), 10);
  place(panel(7, 1.2, '#ffe9cf', 7), new THREE.Vector3(0.35, 0.95, 0.16), 10);
  place(panel(5, 1.1, '#dfe9ff', 6), new THREE.Vector3(0.2, -1, 0.24), 10);
  // A small hard kicker for sparkle on screws and jewels.
  place(panel(1.5, 1.5, '#ffffff', 18, 0.35), new THREE.Vector3(0.3, 0.28, 0.9), 7.5);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0, 0.1, 50, { size: 512 });
  pmrem.dispose();
  room.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  return target as THREE.WebGLRenderTarget;
}
