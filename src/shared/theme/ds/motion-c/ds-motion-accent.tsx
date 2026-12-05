'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { shouldRunMotionC } from './motion-c-guard';

type DisposableResource = { dispose: () => void };
type MotionRenderer = DisposableResource & {
  domElement: HTMLCanvasElement;
  forceContextLoss?: () => void;
};

const PF_DS_ATTR = 'data-pf-ds';

function readDocumentPfDs(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.documentElement.dataset.pfDs;
}

function subscribeDocumentPfDs(onStoreChange: () => void): () => void {
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [PF_DS_ATTR] });
  return () => observer.disconnect();
}

function useDocumentPfDs(): string | undefined {
  return useSyncExternalStore(subscribeDocumentPfDs, readDocumentPfDs, () => undefined);
}

function readPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function subscribePrefersReducedMotion(onStoreChange: () => void): () => void {
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', onStoreChange);
  return () => mq.removeEventListener('change', onStoreChange);
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribePrefersReducedMotion, readPrefersReducedMotion, () => true);
}

function useIsClient(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function DsMotionAccentScene() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let disposed = false;
    let rafId = 0;
    let intersecting = false;

    type SceneBundle = {
      renderer: MotionRenderer;
      disposables: DisposableResource[];
      resize: () => void;
      step: (timeMs: number) => void;
    };

    let bundle: SceneBundle | null = null;

    const stopLoop = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = (timeMs: number) => {
      if (disposed) return;
      if (!intersecting || document.visibilityState !== 'visible') {
        rafId = 0;
        return;
      }
      bundle?.step(timeMs);
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (disposed || rafId !== 0) return;
      if (intersecting && document.visibilityState === 'visible') {
        rafId = requestAnimationFrame(tick);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') startLoop();
      else stopLoop();
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            bundle?.resize();
          })
        : null;

    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              intersecting = entries.some((entry) => entry.isIntersecting);
              if (intersecting) startLoop();
              else stopLoop();
            },
            { root: null, threshold: 0 },
          )
        : null;

    const disposeBundle = () => {
      stopLoop();
      if (!bundle) return;
      for (const resource of bundle.disposables) {
        resource.dispose();
      }
      bundle.renderer.dispose();
      bundle.renderer.forceContextLoss?.();
      if (bundle.renderer.domElement.parentElement === host) {
        host.removeChild(bundle.renderer.domElement);
      }
      bundle = null;
    };

    void import('three').then((THREE) => {
      if (disposed || !hostRef.current) return;

      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);

      const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
      renderer.shadowMap.enabled = false;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
      renderer.setSize(width, height, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      host.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 40);
      camera.position.z = 4.2;

      const accent = 0x7c3aed;
      const geometry = new THREE.IcosahedronGeometry(1.05, 1);
      const material = new THREE.MeshBasicMaterial({
        color: accent,
        wireframe: true,
        transparent: true,
        opacity: 0.38,
      });
      const mesh = new THREE.Mesh(geometry, material);
      scene.add(mesh);

      const innerGeometry = new THREE.IcosahedronGeometry(0.55, 0);
      const innerMaterial = new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.12,
      });
      const inner = new THREE.Mesh(innerGeometry, innerMaterial);
      scene.add(inner);

      bundle = {
        renderer,
        disposables: [geometry, material, innerGeometry, innerMaterial],
        resize: () => {
          if (disposed || !hostRef.current) return;
          const w = Math.max(1, host.clientWidth);
          const h = Math.max(1, host.clientHeight);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h, false);
        },
        step: (timeMs) => {
          const t = timeMs * 0.00025;
          mesh.rotation.x = t * 0.7;
          mesh.rotation.y = t;
          inner.rotation.x = -t * 0.5;
          inner.rotation.y = t * 1.15;
          renderer.render(scene, camera);
        },
      };

      resizeObserver?.observe(host);
      intersectionObserver?.observe(host);
      document.addEventListener('visibilitychange', onVisibility);

      intersecting =
        intersectionObserver === null
          ? true
          : host.getBoundingClientRect().bottom > 0 && host.getBoundingClientRect().top < window.innerHeight;
      startLoop();
    });

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      disposeBundle();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
      data-pf-ds-motion-accent=""
    />
  );
}

export function DsMotionAccent() {
  const isClient = useIsClient();
  const ds = useDocumentPfDs();
  const reduceMotion = usePrefersReducedMotion();

  if (!isClient || !shouldRunMotionC(ds, reduceMotion)) {
    return null;
  }

  return <DsMotionAccentScene />;
}