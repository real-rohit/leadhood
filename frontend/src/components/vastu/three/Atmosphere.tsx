'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { Environment, Lightformer, PerformanceMonitor, Sky, Stars } from '@react-three/drei';
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, N8AO, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';

// Scene light colours (3D materials, not app UI).
const LIGHT = { haze: 0xc9d8e8, nightFog: 0x0d1630, sky: 0xffffff, skyFill: 0xbcd4f0, sun: 0xfff3e0, ground: 0x8a7a62, moon: 0x8fa8d8, night: 0x0b1020, warm: 0xffd29a, lamp: 0xffcf9e, window: 0xe4eeff, bounce: 0xb8a48c };

/** Touch phone or tablet: lighter rendering (no post-processing, smaller shadow map, fewer lamps). Client only. */
export function isPhone(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}

let nightTex: THREE.Texture | null = null;
/** Night sky: deep navy overhead to a lighter blue-violet glow at the horizon (town lights on the haze). */
function nightSky(): THREE.Texture {
  if (nightTex) return nightTex;
  const c = document.createElement('canvas');
  c.width = 2; c.height = 256;
  const x = c.getContext('2d')!, g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, new THREE.Color(0x050a1a).getStyle());
  g.addColorStop(0.6, new THREE.Color(0x0e1a38).getStyle());
  g.addColorStop(1, new THREE.Color(0x2a2a4a).getStyle());
  x.fillStyle = g; x.fillRect(0, 0, 2, 256);
  nightTex = new THREE.CanvasTexture(c);
  nightTex.colorSpace = THREE.SRGBColorSpace;
  return nightTex;
}

let cloudTex: THREE.Texture | null = null;
/** A fair-weather cumulus: overlapping soft puffs, white with a slightly grey base (drawn once, no download). */
function cloudTexture(): THREE.Texture {
  if (cloudTex) return cloudTex;
  // Density = sum of soft round puffs along a domed outline; colour white on top, a little grey underneath.
  const W = 256, H = 128;
  let k = 9;
  const rnd = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
  const puffs = Array.from({ length: 40 }, () => {
    const px = W * (0.15 + rnd() * 0.7);
    return { x: px, y: H * (0.5 + rnd() * 0.18) - Math.sin(((px / W) - 0.15) / 0.7 * Math.PI) * H * 0.2, r: 12 + rnd() * 22 };
  });
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let d = 0;
    for (const p of puffs) { const q = ((x - p.x) ** 2 + (y - p.y) ** 2) / (p.r * p.r); if (q < 4) d += Math.exp(-q * 1.6); }
    const a = Math.min(1, d * 0.9), shade = 236 + Math.round(19 * Math.min(1, Math.max(0, (H * 0.62 - y) / (H * 0.3)))), i = ((H - 1 - y) * W + x) * 4;
    data[i] = shade; data[i + 1] = shade; data[i + 2] = Math.min(255, shade + 4); data[i + 3] = Math.round(a * 255);
  }
  cloudTex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  cloudTex.colorSpace = THREE.SRGBColorSpace;
  cloudTex.magFilter = THREE.LinearFilter;
  cloudTex.minFilter = THREE.LinearFilter;
  cloudTex.needsUpdate = true;
  return cloudTex;
}

/** Where the clouds sit: far off and high, round the sky (fixed seed, so the sky stays the same). */
const CLOUDS = (() => {
  let k = 21;
  const rnd = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
  return Array.from({ length: 14 }, () => {
    const a = rnd() * Math.PI * 2, d = 170 + rnd() * 120, s = 45 + rnd() * 55;
    return { p: [Math.cos(a) * d, 55 + rnd() * 45, Math.sin(a) * d] as [number, number, number], s, o: 0.55 + rnd() * 0.35 };
  });
})();

function Clouds({ day }: { day: number }) {
  const list = CLOUDS;
  const tex = cloudTexture();
  return (
    <>
      {list.map((c, i) => (
        <sprite key={i} position={c.p} scale={[c.s, c.s / 2, 1]}>
          <spriteMaterial map={tex} transparent opacity={c.o * Math.min(1, day * 1.5)} depthWrite={false} fog={false} />
        </sprite>
      ))}
    </>
  );
}

