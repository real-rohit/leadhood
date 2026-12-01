import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  CSS2DObject,
  CSS2DRenderer,
} from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { color, palette } from '@/theme/tokens.generated';
import {
  DECK,
  DIRECT_LINKS,
  LANES,
  QUEUE_ROUTES,
  SERVICES,
  routeFor,
  type QueueRoute,
  type Tone,
} from './topology';
import type { SystemFlowTick } from '@/services/system-flow.types';

const TONE: Record<Tone, string> = {
  cyan: color.hud.cyan,
  gold: color.hud.gold,
  live: color.hud.live,
  violet: color.hud.violet,
  alert: color.hud.alert,
  text: color.hud.text,
};

/** Packet speed in world units per second, and how many may fly at once. */
const PACKET_SPEED = 34;
const MAX_PACKETS = 240;
/** Packets drawn per link per second at most; the label carries the real count. */
const MAX_PER_LINK = 5;
const TRAIL = 6;

type NodeView = {
  id: string;
  kind: 'service' | 'queue';
  tone: Tone;
  group: THREE.Group;
  core: THREE.Mesh;
  shell: THREE.Object3D;
  halo: THREE.Sprite;
  column?: THREE.Mesh;
  columnTarget: number;
  label: HTMLDivElement;
  labelObj: CSS2DObject;
  metric: HTMLSpanElement;
  pulse: number;
  fail: number;
};

type LinkView = {
  curve: THREE.QuadraticBezierCurve3;
  length: number;
  uniforms: {
    uColor: { value: THREE.Color };
    uTime: { value: number };
    uActivity: { value: number };
  };
  activity: number;
};

type Packet = {
  link: LinkView;
  t: number;
  to: string;
  head: THREE.Sprite;
  trail: THREE.Sprite[];
  history: THREE.Vector3[];
};

const FLOW_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** A soft line with light running along it; brighter while the link is busy. */
const FLOW_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uActivity;
  varying vec2 vUv;
  void main() {
    float s = fract(vUv.x * 5.0 - uTime * (0.35 + uActivity * 0.9));
    float dash = smoothstep(0.0, 0.45, s) * (1.0 - smoothstep(0.55, 1.0, s));
    float a = 0.08 + dash * (0.18 + uActivity * 0.55);
    gl_FragColor = vec4(uColor * (0.7 + uActivity * 1.4), a);
  }
