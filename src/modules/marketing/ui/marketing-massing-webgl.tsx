'use client';

import { useEffect, useRef } from 'react';

type Disposable = { dispose: () => void };
type MotionRenderer = Disposable & {
  domElement: HTMLCanvasElement;
  setPixelRatio: (value: number) => void;
  setSize: (width: number, height: number, updateStyle?: boolean) => void;
  render: (scene: object, camera: object) => void;
  dispose: () => void;
  forceContextLoss?: () => void;
};

/** Lazy floor-plate massing. Imported only while Design C motion is on. */
export function MarketingMassingWebgl() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let disposed = false;
    let raf = 0;
    let renderer: MotionRenderer | null = null;
    const disposables: Disposable[] = [];

    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    void import('three').then((THREE) => {
      if (disposed || !hostRef.current) return;
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      const webgl = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'low-power' });
      webgl.setPixelRatio(1);
      webgl.setSize(width, height, false);
      webgl.setClearColor(0x000000, 0);
      webgl.shadowMap.enabled = false;
      host.appendChild(webgl.domElement);
      renderer = webgl;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 40);
      camera.position.set(3.2, 1.8, 4.4);
      camera.lookAt(0, 0.2, 0);

      const group = new THREE.Group();
      const floors = [
        { w: 2.6, d: 1.6, y: -0.5 },
        { w: 2.6, d: 1.6, y: -0.14 },
        { w: 2.2, d: 1.4, y: 0.22 },
        { w: 1.8, d: 1.15, y: 0.58 },
      ];
      const slabMat = new THREE.MeshBasicMaterial({ color: 0xe7e2f4 });
      const topMat = new THREE.MeshBasicMaterial({ color: 0x7c3aed });
      const coreMat = new THREE.MeshBasicMaterial({ color: 0x1a1528 });
      const glassMat = new THREE.MeshBasicMaterial({ color: 0xb7d4ef, transparent: true, opacity: 0.45 });
      disposables.push(slabMat, topMat, coreMat, glassMat);

      floors.forEach((floor, index) => {
        const geometry = new THREE.BoxGeometry(floor.w, 0.32, floor.d);
        disposables.push(geometry);
        const mesh = new THREE.Mesh(geometry, index === floors.length - 1 ? topMat : slabMat);
        mesh.position.y = floor.y;
        group.add(mesh);
      });
      const coreGeometry = new THREE.BoxGeometry(0.28, 1.7, 0.28);
      disposables.push(coreGeometry);
      const core = new THREE.Mesh(coreGeometry, coreMat);
      core.position.y = 0.15;
      group.add(core);
      const glassGeometry = new THREE.PlaneGeometry(0.9, 1.55);
      disposables.push(glassGeometry);
      const glass = new THREE.Mesh(glassGeometry, glassMat);
      glass.position.set(0.95, 0.2, 0.72);
      group.add(glass);
      scene.add(group);

      const tick = (time: number) => {
        if (disposed) return;
        group.rotation.y = time * 0.00015;
        webgl.render(scene, camera);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });

    return () => {
      disposed = true;
      stop();
      for (const item of disposables) item.dispose();
      renderer?.forceContextLoss?.();
      renderer?.dispose();
      if (renderer && renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={hostRef} className="pf-mkt-c-webgl" data-pf-mkt-webgl-host="" aria-hidden />;
}
