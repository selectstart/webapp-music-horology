/**
 * The caliber plate: gilded lettering cut into the barrel bridge, curved
 * round the barrel opening. Its text changes with the song, so it is
 * drawn to a texture and laid over the bridge.
 */
import * as THREE from 'three';
import { BARREL } from './layout';
import { RAD } from './outline';

/** The patch of bridge it covers, relative to the barrel's centre. */
const AREA = { x: -150, y: -205, w: 270, h: 130 };
const SCALE = 6;
/** Letters run round the opening, centred on this direction. */
const CENTRE_DEG = 261;

export class Engraving {
  readonly mesh: THREE.Mesh;
  private canvas = document.createElement('canvas');
  private texture: THREE.CanvasTexture;
  private shown = '';

  constructor(bridgeTop: number) {
    this.canvas.width = AREA.w * SCALE;
    this.canvas.height = AREA.h * SCALE;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.anisotropy = 8;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshPhysicalMaterial({
      map: this.texture,
      metalness: 1,
      roughness: 0.34,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(AREA.w, AREA.h), material);
    this.mesh.position.set(BARREL[0] + AREA.x + AREA.w / 2, BARREL[1] + AREA.y + AREA.h / 2, bridgeTop + 0.08);
    this.mesh.receiveShadow = true;
  }

  /** Cut one line of text round the barrel, tops of the letters inward. */
  private line(text: string, radius: number, size: number): void {
    const c = this.canvas.getContext('2d')!;
    c.font = `500 ${size}px "Helvetica Neue", Arial, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    const spacing = size * 0.2;
    const widths = [...text].map((ch) => c.measureText(ch).width + spacing);
    let along = -widths.reduce((a, b) => a + b, 0) / 2;
    [...text].forEach((ch, i) => {
      const deg = CENTRE_DEG + (along + widths[i] / 2) / radius / RAD;
      along += widths[i];
      c.save();
      c.translate(radius * Math.cos(deg * RAD) - AREA.x, AREA.y + AREA.h - radius * Math.sin(deg * RAD));
      c.rotate((270 - deg) * RAD);
      // The walls of the cut are in shadow, which sets the gilding off
      // from the bright bridge around it.
      c.strokeStyle = '#1d160b';
      c.lineWidth = size * 0.13;
      c.strokeText(ch, 0, 0);
      c.fillStyle = '#c98f35';
      c.fillText(ch, 0, 0);
      c.restore();
    });
  }

  set(first: string, second: string): void {
    if (`${first}\n${second}` === this.shown) return;
    this.shown = `${first}\n${second}`;
    const c = this.canvas.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    this.line(first, 147, 14.5);
    this.line(second, 168, 12);
    this.texture.needsUpdate = true;
  }
}