`;

function glowTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2,
  );
  g.addColorStop(0, color.hud.text);
  g.addColorStop(0.18, color.hud.text);
  g.addColorStop(0.45, color.hud.textDim);
  g.addColorStop(1, 'transparent');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export type FlowSceneOptions = {
  serviceLabel: (id: string) => string;
  laneLabel: (id: 'timers' | 'messages' | 'data') => string;
  onSelect: (id: string | null) => void;
};

/**
 * The live architecture scene: services as glass cores, job queues as rings over a Redis
 * deck, and a packet of light for each batch of jobs that moves between them.
 */
export class FlowScene {
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private composer: EffectComposer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: MapControls;
  private glow = glowTexture();
  private nodes = new Map<string, NodeView>();
  private links = new Map<string, LinkView>();
  private packets: Packet[] = [];
  private pending: Array<{ at: number; from: string; to: string; tone: Tone }> =
    [];
  private spritePool: THREE.Sprite[] = [];
  private raf = 0;
  private clock = new THREE.Clock();
  private resizeObserver: ResizeObserver;
  private selected: string | null = null;
  /** Camera distance of the full-map view; closer than ~65% of it shows queue names. */
  private fitDistance = 300;
  private hexR = 160;
  private pointerDown: [number, number] | null = null;
  private dust: THREE.Points;

  constructor(
    private host: HTMLElement,
    private opts: FlowSceneOptions,
  ) {
    const { clientWidth: w, clientHeight: h } = host;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    host.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.setSize(w, h);
    this.labels.domElement.className = 'sf-labels';
    host.appendChild(this.labels.domElement);

    // Background through the scene (not the clear color) so tone mapping keeps it the token navy.
    this.scene.background = new THREE.Color(color.hud.bg);
    this.scene.fog = new THREE.FogExp2(new THREE.Color(color.hud.bg), 0.0042);
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.5, 1200);

    // Map-style: drag moves across the board, right-drag or Ctrl/Cmd+drag turns it,
    // and scroll zooms toward the cursor so any corner is reachable.
    this.controls = new MapControls(this.camera, this.labels.domElement);
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotateSpeed = 0.3;
    this.controls.minDistance = 30;
    this.controls.maxDistance = 520;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.fitView();

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(
      new UnrealBloomPass(new THREE.Vector2(w, h), 1.15, 0.55, 0.18),
    );
    this.composer.addPass(new OutputPass());

    this.buildStage();
    this.dust = this.buildDust();
    for (const s of SERVICES) {
      this.addNode(s.id, 'service', s.tone, s.pos, opts.serviceLabel(s.id));
      if (s.lift) this.nodes.get(s.id)!.label.dataset.lift = 'true';
    }
    // Known queues are on the map from the start; unknown ones join once they get work.
    for (const [name, route] of Object.entries(QUEUE_ROUTES))
      this.addQueue(name, route);
    this.linkAll();
    for (const [a, b] of DIRECT_LINKS) this.link(a, b);

    const el = this.labels.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointerup', this.onPointerUp);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.loop();
  }

  /** The Redis deck the queues float over, and the floor grid. */
  private buildStage() {
    this.scene.add(
      new THREE.AmbientLight(new THREE.Color(color.hud.textDim), 0.5),
    );
    const key = new THREE.DirectionalLight(new THREE.Color(color.hud.cyan), 1);
    key.position.set(-40, 80, 60);
    this.scene.add(key);
    const warm = new THREE.PointLight(
      new THREE.Color(color.hud.gold),
      700,
      200,
      1.6,
    );
    warm.position.set(0, 26, 0);
    this.scene.add(warm);

    const dw = DECK.maxX - DECK.minX;
    const dd = DECK.maxZ - DECK.minZ;
    const cx = (DECK.minX + DECK.maxX) / 2;
    const cz = (DECK.minZ + DECK.maxZ) / 2;
    // A hexagonal plate, pointed along the flow, big enough that every node stands on it.
    const hexR = Math.max(dw / 2 + 26, dd / Math.sqrt(3) + 12);
    this.hexR = hexR;
    const hex = (r: number, h: number) =>
      new THREE.CylinderGeometry(r, r, h, 6, 1);
    const deckGeo = hex(hexR, 2);
    const deck = new THREE.Mesh(
      deckGeo,
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(palette.navy[7]),
        emissive: new THREE.Color(color.hud.cyan),
        emissiveIntensity: 0.06,
        metalness: 0.35,
        roughness: 0.6,
        transparent: true,
        opacity: 0.92,
      }),
    );
    deck.position.set(cx, -3.4, cz);
    deck.rotation.y = Math.PI / 6;
    this.scene.add(deck);
    const outline = (r: number, y: number, opacity: number) => {
      const line = new THREE.LineSegments(
        new THREE.EdgesGeometry(hex(r, 0.01)),
        new THREE.LineBasicMaterial({
          color: new THREE.Color(color.hud.gold),
          transparent: true,
          opacity,
        }),
      );
      line.position.set(cx, y, cz);
      line.rotation.y = Math.PI / 6;
      this.scene.add(line);
    };
    outline(hexR, -2.35, 0.9);
    outline(hexR + 4, -4.4, 0.25);
    outline(hexR * 0.62, -2.8, 0.3);

    const rings = new THREE.PolarGridHelper(
      hexR * 0.86,
      12,
      8,
      96,
      new THREE.Color(color.hud.gold),
      new THREE.Color(color.hud.textFaint),
    );
    rings.position.set(cx, -2.85, cz);
    (rings.material as THREE.Material).transparent = true;
    (rings.material as THREE.Material).opacity = 0.18;
    this.scene.add(rings);

    const deckLabel = document.createElement('div');
    deckLabel.className = 'sf-deck';
    deckLabel.textContent = 'REDIS · JOB QUEUES';
    const deckObj = new CSS2DObject(deckLabel);
    deckObj.position.set(cx, -3, cz + hexR * 0.866 - 10);
    this.scene.add(deckObj);

    // Lit lanes across the plate, so each row of the map reads as one kind of work.
    for (const lane of LANES) {
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(dw - 8, 16),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(
            lane.id === 'messages'
              ? color.hud.live
              : lane.id === 'timers'
                ? color.hud.gold
                : color.hud.cyan,
          ),
          transparent: true,
          opacity: 0.05,
          depthWrite: false,
        }),
      );
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(cx, -2.8, lane.z);
      this.scene.add(strip);
      const tag = document.createElement('div');
      tag.className = 'sf-lane';
      tag.dataset.lane = lane.id;
      tag.textContent = this.opts.laneLabel(lane.id);
      const tagObj = new CSS2DObject(tag);
      tagObj.position.set(DECK.maxX - 6, -2.8, lane.z + 7);
      this.scene.add(tagObj);
    }

    const grid = new THREE.GridHelper(
      420,
      42,
      new THREE.Color(color.hud.textFaint),
      new THREE.Color(color.hud.textFaint),
    );
    grid.position.y = -9;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.06;
    this.scene.add(grid);
  }

  private buildDust(): THREE.Points {
    const n = 600;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 300;
      pos[i * 3 + 1] = Math.random() * 90 - 6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 220;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: new THREE.Color(color.hud.cyan),
        size: 0.55,
        map: this.glow,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.scene.add(points);
    return points;
  }

  private addNode(
    id: string,
    kind: 'service' | 'queue',
    tone: Tone,
    pos: [number, number, number],
    name: string,
  ) {
    const tint = new THREE.Color(TONE[tone]);
    const group = new THREE.Group();
    group.position.set(...pos);
    let core: THREE.Mesh;
    let shell: THREE.Object3D;
    let column: THREE.Mesh | undefined;

    if (kind === 'service') {
      core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(2.8, 2),
        new THREE.MeshStandardMaterial({
          color: tint,
          emissive: tint,
          emissiveIntensity: 0.45,
          metalness: 0.6,
          roughness: 0.22,
        }),
      );
      shell = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(4.6, 1)),
        new THREE.LineBasicMaterial({
          color: tint,
          transparent: true,
          opacity: 0.45,
          blending: THREE.AdditiveBlending,
        }),
      );
      core.position.y = 4;
      shell.position.y = 4;
    } else {
      core = new THREE.Mesh(
        new THREE.TorusGeometry(2.3, 0.16, 12, 64),
        new THREE.MeshStandardMaterial({
          color: tint,
          emissive: tint,
          emissiveIntensity: 0.9,
          metalness: 0.4,
          roughness: 0.3,
        }),
      );
      core.rotation.x = Math.PI / 2;
      core.position.y = 0.6;
      shell = new THREE.Mesh(
        new THREE.TorusGeometry(3.1, 0.05, 8, 64),
        new THREE.MeshBasicMaterial({
          color: tint,
          transparent: true,
          opacity: 0.5,
          blending: THREE.AdditiveBlending,
        }),
      );
      shell.rotation.x = Math.PI / 2;
      shell.position.y = 0.6;
      const cyan = new THREE.Color(color.hud.cyan);
      column = new THREE.Mesh(
        new THREE.CylinderGeometry(0.9, 0.9, 1, 24, 1, true),
        new THREE.MeshBasicMaterial({
          color: cyan,
          transparent: true,
          opacity: 0.22,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      column.scale.y = 0.01;
      column.position.y = 0.6;
    }
    core.userData.nodeId = id;
    group.add(core, shell);
    if (column) group.add(column);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glow,
        color: tint,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    halo.scale.setScalar(kind === 'service' ? 18 : 10);
    halo.position.y = kind === 'service' ? 4 : 0.6;
    group.add(halo);

    const label = document.createElement('div');
    label.className = 'sf-label';
    label.dataset.kind = kind;
    label.dataset.tone = tone;
    const title = document.createElement('b');
    title.textContent = name;
    const metric = document.createElement('span');
    label.append(title, metric);
    const labelObj = new CSS2DObject(label);
    labelObj.position.set(0, kind === 'service' ? 10.5 : 5.2, 0);
    labelObj.center.set(0.5, 1);
    group.add(labelObj);
    label.addEventListener('click', () => this.select(id));

    this.scene.add(group);
    this.nodes.set(id, {
      id,
      kind,
      tone,
      group,
      core,
      shell,
      halo,
      column,
      columnTarget: 0.01,
      label,
      labelObj,
      metric,
      pulse: 0,
      fail: 0,
    });
  }

  private anchor(id: string): THREE.Vector3 | null {
    const n = this.nodes.get(id);
    if (!n) return null;
    return n.group.position
      .clone()
      .add(new THREE.Vector3(0, n.kind === 'service' ? 4 : 0.6, 0));
  }

  private link(from: string, to: string): LinkView | null {
    const key = `${from}>${to}`;
    const existing = this.links.get(key);
    if (existing) return existing;
    const a = this.anchor(from);
    const b = this.anchor(to);
    if (!a || !b || from === to) return null;
    const mid = a.clone().lerp(b, 0.5);
    mid.y += 4 + a.distanceTo(b) * 0.16;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const uniforms = {
      uColor: { value: new THREE.Color(TONE[this.nodes.get(from)!.tone]) },
      uTime: { value: 0 },
      uActivity: { value: 0 },
    };
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 48, 0.09, 6, false),
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: FLOW_VERTEX,
        fragmentShader: FLOW_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.scene.add(tube);
    const view = { curve, length: curve.getLength(), uniforms, activity: 0 };
    this.links.set(key, view);
    return view;
  }

  private routes = new Map<string, QueueRoute>();
  private unknownCount = 0;

  private addQueue(name: string, route: QueueRoute) {
    this.routes.set(name, route);
    this.addNode(name, 'queue', 'gold', route.pos, route.short);
    this.nodes.get(name)!.label.title = name;
  }

  /** Links are added once both ends exist, so queues can arrive in any order. */
  private linkAll() {
    for (const [name, route] of this.routes) {
      for (const f of route.from) this.link(f, name);
      for (const t of route.to) this.link(name, t);
    }
  }

  /** A queue the map doesn't know joins the back row the first time it does any work. */
  private ensureQueues(queues: SystemFlowTick['queues']) {
    let added = false;
    for (const q of queues) {
      if (this.routes.has(q.name) || q.added + q.completed + q.active === 0)
        continue;
      this.addQueue(q.name, routeFor(q.name, this.unknownCount++));
      added = true;
    }
    if (added) this.linkAll();
  }

  /** One server tick: update numbers and send packets along the links that moved work. */
  applyTick(tick: SystemFlowTick) {
    this.ensureQueues(tick.queues);
    const now = performance.now();
    const spawn = (from: string, to: string, n: number, tone: Tone) => {
      const k = Math.min(n, MAX_PER_LINK);
      for (let i = 0; i < k; i++)
        this.pending.push({ at: now + Math.random() * 950, from, to, tone });
      const l = this.links.get(`${from}>${to}`);
      if (l) l.activity = Math.min(1, l.activity + Math.log2(1 + n) / 4);
    };
    for (const q of tick.queues) {
      const node = this.nodes.get(q.name);
      if (!node) continue;
      const rate = q.completed;
      node.metric.textContent = `${q.waiting} wait · ${q.running} run · ${rate}/s`;
      node.label.dataset.busy =
        q.waiting > 50 ? 'high' : q.added + q.completed > 0 ? 'on' : 'off';
      node.columnTarget =
        q.waiting > 0 ? 0.6 + Math.log2(q.waiting + 1) * 1.6 : 0.01;
      if (q.failed > 0) node.fail = 1;
      const route = this.routes.get(q.name)!;
      for (const f of route.from)
        if (q.added)
          spawn(f, q.name, q.added, this.nodes.get(f)?.tone || 'cyan');
      for (const t of route.to)
        if (q.completed) spawn(q.name, t, q.completed, 'live');
    }
    const byName = new Map(tick.queues.map((q) => [q.name, q]));
    const inbound = byName.get('evolution-webhooks')?.added || 0;
    if (inbound) spawn('whatsapp', 'api', inbound, 'live');
    const pulled = byName.get('indiamart-pull')?.completed || 0;
    if (pulled) spawn('channels', 'api', pulled, 'cyan');
    const processed = byName.get('message-processing')?.completed || 0;
    if (processed) {
      spawn('db', 'socket', processed, 'cyan');
      spawn('socket', 'apps', processed, 'gold');
    }
    const learned = byName.get('memory-extraction')?.completed || 0;
    if (learned) spawn('ai', 'db', learned, 'violet');
  }

  private sprite(tone: Tone, scale: number, opacity: number): THREE.Sprite {
    const s =
      this.spritePool.pop() ||
      new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glow,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
    s.material.color.set(TONE[tone]);
    s.material.opacity = opacity;
    s.scale.setScalar(scale);
    s.visible = true;
    this.scene.add(s);
    return s;
  }

  private release(s: THREE.Sprite) {
    this.scene.remove(s);
    this.spritePool.push(s);
  }

  private launch(from: string, to: string, tone: Tone) {
    const link = this.links.get(`${from}>${to}`);
    if (!link || this.packets.length >= MAX_PACKETS) return;
    const head = this.sprite(tone, 3.6, 1);
    const trail = Array.from({ length: TRAIL }, (_, i) =>
      this.sprite(tone, 2.2 - i * 0.3, 0.55 - i * 0.08),
    );
    const start = link.curve.getPointAt(0);
    head.position.copy(start);
    this.packets.push({
      link,
      t: 0,
      to,
      head,
      trail,
      history: Array.from({ length: TRAIL }, () => start.clone()),
    });
  }

  select(id: string | null) {
    this.selected = id;
    for (const n of this.nodes.values())
      n.label.dataset.selected = n.id === id ? 'true' : 'false';
    if (id) {
      const n = this.nodes.get(id);
      if (n) this.controls.target.lerp(n.group.position, 0.6);
      this.controls.autoRotate = false;
    }
    this.opts.onSelect(id);
  }

  setAutoRotate(on: boolean) {
    this.controls.autoRotate = on;
  }

  resetView() {
    this.controls.autoRotate = false;
    this.fitView();
    this.select(null);
  }

  private onPointerDown = (e: PointerEvent) => {
    this.pointerDown = [e.clientX, e.clientY];
  };

  private onPointerUp = (e: PointerEvent) => {
    const d = this.pointerDown;
    this.pointerDown = null;
    if (!d || Math.abs(e.clientX - d[0]) + Math.abs(e.clientY - d[1]) > 4)
      return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObjects(
      [...this.nodes.values()].map((n) => n.core),
    )[0];
    this.select((hit?.object.userData.nodeId as string) || null);
  };

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const time = this.clock.elapsedTime;
    const now = performance.now();

    if (this.pending.length) {
      const due = this.pending.filter((p) => p.at <= now);
      this.pending = this.pending.filter((p) => p.at > now);
      for (const p of due) this.launch(p.from, p.to, p.tone);
    }

    for (let i = this.packets.length - 1; i >= 0; i--) {
      const p = this.packets[i];
      p.t += (dt * PACKET_SPEED) / Math.max(p.link.length, 1);
      if (p.t >= 1) {
        const n = this.nodes.get(p.to);
        if (n) n.pulse = Math.min(1.4, n.pulse + 0.45);
        this.release(p.head);
        p.trail.forEach((s) => this.release(s));
        this.packets.splice(i, 1);
        continue;
      }
      const pos = p.link.curve.getPointAt(p.t);
      p.history.unshift(pos.clone());
      p.history.length = TRAIL * 2;
      p.head.position.copy(pos);
      p.trail.forEach((s, k) =>
        s.position.copy(p.history[(k + 1) * 2 - 1] || pos),
      );
    }

    for (const l of this.links.values()) {
      l.activity = Math.max(0, l.activity - dt * 0.35);
      l.uniforms.uTime.value = time;
      l.uniforms.uActivity.value +=
        (l.activity - l.uniforms.uActivity.value) * Math.min(1, dt * 4);
    }

    for (const n of this.nodes.values()) {
      n.pulse = Math.max(0, n.pulse - dt * 1.6);
      n.fail = Math.max(0, n.fail - dt * 0.6);
      const sel = n.id === this.selected ? 1 : 0;
      const s = 1 + n.pulse * 0.28 + sel * 0.12;
      n.core.scale.setScalar(s);
      n.shell.rotation.y += dt * (n.kind === 'service' ? 0.25 : 0.6);
      if (n.kind === 'service') n.shell.rotation.x += dt * 0.12;
      const mat = n.core.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity =
        (n.kind === 'service' ? 0.9 : 1.1) + n.pulse * 2.4 + sel * 0.8;
      if (n.fail > 0) mat.emissive.set(TONE.alert);
      else mat.emissive.set(TONE[n.tone]);
      n.halo.material.opacity =
        (n.kind === 'service' ? 0.3 : 0.14) +
        n.pulse * 0.45 +
        sel * 0.25 +
        n.fail * 0.5;
      if (n.fail > 0) n.halo.material.color.set(TONE.alert);
      else n.halo.material.color.set(TONE[n.tone]);
      if (n.column) {
        n.column.scale.y +=
          (n.columnTarget - n.column.scale.y) * Math.min(1, dt * 3);
        n.column.position.y = 0.6 + n.column.scale.y / 2;
      }
    }

    this.dust.rotation.y += dt * 0.006;
    this.controls.update();
    const near =
      this.camera.position.distanceTo(this.controls.target) <
      this.fitDistance * 0.65;
    const zoom = near ? 'near' : 'far';
    if (this.labels.domElement.dataset.zoom !== zoom)
      this.labels.domElement.dataset.zoom = zoom;
    this.composer.render();
    this.labels.render(this.scene, this.camera);
  };

  /** Frames the whole map for the current canvas shape. */
  fitView() {
    // Frame the whole hexagon, centred and straight on.
    const halfW = this.hexR * 1.02;
    const halfD = this.hexR * 0.866;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const dist = Math.max(
      halfW / Math.tan(hfov / 2),
      (halfD * 0.95) / Math.tan(vfov / 2),
    );
    this.fitDistance = dist;
    const dir = new THREE.Vector3(0, 1.35, 1).normalize();
    this.controls.target.set(
      (DECK.minX + DECK.maxX) / 2,
      0,
      (DECK.minZ + DECK.maxZ) / 2,
    );
    this.camera.position
      .copy(dir.multiplyScalar(dist))
      .add(this.controls.target);
    this.controls.update();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.selected) this.fitView();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.labels.setSize(w, h);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.labels.domElement.removeEventListener(
      'pointerdown',
      this.onPointerDown,
    );
    this.labels.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.spritePool.forEach((s) => s.material.dispose());
    this.glow.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}
