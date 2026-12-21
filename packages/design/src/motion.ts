// ShiftGuard motion. Every animation explains a change; with reduced motion none runs.
// Plain Web Animations: no library, and nothing the strict CSP would block.

const reduced = () =>
  typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
export const isCalm = () => reduced() || document.hidden;

const OUT = 'cubic-bezier(.23,1,.32,1)';
const IN_OUT = 'cubic-bezier(.77,0,.175,1)';
const all = (selector: string, root: ParentNode) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const box = (e: Element) => e.getBoundingClientRect();

/** Each finding travels its lane: the ones that stop hit the post, the others cross it. */
export function arrive(root: HTMLElement): void {
  if (isCalm()) return;
  all('.lane', root).forEach((lane, index) => {
    const track = lane.querySelector('.track');
    const post = lane.querySelector<HTMLElement>('.post');
    if (track === null || post === null) return;
    const left = box(track).left;
    const start = index * 55;
    const fly = (cells: [HTMLElement, DOMRect][], base: number, easing: string) => {
      const step = Math.min(16, 460 / Math.max(1, cells.length));
      cells.forEach(([cell, r], i) => {
        cell.animate(
          [
            { transform: `translateX(${String(left - r.left)}px)`, opacity: 0 },
            { opacity: 1, offset: 0.18 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 620, delay: base + i * step, easing, fill: 'backwards' },
        );
      });
    };
    const measured = (selector: string) =>
      all(selector, lane).map((c): [HTMLElement, DOMRect] => [c, box(c)]);
    const stopping = measured('.cells.a i').sort((x, y) => y[1].right - x[1].right);
    fly(
      measured('.cells.b i').sort((x, y) => y[1].left - x[1].left),
      start,
      OUT,
    );
    fly(stopping, start + 160, 'cubic-bezier(.3,.9,.3,1)');
    if (stopping.length > 0) hit(post, start + 480);
    lane.querySelector('.lane-st')?.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 260,
      delay: start + 520,
      fill: 'backwards',
    });
  });
}

function hit(post: HTMLElement, delay: number): void {
  const still = { transform: 'none', filter: 'drop-shadow(0 0 0 transparent)' };
  post.animate(
    [
      still,
      { transform: 'translateX(3px)', filter: 'drop-shadow(0 0 9px #ff8a66)', offset: 0.25 },
      still,
    ],
    { duration: 460, delay, easing: OUT },
  );
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  /** Seconds since it appeared; negative while it waits. */
  age: number;
  life: number;
  color: string;
}

const pixelRatio = () => Math.min(2, window.devicePixelRatio || 1);

/** Closed findings break apart, on one canvas so hundreds of nodes are not created. */
const sparks = {
  canvas: undefined as HTMLCanvasElement | undefined,
  list: [] as Spark[],
  frame: 0,
  last: 0,
};

export function burst(cells: readonly HTMLElement[]): void {
  if (isCalm() || cells.length === 0) return;
  if (sparks.canvas === undefined) {
    sparks.canvas = document.createElement('canvas');
    sparks.canvas.className = 'sparks';
    sparks.canvas.setAttribute('aria-hidden', 'true');
    document.body.append(sparks.canvas);
    // They are placed on the screen, not on the page: scrolling would leave them behind.
    const stop = () => {
      sparks.list = [];
    };
    addEventListener('scroll', stop, { passive: true });
  }
  const ratio = pixelRatio();
  if (sparks.list.length === 0) {
    sparks.canvas.width = innerWidth * ratio;
    sparks.canvas.height = innerHeight * ratio;
  }
  const each = cells.length > 24 ? 3 : 6;
  cells.forEach((cell, i) => {
    const r = box(cell);
    if (r.bottom < 0 || r.top > innerHeight) return;
    const color = getComputedStyle(cell).getPropertyValue('--c');
    for (let k = 0; k < each; k += 1) {
      const angle = Math.random() * 2 * Math.PI;
      const speed = 40 + Math.random() * 130;
      sparks.list.push({
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        vx: Math.cos(angle) * speed + 50,
        vy: Math.sin(angle) * speed - 50,
        size: Math.max(2, r.width * (0.14 + Math.random() * 0.16)),
        age: -Math.min(i * 9, 300) / 1000,
        life: 0.45 + Math.random() * 0.35,
        color,
      });
    }
  });
  if (sparks.frame === 0) {
    sparks.last = performance.now();
    sparks.frame = requestAnimationFrame(drawSparks);
  }
}

