import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { thin, type Edit, type Point } from '../masks/edits';
import type { Rect } from '../masks/mask';
import { Icon } from './icons';
import { fit, pan, toImage, toStage, zoomAt, type Size, type View } from './view';

export type Tool = 'box' | 'brush' | 'eraser' | 'move';

interface Props {
  picture: HTMLCanvasElement;
  /** Change this when something else has been drawn on `picture`. */
  frame?: number;
  /** The cleaned picture. While present, the stage compares instead of marking. */
  cleaned: HTMLCanvasElement | null;
  edits: readonly Edit[];
  /** Gets a frame around it, to tell it from the others. */
  picked?: Rect | null;
  tool: Tool;
  /** Brush width in screen pixels, so it feels the same at every zoom. */
  brushSize: number;
  /** 0 shows only the cleaned picture, 1 only the original. */
  split: number;
  onEdit: (edit: Edit) => void;
  onSplit: (split: number) => void;
}

const PADDING = 16;
const KEY_STEP = 10;
const FILM = '#d1123b';
const LOUPE = 56;

export function Stage(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const controller = useRef<ReturnType<typeof createStage> | null>(null);

  useLayoutEffect(() => {
    const c = createStage(canvasRef.current!, latest);
    controller.current = c;
    return () => c.destroy();
  }, []);
  // A new picture starts centred. Other changes to what is shown need a redraw, and nothing else does: on a large photo each one is slow.
  useLayoutEffect(() => controller.current!.refit(), [props.picture]);
  useLayoutEffect(() => controller.current!.redraw(), [props.cleaned, props.frame, props.edits, props.picked?.x, props.picked?.y, props.picked?.width, props.picked?.height, props.tool, props.brushSize, props.split]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
      const c = controller.current!;
      if (e.key === '+' || e.key === '=') c.zoom(1.25);
      else if (e.key === '-') c.zoom(0.8);
      else if (e.key === '0') c.refit();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <div class="stage">
      <canvas ref={canvasRef} tabIndex={0} role="application" aria-label="Picture" aria-describedby="stage-help" />
      <p id="stage-help" class="sr-only">
        Arrow keys move the crosshair. Enter starts a mark and Enter again finishes it. Escape cancels.
      </p>
      {props.cleaned && <><span class="tag tag-before">Before</span><span class="tag tag-after">After</span></>}
      <div class="zoom">
        <button type="button" aria-label="Zoom out" onClick={() => controller.current!.zoom(0.8)}><Icon name="minus" /></button>
        <button type="button" aria-label="Fit to screen" onClick={() => controller.current!.refit()}><Icon name="fit" /></button>
        <button type="button" aria-label="Zoom in" onClick={() => controller.current!.zoom(1.25)}><Icon name="plus" /></button>
      </div>
    </div>
  );
}

type Gesture =
  | { kind: 'idle' }
  | { kind: 'draw'; edit: Edit }
  | { kind: 'pan'; last: Point }
  | { kind: 'split' }
  | { kind: 'pinch'; middle: Point; gap: number }
  /** Fingers are still down after a pinch. They do nothing until all are lifted. */
  | { kind: 'spent' };