type Props = {
  /** Unit vector towards the sun in scene space (x right, y up, z towards the road). */
  sun: THREE.Vector3;
  /** 0 at night … 1 in full day. */
  day: number;
  /** "Real look": soft ambient occlusion, bloom and filmic tone mapping (off on slow laptops). */
  quality: boolean;
  /** Distance to the far corner of the plot: sun shadow box size. */
  reach: number;
  /** Walking inside: expose for the room (as a photographer does), indoor reflections, less sky fill. */
  inside?: boolean;
};

/**
 * Sky, sun, ambient and image-based light for the 3D house at the chosen hour; stars and moonlight at night; and the
 * post-processing that makes it read as a photo (N8AO, bloom on lit windows and lamps, neutral tone mapping, SMAA).
 * Neutral tone mapping keeps a stone's real colour (ACES shifts creams to yellow). Phones, and laptops that drop
 * frames, skip the post-processing and use a smaller shadow map.
 */
export function Atmosphere({ sun, day, quality, reach, inside = false }: Props) {
  const night = day < 0.05;
  const sunPos = sun.clone().multiplyScalar(60);
  const r = Math.max(30, reach);
  const [phone] = useState(isPhone);
  const [slow, setSlow] = useState(false);
  const lite = phone || slow, hq = quality && !lite;
  const get = useThree(st => st.get), setDpr = useThree(st => st.setDpr);
  // Inside, the camera opens up for the room; outside the sky sets the exposure.
  const exposure = inside ? (night ? 1.15 : 1.4) : 1;
  useEffect(() => {
    // The composer tone-maps itself (it turns the renderer's off while mounted); without it the renderer does it.
    // The composer also turns the renderer's auto-clear off and does not give it back when it goes (the lighter
    // mode after a slow start): every frame would then paint over the last one, a smeared, striped picture.
    const { gl } = get();
    if (!hq) { gl.toneMapping = THREE.NeutralToneMapping; gl.autoClear = true; }
    gl.toneMappingExposure = exposure;
  }, [get, hq, exposure]);
  // The sun and its shadow are set once (smaller map on phones) and never rebuilt while the user looks: rebuilding
  // them when a slow laptop dropped to the lighter mode left the shadows mis-projected, huge black bands. The
  // shadow camera's frustum is recomputed from its edges whenever they move.
  const sunRef = useRef<THREE.DirectionalLight>(null);
  useEffect(() => { sunRef.current?.shadow.camera.updateProjectionMatrix(); }, [r, day]);

  // Reflections for polished stone and glass, made on the fly (no downloads). Memoised: the cube map re-renders
  // whenever its children change, and the walker re-renders the scene several times a second.
  const sx = Math.round(sunPos.x / 3), sz = Math.round(sunPos.z / 3);
  const env = useMemo(() => inside
    ? (
      // A room: a soft ceiling, a ring of downlights (pin-point highlights on a polished floor), windows on the sides,
      // a faint warm bounce from the floor.
      <>
        <Lightformer form="rect" intensity={night ? 0.6 : 0.9} color={night ? LIGHT.lamp : LIGHT.sky} position={[0, 3, 0]} rotation-x={Math.PI / 2} scale={[6, 6, 1]} />
        {night && [0, 1, 2, 3, 4, 5].map(k => (
          <Lightformer key={k} form="circle" intensity={14} color={LIGHT.lamp} position={[Math.cos(k * Math.PI / 3) * 2, 2.8, Math.sin(k * Math.PI / 3) * 2]} rotation-x={Math.PI / 2} scale={0.25} />
        ))}
        <Lightformer form="rect" intensity={night ? 0.04 : 2.4} color={LIGHT.window} position={[-5, 1.5, 0]} rotation-y={Math.PI / 2} scale={[3, 1.6, 1]} />
        <Lightformer form="rect" intensity={night ? 0.04 : 1.6} color={LIGHT.window} position={[5, 1.5, 1]} rotation-y={-Math.PI / 2} scale={[2, 1.6, 1]} />
        <Lightformer form="rect" intensity={night ? 0.25 : 0.35} color={LIGHT.bounce} position={[0, -2, 0]} rotation-x={-Math.PI / 2} scale={[8, 8, 1]} />
      </>
    )
    : (
      <>
        <Lightformer form="rect" intensity={2} position={[0, 12, 0]} rotation-x={Math.PI / 2} scale={[30, 30, 1]} />
        <Lightformer form="rect" intensity={1} position={[-20, 6, 0]} rotation-y={Math.PI / 2} scale={[30, 8, 1]} />
        <Lightformer form="rect" intensity={1} position={[20, 6, 0]} rotation-y={-Math.PI / 2} scale={[30, 8, 1]} />
        <Lightformer form="ring" intensity={night ? 0.2 : 3} position={[sx, 20, sz]} scale={6} />
      </>
    ), [inside, night, sx, sz]);

  return (
    <>
      {/* Drops the resolution, then the post-processing, when the frame rate cannot keep up. */}
      <PerformanceMonitor flipflops={3} onDecline={() => setDpr(1)} onFallback={() => { setSlow(true); setDpr(1); }} />
      {night
        ? <><primitive attach="background" object={nightSky()} /><Stars radius={180} depth={60} count={lite ? 1500 : 4000} factor={4} fade speed={0} /></>
        : <Sky sunPosition={[sunPos.x, Math.max(1, sunPos.y), sunPos.z]} turbidity={2.2 + (1 - day) * 4} rayleigh={0.6 + (1 - day) * 2.4} mieCoefficient={0.004} mieDirectionalG={0.85} />}
      {/* Low sky fill so the sun's light and shadow carry the form (a strong fill flattens everything). */}
      {!night && <Clouds day={day} />}
      {/* Distance haze: far houses fade into the air, as in a photo. */}
      <fog attach="fog" args={[night ? LIGHT.nightFog : LIGHT.haze, 70, 330]} />
      {/* Inside, the sky only reaches you through the windows: much less of it. */}
      <hemisphereLight args={[LIGHT.skyFill, LIGHT.ground, inside ? (night ? 0.02 : 0.06 + 0.12 * day) : 0.12 + 0.22 * day]} />
      {day > 0 && (
        <directionalLight ref={sunRef} position={[sunPos.x, sunPos.y, sunPos.z]} intensity={3.6 * day} castShadow shadow-mapSize={phone ? [2048, 2048] : [4096, 4096]}
          shadow-camera-left={-r} shadow-camera-right={r} shadow-camera-top={r} shadow-camera-bottom={-r} shadow-camera-far={200}
          shadow-bias={-0.0005} shadow-normalBias={0.02} color={day < 0.5 ? LIGHT.warm : LIGHT.sun} />
      )}
      {night && <directionalLight position={[-30, 40, 20]} intensity={inside ? 0.08 : 0.25} color={LIGHT.moon} />}
      <Environment resolution={inside ? 128 : 256} environmentIntensity={inside ? (night ? 0.3 : 0.25 + 0.2 * day) : 0.1 + 0.45 * day}>
        {env}
      </Environment>
      {hq && (
        <EffectComposer multisampling={0}>
          {/* Inside: a tighter radius so corners, skirting and furniture feet get contact shadow without a dark halo. */}
          <N8AO halfRes quality="performance" aoRadius={inside ? 0.5 : 0.8} intensity={inside ? 2.6 : 2.2} distanceFalloff={inside ? 0.4 : 0.6} />
          {/* Only lamps, LED coves and sunlit glare bloom (lit walls and floors stay crisp). */}
          <Bloom mipmapBlur luminanceThreshold={inside ? 1.2 : night ? 0.55 : 0.92} intensity={inside ? (night ? 0.6 : 0.25) : night ? 1.2 : 0.35} />
          <ToneMapping mode={ToneMappingMode.NEUTRAL} />
          {/* A camera's look: a touch more contrast and colour, darker corners. */}
          <BrightnessContrast brightness={0.02} contrast={0.12} />
          <HueSaturation saturation={inside ? 0.06 : 0.12} />
          <Vignette offset={0.3} darkness={inside ? 0.35 : 0.45} />
          <SMAA />
        </EffectComposer>
      )}
    </>
  );
}
