'use client';

import { useEffect } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';

const W = 4096, H = 2048;

/** Cube map → equirectangular (2:1) picture: each pixel's longitude / latitude looks up the cube. */
const EQUIRECT = new THREE.ShaderMaterial({
  uniforms: { cube: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    uniform samplerCube cube; varying vec2 vUv;
    void main() {
      float lon = (vUv.x - 0.5) * 6.28318530718, lat = (vUv.y - 0.5) * 3.14159265359;
      vec3 d = vec3(cos(lat) * sin(lon), sin(lat), -cos(lat) * cos(lon));
      // A cube rendered by a CubeCamera is sampled as is (only loaded cube maps need the x flip).
      gl_FragColor = textureCube(cube, d);
      #include <colorspace_fragment>
    }`,
  depthTest: false,
  depthWrite: false,
});

/**
 * Makes one 360° picture from where the camera stands (walk mode: eye height in the room) when `shot` changes:
 * the scene into a cube, the cube into a 4096 × 2048 equirectangular JPEG, handed to `onShot`.
 */
export function PanoramaShot({ shot, onShot }: { shot: number; onShot: (dataUrl: string) => void }) {
  const get = useThree(s => s.get);
  useEffect(() => {
    if (!shot) return;
    const { gl, scene, camera } = get();
    const target = new THREE.WebGLCubeRenderTarget(1024, { generateMipmaps: false });
    target.texture.colorSpace = THREE.SRGBColorSpace;
    const cube = new THREE.CubeCamera(0.05, 600, target);
    cube.position.copy(camera.position);
    scene.add(cube);
    cube.update(gl, scene);
    scene.remove(cube);

    const out = new THREE.WebGLRenderTarget(W, H);
    out.texture.colorSpace = THREE.SRGBColorSpace;
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), EQUIRECT);
    EQUIRECT.uniforms.cube.value = target.texture;
    const flat = new THREE.Scene();
    flat.add(quad);
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(out);
    gl.render(flat, new THREE.Camera());
    const px = new Uint8Array(W * H * 4);
    gl.readRenderTargetPixels(out, 0, 0, W, H, px);
    gl.setRenderTarget(prev);

    // Render targets are bottom-up: flip rows into the picture.
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d')!, img = ctx.createImageData(W, H), row = W * 4;
    for (let y = 0; y < H; y++) img.data.set(px.subarray((H - 1 - y) * row, (H - y) * row), y * row);
    ctx.putImageData(img, 0, 0);
    onShot(cv.toDataURL('image/jpeg', 0.9));

    target.dispose(); out.dispose(); quad.geometry.dispose();
    // one picture per click
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shot]);
  return null;
}