function drawSparks(now: number): void {
  const g = sparks.canvas?.getContext('2d');
  if (g === undefined || g === null) return;
  const ratio = pixelRatio();
  const dt = Math.min(0.04, (now - sparks.last) / 1000);
  sparks.last = now;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, innerWidth, innerHeight);
  for (const p of sparks.list) {
    p.age += dt;
    if (p.age < 0 || p.age >= p.life) continue;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 260 * dt;
    p.vx *= 0.97;
    g.globalAlpha = 1 - p.age / p.life;
    g.fillStyle = p.color;
    g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  sparks.list = sparks.list.filter((p) => p.age < p.life);
  sparks.frame = sparks.list.length > 0 ? requestAnimationFrame(drawSparks) : 0;
}

/** The gate opens: a green light crosses the lane from the post. */
export function sweep(lane: HTMLElement): void {
  if (isCalm()) return;
  const light = document.createElement('span');
  light.className = 'sweep';
  lane.querySelector('.track')?.append(light);
  light.animate(
    [
      { transform: 'scaleX(0)', opacity: 0.85 },
      { transform: 'scaleX(1)', opacity: 0.5, offset: 0.6 },
      { transform: 'scaleX(1)', opacity: 0 },
    ],
    { duration: 850, delay: 180, easing: OUT, fill: 'backwards' },
  ).onfinish = () => {
    light.remove();
  };
}

export function pop(e: Element | null): void {
  if (e === null || isCalm()) return;
  e.animate(
    [
      { transform: 'translateY(8px)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: 280, easing: OUT },
  );
}

/** A number rolls up or down to its new value. `now` holds it; `old` is decoration. */
export function roll(now: HTMLElement, from: number, to: number): void {
  if (isCalm()) return;
  const side = to < from ? 1 : -1;
  const old = document.createElement('span');
  old.className = 'roll-old';
  old.setAttribute('aria-hidden', 'true');
  old.textContent = String(from);
  now.parentElement?.append(old);
  const options = { duration: 420, easing: OUT };
  now.animate(
    [
      { transform: `translateY(${String(-70 * side)}%)`, opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    options,
  );
  old.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: `translateY(${String(70 * side)}%)`, opacity: 0 },
    ],
    { ...options, fill: 'forwards' },
  ).onfinish = () => {
    old.remove();
  };
}

/** Where every cell and post is, to animate from there after the layout changes. */
export type Spots = Map<string, DOMRect>;

function spotsOf(root: HTMLElement): [string, HTMLElement][] {
  return all('.lane', root).flatMap((lane) => {
    const name = lane.dataset['lane'] ?? '';
    const post = lane.querySelector<HTMLElement>('.post');
    const cells = all('.cells i', lane).map((c): [string, HTMLElement] => [
      `${name} ${c.dataset['id'] ?? ''}`,
      c,
    ]);
    return post === null ? cells : [[`${name} post`, post], ...cells];
  });
}

export const spots = (root: HTMLElement): Spots =>
  new Map(spotsOf(root).map(([key, e]) => [key, box(e)]));

/** FLIP: each piece travels from where it was to its new place. */
export function flip(root: HTMLElement, before: Spots): void {
  if (isCalm()) return;
  for (const [key, e] of spotsOf(root)) {
    const a = before.get(key);
    const b = box(e);
    if (a === undefined || (a.left === b.left && a.top === b.top)) continue;
    e.animate(
      [
        { transform: `translate(${String(a.left - b.left)}px,${String(a.top - b.top)}px)` },
        { transform: 'none' },
      ],
      { duration: 520, easing: IN_OUT, fill: 'backwards' },
    );
  }
}

/** Charts grow from their base line the first time they are seen. Returns how to stop waiting. */
export function growOnView(
  root: HTMLElement,
  selector: string,
  axis: 'X' | 'Y',
  step: number,
): () => void {
  if (isCalm() || typeof IntersectionObserver !== 'function') return () => undefined;
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (entry?.isIntersecting !== true) return;
      observer.disconnect();
      root.querySelectorAll(selector).forEach((e, i) => {
        e.animate([{ transform: `scale${axis}(0)` }, { transform: 'none' }], {
          duration: 620,
          delay: i * step,
          easing: OUT,
          fill: 'backwards',
        });
      });
    },
    { threshold: 0.25 },
  );
  observer.observe(root);
  return () => {
    observer.disconnect();
  };
}

