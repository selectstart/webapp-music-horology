/**
 * The writing in the exploded view: a card that says what the tapped part
 * does and which sound drives it, a line from the card to the part, and a
 * tag with the name of whatever is under the pointer.
 */
import { layer, type LayerName, type Sound } from './layers';

/** How strongly each sound is acting right now, 0..1. */
export type Levels = Record<Sound, number>;

const SOUND_NAMES: Record<Sound, string> = { tempo: 'Tempo', loudness: 'Loudness', bass: 'Bass', brightness: 'Brightness', section: 'Song parts' };

const el = (tag: string, className: string, parent: Element): HTMLElement => {
  const e = document.createElement(tag);
  e.className = className;
  parent.appendChild(e);
  return e;
};

export class Guide {
  private root: HTMLElement;
  private hint: HTMLElement;
  private card: HTMLElement;
  private line: SVGPolylineElement;
  private dot: SVGCircleElement;
  private tagBox: HTMLElement;
  private meters: Array<{ sound: Sound; root: HTMLElement }> = [];
  private open: LayerName | null = null;

  constructor(private host: HTMLElement) {
    this.root = el('div', 'guide', host);
    this.hint = el('p', 'guide-hint', this.root);
    this.hint.textContent = 'Tap a part to see what it does and which sound drives it.';
    this.card = el('section', 'guide-card', this.root);
    this.card.setAttribute('aria-live', 'polite');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'guide-line');
    svg.setAttribute('aria-hidden', 'true');
    this.line = document.createElementNS(svg.namespaceURI, 'polyline') as SVGPolylineElement;
    this.dot = document.createElementNS(svg.namespaceURI, 'circle') as SVGCircleElement;
    this.dot.setAttribute('r', '3.5');
    svg.append(this.line, this.dot);
    this.root.appendChild(svg);
    this.tagBox = el('div', 'guide-tag', this.root);
    this.tagBox.setAttribute('aria-hidden', 'true');
  }

  /** Show or hide all of it, with the view it belongs to. */
  show(on: boolean): void {
    this.root.classList.toggle('on', on);
    if (!on) this.tag(null);
  }

  /** Zoomed in, the hint would lie across the parts. */
  zoomed(close: boolean): void {
    this.root.classList.toggle('close', close);
  }

  /** Fill the card for a part, or put it away. */
  read(name: LayerName | null): void {
    if (name === this.open) return;
    this.open = name;
    this.root.classList.toggle('reading', name !== null);
    if (!name) return;
    const part = layer(name);
    this.card.replaceChildren();
    this.meters = [];
    el('h2', '', this.card).textContent = part.name;
    el('p', '', this.card).textContent = part.does;
    const list = el('ul', '', this.card);
    for (const [sound, how] of part.driven) {
      const row = el('li', '', list);
      const meter = el('i', `meter ${sound}`, row);
      meter.setAttribute('aria-hidden', 'true');
      this.meters.push({ sound, root: meter });
      const text = el('span', '', row);
      el('b', '', text).textContent = SOUND_NAMES[sound];
      text.append(` ${how}.`);
    }
    if (part.still) el('li', 'still', list).textContent = part.still;
  }

  /** The name of the part under the pointer, at x, y in the picture. */
  tag(name: string | null, doing = '', x = 0, y = 0, finger = false): void {
    this.tagBox.classList.toggle('on', name !== null);
    if (name === null) return;
    const text = doing ? `${name}\n${doing}` : name;
    if (this.tagBox.textContent !== text) this.tagBox.textContent = text;
    const { offsetWidth: w, offsetHeight: h } = this.tagBox;
    const left = finger ? x - w / 2 : x + 18;
    const top = finger ? y - h - 44 : y + 16;
    const inX = Math.max(8, Math.min(this.host.clientWidth - w - 8, left));
    const inY = Math.max(8, Math.min(this.host.clientHeight - h - 8, top));
    this.tagBox.style.transform = `translate(${inX.toFixed(1)}px, ${inY.toFixed(1)}px)`;
  }

  /** Each frame: the line's far end, in the picture, and the meters. */
  update(at: { x: number; y: number } | null, levels: Levels): void {
    if (!this.open || !at) return;
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = this.card;
    // Out from whichever side of the card faces the part.
    const beside = at.x > offsetLeft + offsetWidth + 40;
    const from = beside ? [offsetLeft + offsetWidth + 14, offsetTop + 8] : [Math.max(offsetLeft + 12, Math.min(offsetLeft + offsetWidth - 12, at.x)), at.y < offsetTop ? offsetTop - 12 : offsetTop + offsetHeight + 12];
    const bend = beside ? [from[0] + 26, from[1]] : from;
    this.line.setAttribute('points', [from, bend, [at.x, at.y]].map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' '));
    this.dot.setAttribute('cx', at.x.toFixed(1));
    this.dot.setAttribute('cy', at.y.toFixed(1));
    for (const { sound, root } of this.meters) root.style.setProperty('--level', levels[sound].toFixed(3));
  }
}