/** Everything that happens on the picture: drawing, gestures and keyboard. */
function createStage(canvas: HTMLCanvasElement, latest: { current: Props }) {
  const g = canvas.getContext('2d')!;
  const film = document.createElement('canvas');
  const checks = checkerboard(g);
  const fingers = new Map<number, Point>();
  const stop = new AbortController();
  let size: Size = { width: 1, height: 1 };
  let view: View = { scale: 1, x: 0, y: 0 };
  let fitted = true;
  let gesture: Gesture = { kind: 'idle' };
  let hover: Point | null = null;
  let touching = false;
  let cross: Point | null = null;
  let frame = 0;
  /** Screen pixels per CSS pixel when the canvas was last sized. Moving to another screen changes it. */
  let ratio = devicePixelRatio;

  const redraw = () => { frame ||= requestAnimationFrame(draw); };
  const refit = () => { view = fit(latest.current.picture, size, PADDING); fitted = true; redraw(); };
  const zoomTo = (factor: number, at: Point) => { view = zoomAt(view, factor, at, latest.current.picture, size); fitted = false; redraw(); };
  const zoom = (factor: number) => zoomTo(factor, { x: size.width / 2, y: size.height / 2 });
  const panBy = (dx: number, dy: number) => { view = pan(view, dx, dy, latest.current.picture, size); fitted = false; redraw(); };

  /** The part of the picture on screen, left to right. The divider always stays inside it. */
  const visible = () => {
    const left = Math.max(0, view.x);
    return { left, width: Math.max(1, Math.min(size.width, view.x + latest.current.picture.width * view.scale) - left) };
  };

  function startEdit(at: Point): Edit {
    const { tool, brushSize } = latest.current, p = toImage(view, at);
    return tool === 'box'
      ? { kind: 'box', from: p, to: p }
      : { kind: 'stroke', points: [p], radius: brushSize / 2 / view.scale, erase: tool === 'eraser' };
  }
  function extend(edit: Edit, at: Point): Edit {
    const p = toImage(view, at);
    if (edit.kind === 'box') return { ...edit, to: p };
    if (edit.kind === 'stroke') edit.points.push(p);
    return edit;
  }
  function finish(edit: Edit) {
    // A tap with the box tool is a slip, not a mark.
    const tiny = edit.kind === 'box' && Math.max(Math.abs(edit.to.x - edit.from.x), Math.abs(edit.to.y - edit.from.y)) * view.scale < 4;
    gesture = { kind: 'idle' };
    if (!tiny) latest.current.onEdit(edit.kind === 'stroke' ? { ...edit, points: thin(edit.points, edit.radius) } : edit);
    redraw();
  }

  const position = (e: MouseEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const pinch = (): Gesture => {
    const [a, b] = [...fingers.values()];
    return { kind: 'pinch', middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const moveSplit = (at: Point) => {
    const { left, width } = visible();
    latest.current.onSplit(Math.min(1, Math.max(0, (at.x - left) / width)));
  };

  const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) =>
    canvas.addEventListener(type, fn, { ...options, signal: stop.signal });

  on('pointerdown', (e) => {
    if (e.button === 2) return;
    e.preventDefault();
    canvas.dataset.pointer = ''; // Only keyboard users need the frame around the picture.
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const at = position(e);
    fingers.set(e.pointerId, at);
    touching = e.pointerType === 'touch';
    cross = null;
    hover = at;
    if (fingers.size === 2) gesture = pinch();
    else if (fingers.size > 2 || gesture.kind === 'spent') gesture = { kind: 'spent' };
    else if (e.button === 1 || latest.current.tool === 'move' && !latest.current.cleaned) gesture = { kind: 'pan', last: at };
    else if (latest.current.cleaned) { gesture = { kind: 'split' }; moveSplit(at); }
    else gesture = { kind: 'draw', edit: startEdit(at) };
    redraw();
  });

  on('pointermove', (e) => {
    const at = position(e);
    hover = e.pointerType === 'touch' && !fingers.size ? null : at;
    if (fingers.has(e.pointerId)) {
      fingers.set(e.pointerId, at);
      if (gesture.kind === 'draw') {
        const steps = e.getCoalescedEvents?.() ?? [];
        for (const step of steps.length ? steps : [e]) gesture.edit = extend(gesture.edit, position(step));
      } else if (gesture.kind === 'pan') {
        panBy(at.x - gesture.last.x, at.y - gesture.last.y);
        gesture.last = at;
      } else if (gesture.kind === 'split') moveSplit(at);
      else if (gesture.kind === 'pinch') {
        const before = gesture, now = pinch();
        if (now.kind === 'pinch') {
          panBy(now.middle.x - before.middle.x, now.middle.y - before.middle.y);
          zoomTo(now.gap / before.gap, now.middle);
        }
        gesture = now;
      }
    }
    redraw();
  });

  const lift = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId)) return;
    if (gesture.kind === 'draw' && e.type === 'pointerup') finish(gesture.edit);
    else gesture = gesture.kind === 'pinch' || gesture.kind === 'spent' ? { kind: 'spent' } : { kind: 'idle' };
    if (!fingers.size) gesture = { kind: 'idle' };
    if (e.pointerType === 'touch') hover = null;
    redraw();
  };
  on('pointerup', lift);
  on('pointercancel', lift);
  on('lostpointercapture', lift);
  on('pointerleave', () => { if (!fingers.size) { hover = null; redraw(); } });

  on('wheel', (e) => {
    e.preventDefault();
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size.height : 1);
    zoomTo(Math.exp(-pixels * (e.ctrlKey ? 0.01 : 0.0015)), position(e));
  }, { passive: false });

  on('keydown', (e) => {
    const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const { tool, cleaned } = latest.current, step = steps[e.key];
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    delete canvas.dataset.pointer;
    if (step && (tool === 'move' || cleaned)) panBy(-step[0] * 40, -step[1] * 40);
    else if (step) {
      const by = e.shiftKey ? 1 : KEY_STEP;
      cross ??= middle();
      cross = { x: Math.min(size.width, Math.max(0, cross.x + step[0] * by)), y: Math.min(size.height, Math.max(0, cross.y + step[1] * by)) };
      if (gesture.kind === 'draw') gesture.edit = extend(gesture.edit, cross);
    } else if ((e.key === 'Enter' || e.key === ' ') && tool !== 'move' && !cleaned) {
      e.preventDefault();
      if (e.repeat) return; // One press, one action.
      cross ??= middle();
      if (gesture.kind === 'draw') finish(gesture.edit);
      else gesture = { kind: 'draw', edit: startEdit(cross) };
    } else if (e.key === 'Escape' && gesture.kind === 'draw') gesture = { kind: 'idle' };
    else return;
    e.preventDefault();
    redraw();
  });
  on('focus', () => { if (!fingers.size && canvas.matches(':focus-visible')) { cross ??= middle(); redraw(); } });
  on('blur', () => { delete canvas.dataset.pointer; cross = null; if (!fingers.size) gesture = { kind: 'idle' }; redraw(); });

  /** The middle of the picture, where the keyboard crosshair starts. */
  const middle = () => toStage(view, { x: latest.current.picture.width / 2, y: latest.current.picture.height / 2 });

  const resize = () => {
    const old = size;
    ratio = devicePixelRatio;
    size = { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 };
    canvas.width = film.width = Math.round(size.width * ratio);
    canvas.height = film.height = Math.round(size.height * ratio);
    if (fitted) refit();
    else panBy((size.width - old.width) / 2, (size.height - old.height) / 2);
    cancelAnimationFrame(frame);
    draw(); // Resizing clears the canvas, so repaint before the browser shows it.
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  /** Tells when the window moves to a screen with a different sharpness. Each question covers one ratio, so ask again. */
  (function watchRatio() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { redraw(); watchRatio(); }, { once: true, signal: stop.signal });
  })();

  function draw(): void {
    frame = 0;
    if (ratio !== devicePixelRatio) return resize();
    const { cleaned, tool, brushSize, split } = latest.current;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, size.width, size.height);
    paint(g, view, 1);
    if (cleaned) {
      const { left, width } = visible(), x = left + split * width;
      g.save();
      g.beginPath(); g.rect(0, 0, x, size.height); g.clip();
      drawPicture(g, view, latest.current.picture);
      g.restore();
      drawDivider(x);
      return;
    }
    if (hover && !touching && gesture.kind !== 'pan' && (tool === 'brush' || tool === 'eraser')) ring(hover, brushSize / 2);
    if (cross && tool !== 'move') drawCross(cross);
    if (touching && hover && gesture.kind === 'draw') drawLoupe(hover);
  }

  /** The picture with the red film over it. Used for the stage, and again for the magnifier. */
  function paint(to: CanvasRenderingContext2D, v: View, magnify: number) {
    const { cleaned, picture, edits, picked } = latest.current;
    drawPicture(to, v, cleaned ?? picture);
    if (cleaned) return;
    const f = film.getContext('2d')!, current = gesture.kind === 'draw' ? [gesture.edit] : [];
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.clearRect(0, 0, film.width, film.height);
    f.setTransform(ratio, 0, 0, ratio, 0, 0);
    f.beginPath();
    f.save();
    f.rect(v.x, v.y, picture.width * v.scale, picture.height * v.scale);
    f.clip();
    for (const edit of [...edits, ...current]) drawEdit(f, v, edit);
    f.restore();
    to.globalAlpha = 0.55;
    to.drawImage(film, 0, 0, size.width, size.height);
    to.globalAlpha = 1;
    if (picked) outline(to, v, picked, { x: picked.x + picked.width, y: picked.y + picked.height }, magnify);
    for (const edit of current) if (edit.kind === 'box') outline(to, v, edit.from, edit.to, magnify);
  }

  function drawPicture(to: CanvasRenderingContext2D, v: View, source: HTMLCanvasElement) {
    const w = source.width * v.scale, h = source.height * v.scale;
    to.fillStyle = checks;
    to.fillRect(v.x, v.y, w, h);
    to.imageSmoothingEnabled = v.scale < 3; // Show real pixels when zoomed right in.
    to.imageSmoothingQuality = 'medium';
    to.drawImage(source, v.x, v.y, w, h);
  }

  function outline(to: CanvasRenderingContext2D, v: View, a: Point, b: Point, width: number) {
    const p = toStage(v, a), q = toStage(v, b);
    to.strokeStyle = '#fff'; to.lineWidth = width + 0.5;
    to.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
  }
  function ring(at: Point, radius: number) {
    for (const [colour, width] of [['#000', 3], ['#fff', 1.5]] as const) {
      g.strokeStyle = colour; g.lineWidth = width;
      g.beginPath(); g.arc(at.x, at.y, radius, 0, Math.PI * 2); g.stroke();
    }
  }
  function drawCross({ x, y }: Point) {
    for (const [colour, width] of [['#000', 4], ['#fff', 2]] as const) {
      g.strokeStyle = colour; g.lineWidth = width;
      g.beginPath(); g.moveTo(x - 14, y); g.lineTo(x + 14, y); g.moveTo(x, y - 14); g.lineTo(x, y + 14); g.stroke();
    }
    if (latest.current.tool !== 'box') ring({ x, y }, latest.current.brushSize / 2);
  }
  function drawDivider(x: number) {
    g.fillStyle = '#000'; g.fillRect(x - 2, 0, 4, size.height);
    g.fillStyle = '#fff'; g.fillRect(x - 1, 0, 2, size.height);
    const y = size.height / 2;
    g.beginPath(); g.arc(x, y, 14, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#000'; g.lineWidth = 1.5; g.stroke();
    g.beginPath();
    for (const side of [-1, 1]) { g.moveTo(x + side * 4, y - 4); g.lineTo(x + side * 8, y); g.lineTo(x + side * 4, y + 4); }
    g.stroke();
  }
  /** A finger hides what it touches, so show that spot enlarged in the corner away from it. */
  function drawLoupe(at: Point) {
    const c = { x: at.x < size.width / 2 ? size.width - LOUPE - 12 : LOUPE + 12, y: LOUPE + 12 }, p = toImage(view, at), scale = view.scale * 2;
    g.save();
    g.beginPath(); g.arc(c.x, c.y, LOUPE, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#808080'; g.fillRect(c.x - LOUPE, c.y - LOUPE, LOUPE * 2, LOUPE * 2);
    paint(g, { scale, x: c.x - p.x * scale, y: c.y - p.y * scale }, 2);
    ring(c, latest.current.tool === 'box' ? 3 : latest.current.brushSize); // A big brush must not spill out of the glass.
    g.restore();
    ring(c, LOUPE);
  }

  return { redraw, refit, zoom, destroy: () => { stop.abort(); observer.disconnect(); cancelAnimationFrame(frame); } };
}

function drawEdit(f: CanvasRenderingContext2D, v: View, edit: Edit) {
  f.fillStyle = f.strokeStyle = FILM;
  if (edit.kind === 'box') {
    const a = toStage(v, edit.from), b = toStage(v, edit.to);
    f.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    return;
  }
  if (edit.kind !== 'stroke') return;
  f.globalCompositeOperation = edit.erase ? 'destination-out' : 'source-over';
  f.lineCap = f.lineJoin = 'round';
  f.lineWidth = edit.radius * 2 * v.scale;
  f.beginPath();
  edit.points.forEach((p, i) => { const s = toStage(v, p); if (i) f.lineTo(s.x, s.y); else { f.moveTo(s.x, s.y); f.lineTo(s.x, s.y); } });
  f.stroke();
  f.globalCompositeOperation = 'source-over';
}

/** The usual grey squares behind see-through pictures. */
function checkerboard(g: CanvasRenderingContext2D): CanvasPattern {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 16;
  const t = tile.getContext('2d')!;
  t.fillStyle = '#fff'; t.fillRect(0, 0, 16, 16);
  t.fillStyle = '#d4d4d4'; t.fillRect(0, 0, 8, 8); t.fillRect(8, 8, 8, 8);
  return g.createPattern(tile, 'repeat')!;
}