/** Changes the theme inside a circle that grows from the button, where the browser can. */
export function switchTheme(button: Element, apply: () => void): void {
  if (typeof document.startViewTransition !== 'function' || isCalm()) {
    apply();
    return;
  }
  const b = box(button);
  const x = b.left + b.width / 2;
  const y = b.top + b.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const root = document.documentElement;
  root.dataset['vt'] = 'theme';
  const transition = document.startViewTransition(apply);
  const at = `${String(x)}px ${String(y)}px`;
  transition.ready
    .then(() => {
      root.animate(
        { clipPath: [`circle(0 at ${at})`, `circle(${String(radius)}px at ${at})`] },
        { duration: 620, easing: IN_OUT, pseudoElement: '::view-transition-new(root)' },
      );
    })
    .catch(() => undefined);
  void transition.finished.finally(() => {
    delete root.dataset['vt'];
  });
}

/* ---- Cover: a live gate with invented data. It only shows how the gate works. ---- */

const KINDS = ['critical', 'high', 'medium', 'low'] as const;
type Kind = (typeof KINDS)[number];
const SIZE: Record<Kind, number> = { critical: 1, high: 1, medium: 0.8, low: 0.62 };
const LANES = 4;
const OPEN_SECONDS = 1.5;

interface Item {
  kind: Kind;
  stops: boolean;
  x: number;
  held: boolean;
}
interface LiveLane {
  items: Item[];
  wait: number;
  speed: number;
  capacity: number;
  hit: number;
  open: number;
}

export interface LiveGate {
  pause: (paused: boolean) => void;
  stop: () => void;
}

