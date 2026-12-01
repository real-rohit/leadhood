/**
 * 3D avatars from any VRM file (VRoid Studio exports them for free) with three.js + @pixiv/three-vrm
 * (both MIT). Visemes map to the five VRM mouth expressions; blinks, head bones and arm gestures come
 * from the same frame. Renders into its own WebGL canvas, which is copied onto the shared 2D canvas.
 * three and three-vrm are imported on demand, so pages without a VRM avatar don't load them.
 */
import type { AvatarFrame, Viseme } from '../core/types';
import type { PresenterLayout } from '../core/layout';
import { VISEME_TO_VRM } from '../core/visemes';
import type { AvatarRenderer } from './types';

type Three = typeof import('three');
type VRMType = import('@pixiv/three-vrm').VRM;

const VRM_MOUTH = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;

/** VRM mouth expression weights from viseme weights (capped at 1). */
export function vrmMouthWeights(visemes: Partial<Record<Viseme, number>>): Record<(typeof VRM_MOUTH)[number], number> {
  const out = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  for (const [v, w] of Object.entries(visemes)) {
    const map = VISEME_TO_VRM[v as Viseme];
    if (!map || !w) continue;
    for (const [k, x] of Object.entries(map)) out[k as keyof typeof out] += (x ?? 0) * w;
  }
  for (const k of VRM_MOUTH) out[k] = Math.min(1, out[k]);
  return out;
}

export class VrmAvatarRenderer implements AvatarRenderer {
  readonly kind = 'vrm' as const;
  private THREE: Three | null = null;
  private vrm: VRMType | null = null;
  private renderer: import('three').WebGLRenderer | null = null;
  private scene: import('three').Scene | null = null;
  private camera: import('three').PerspectiveCamera | null = null;
  private glCanvas: HTMLCanvasElement | null = null;
  private lastT = 0;

  constructor(private readonly url: string) {}

  async load(): Promise<void> {
    const [THREE, { GLTFLoader }, vrmLib] = await Promise.all([
      import('three'),
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('@pixiv/three-vrm'),
    ]);
    this.THREE = THREE;
    const loader = new GLTFLoader();
    loader.register((parser) => new vrmLib.VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(this.url);
    const vrm = gltf.userData.vrm as VRMType | undefined;
    if (!vrm) throw new Error('This file is not a VRM model.');
    vrmLib.VRMUtils.removeUnnecessaryVertices(gltf.scene);
    vrmLib.VRMUtils.combineSkeletons(gltf.scene);
    vrmLib.VRMUtils.rotateVRM0(vrm); // VRM 0.x faces -Z
    this.vrm = vrm;
    const scene = new THREE.Scene();
    scene.add(vrm.scene);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(0.6, 1.6, 1.4);
    scene.add(key, new THREE.AmbientLight(0xffffff, 0.9));
    this.scene = scene;
    this.glCanvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.glCanvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(22, 1, 0.1, 20);
    // Relaxed arms instead of the T-pose.
    const h = vrm.humanoid;
    h.getNormalizedBoneNode('leftUpperArm')?.rotation.set(0, 0, 1.2);
    h.getNormalizedBoneNode('rightUpperArm')?.rotation.set(0, 0, -1.2);
  }

  draw(ctx: CanvasRenderingContext2D, f: AvatarFrame, L: PresenterLayout): void {
    const { THREE, vrm, renderer, scene, camera, glCanvas } = this;
    if (!THREE || !vrm || !renderer || !scene || !camera || !glCanvas) return;
    if (glCanvas.width !== L.width || glCanvas.height !== L.height) {
      renderer.setSize(L.width, L.height, false);
      camera.aspect = L.width / L.height;
      camera.updateProjectionMatrix();
    }
    const em = vrm.expressionManager;
    if (em) {
      const mw = vrmMouthWeights(f.visemes);
      // No viseme weights (energy fallback): drive "aa" from the jaw opening.
      if (Object.keys(f.visemes).length === 0) mw.aa = f.mouth.open;
      for (const k of VRM_MOUTH) em.setValue(k, mw[k]);
      em.setValue('blink', f.blink);
      em.setValue('happy', Math.max(0, f.smile - 0.2) * 0.6);
      em.setValue('surprised', f.brow * 0.3);
    }
    const h = vrm.humanoid;
    h.getNormalizedBoneNode('head')?.rotation.set(f.head.pitch, -f.head.yaw, -f.head.roll);
    h.getNormalizedBoneNode('neck')?.rotation.set(f.head.pitch * 0.3, -f.head.yaw * 0.3, 0);
    const rUpper = h.getNormalizedBoneNode('rightUpperArm');
    const rLower = h.getNormalizedBoneNode('rightLowerArm');
    if (rUpper && rLower) {
      const wave = f.gesture.wave;
      rUpper.rotation.set(0, 0, -1.2 + 1.9 * wave + 0.4 * f.gesture.open);
      rLower.rotation.set(0, wave * (0.8 + 0.35 * Math.sin(f.tMs / 120)), 0);
    }
    const lUpper = h.getNormalizedBoneNode('leftUpperArm');
    lUpper?.rotation.set(-0.6 * f.gesture.point, 0, 1.2 - 0.5 * f.gesture.point - 0.4 * f.gesture.open);
    const dt = Math.max(0, Math.min(0.1, (f.tMs - this.lastT) / 1000));
    this.lastT = f.tMs;
    vrm.update(dt);
    // Frame the head where the layout wants it.
    const headNode = h.getNormalizedBoneNode('head');
    const headPos = new THREE.Vector3();
    headNode?.getWorldPosition(headPos);
    const dist = 0.28 / Math.tan(((camera.fov / 2) * Math.PI) / 180) / ((2 * L.r) / L.height);
    const offsetY = ((L.cy - L.height / 2) / L.height) * 2 * dist * Math.tan(((camera.fov / 2) * Math.PI) / 180);
    camera.position.set(headPos.x, headPos.y + offsetY + 0.04, headPos.z + dist);
    camera.lookAt(headPos.x, headPos.y + offsetY + 0.04, headPos.z);
    renderer.render(scene, camera);
    ctx.drawImage(glCanvas, 0, 0, L.width, L.height);
  }

  dispose(): void {
    this.renderer?.dispose();
    this.renderer = null;
    this.vrm = null;
    this.scene = null;
  }
}