export function liveGate(host: HTMLElement): LiveGate | undefined {
  if (reduced()) return undefined;
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  if (g === null) return undefined;
  canvas.className = 'live';
  canvas.setAttribute('aria-hidden', 'true');
  host.classList.add('on');
  host.prepend(canvas);
  const style = getComputedStyle(host);
  const colors = Object.fromEntries(
    KINDS.map((k) => [k, style.getPropertyValue(`--${k}`).trim()]),
  ) as Record<Kind, string>;

  let width = 0;
  let height = 0;
  let cell = 20;
  let lanes: LiveLane[] = [];
  let dust: Spark[] = [];
  let last = 0;
  let paused = false;
  let frame = 0;

  const gateX = () => width * (width < 700 ? 0.5 : 0.42);
  const gap = () => (height - 40 - LANES * cell * 2) / (LANES - 1);
  const top = (i: number) => 20 + i * (cell * 2 + gap());
  const randomKind = (): Kind => {
    const r = Math.random();
    if (r < 0.1) return 'critical';
    if (r < 0.36) return 'high';
    return r < 0.74 ? 'medium' : 'low';
  };

  function release(lane: LiveLane, index: number): void {
    for (const item of lane.items.filter((i) => i.held)) {
      for (let k = 0; k < 5; k += 1) {
        const angle = Math.random() * 2 * Math.PI;
        const speed = 50 + Math.random() * 150;
        dust.push({
          x: item.x + cell / 2,
          y: top(index) + cell * 1.5,
          vx: Math.cos(angle) * speed + 60,
          vy: Math.sin(angle) * speed - 40,
          size: cell * (0.12 + Math.random() * 0.14),
          age: 0,
          life: 0.5 + Math.random() * 0.4,
          color: colors[item.kind],
        });
      }
    }
    lane.items = lane.items.filter((i) => !i.held);
    lane.open = OPEN_SECONDS;
  }

  function step(dt: number): void {
    const x = gateX();
    lanes.forEach((lane, index) => {
      lane.wait -= dt;
      lane.hit = Math.max(0, lane.hit - dt * 2.6);
      lane.open = Math.max(0, lane.open - dt);
      if (lane.wait <= 0) {
        const kind = randomKind();
        const stops = kind === 'critical' || kind === 'high';
        lane.items.push({ kind, stops, x: -cell * 2, held: false });
        lane.wait = (cell * 1.5) / lane.speed + Math.random() * 0.55;
      }
      let queue = 0;
      for (const item of lane.items) {
        if (!item.stops) {
          item.x += lane.speed * dt;
          continue;
        }
        queue += 1;
        const goal = x - 12 - cell * queue;
        if (item.x >= goal) {
          item.held = true;
          item.x = goal;
          continue;
        }
        item.x = Math.min(goal, item.x + lane.speed * 1.25 * dt);
        if (item.x === goal && !item.held) {
          item.held = true;
          if (queue === 1 || lane.hit < 0.5) lane.hit = 1;
        }
      }
      if (lane.items.filter((i) => i.held).length >= lane.capacity && lane.open <= 0) {
        release(lane, index);
      }
      lane.items = lane.items.filter((i) => i.x < width + cell * 3);
    });
    for (const p of dust) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 240 * dt;
    }
    dust = dust.filter((p) => p.age < p.life);
  }

  function draw(g: CanvasRenderingContext2D): void {
    const x = gateX();
    g.clearRect(0, 0, width, height);
    lanes.forEach((lane, i) => {
      const y = top(i);
      g.globalAlpha = 1;
      g.fillStyle = '#052229';
      g.fillRect(0, y - 3, width, cell * 2 + 6);
      if (lane.open > 0) {
        const light = g.createLinearGradient(x, 0, width, 0);
        light.addColorStop(0, '#7fd6a2');
        light.addColorStop(1, 'transparent');
        g.globalAlpha = 0.34 * Math.min(1, lane.open);
        g.fillStyle = light;
        const reach = Math.min(1, (OPEN_SECONDS - lane.open) * 2);
        g.fillRect(x, y - 3, (width - x) * reach, cell * 2 + 6);
      }
      for (const item of lane.items) {
        const size = cell * SIZE[item.kind] - 2;
        const cy = y + cell * (item.stops ? 1.5 : 0.5);
        const left = item.x + (cell - size) / 2 - (item.held ? lane.hit * 2 : 0);
        if (!item.held) {
          const length = lane.speed * 0.42;
          const tail = g.createLinearGradient(left - length, 0, left, 0);
          tail.addColorStop(0, 'transparent');
          tail.addColorStop(1, colors[item.kind]);
          g.globalAlpha = 0.3;
          g.fillStyle = tail;
          g.fillRect(left - length, cy - size / 2, length, size);
        }
        g.globalAlpha = 1;
        g.fillStyle = colors[item.kind];
        g.beginPath();
        g.roundRect(left, cy - size / 2, size, size, 3);
        g.fill();
      }
      const half = cell + 3 + gap() / 2;
      const middle = y + cell;
      const opening =
        lane.open > 0 ? Math.min(1, (OPEN_SECONDS - lane.open) * 5, lane.open * 3) : 0;
      const leaf = half * (1 - 0.72 * opening);
      g.globalAlpha = 1;
      g.shadowColor = opening > 0 ? '#7fd6a2' : '#ff8a66';
      g.shadowBlur = opening > 0 ? 14 * opening : lane.hit * 26;
      g.fillStyle = '#fff';
      g.fillRect(x - 3, middle - half, 6, leaf);
      g.fillRect(x - 3, middle + half - leaf, 6, leaf);
      g.shadowBlur = 0;
    });
    for (const p of dust) {
      g.globalAlpha = 1 - p.age / p.life;
      g.fillStyle = p.color;
      g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
  }

  function reset(g: CanvasRenderingContext2D): void {
    const ratio = pixelRatio();
    width = host.clientWidth;
    height = host.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    cell = Math.max(1, Math.min(34, (height - 50) / (LANES * 2 + 1.2)));
    lanes = [9, 6, 11, 7].map((capacity, i) => ({
      items: [],
      wait: i * 0.5,
      speed: 150 + ((i * 53) % 90),
      capacity,
      hit: 0,
      open: 0,
    }));
    dust = [];
    // Start with traffic already on the way.
    for (let i = 0; i < 420; i += 1) step(1 / 30);
    draw(g);
  }

  const loop = (now: number) => {
    const dt = Math.min(0.04, (now - last) / 1000);
    last = now;
    step(dt);
    draw(g);
    frame = requestAnimationFrame(loop);
  };
  const play = () => {
    last = performance.now();
    frame = requestAnimationFrame(loop);
  };
  const observer = new ResizeObserver(() => {
    if (Math.abs(host.clientWidth - width) < 1 && Math.abs(host.clientHeight - height) < 1) return;
    reset(g);
  });
  reset(g);
  observer.observe(host);
  play();
  return {
    pause: (value) => {
      if (value === paused) return;
      paused = value;
      cancelAnimationFrame(frame);
      if (!value) play();
    },
    stop: () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.remove();
      host.classList.remove('on');
    },
  };
}
