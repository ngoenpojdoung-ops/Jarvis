import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import type { AudioRefs, ProtocolMode } from '../types/lumen';

interface HoloViewportProps {
  protocol: ProtocolMode;
  powered: boolean;
  audioRef: React.RefObject<AudioRefs>;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onFrameSample?: (now: number) => void;
}

const PROTOCOL_HEX: Record<ProtocolMode, number> = {
  standard: 0x5ad8ff,
  focus: 0x5eead4,
  alert: 0xffb454,
  stealth: 0x7ea3c4,
};

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function createRoundedTriangleShape(radius: number, innerRadius: number): THREE.Shape {
  const outer = new THREE.Shape();
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) outer.moveTo(x, y);
    else outer.lineTo(x, y);
  }
  outer.closePath();

  const hole = new THREE.Path();
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
    const x = Math.cos(a) * innerRadius;
    const y = Math.sin(a) * innerRadius;
    if (i === 0) hole.moveTo(x, y);
    else hole.lineTo(x, y);
  }
  hole.closePath();
  outer.holes.push(hole);
  return outer;
}

export function HoloViewport({
  protocol,
  powered,
  audioRef,
  expanded = false,
  onToggleExpand,
  onFrameSample,
}: HoloViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [explode, setExplode] = useState(0);
  const [wireframe, setWireframe] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [glError, setGlError] = useState<string | null>(null);

  const protocolRef = useRef(protocol);
  const poweredRef = useRef(powered);
  const explodeRef = useRef(explode);
  const wireframeRef = useRef(wireframe);
  const autoRotateRef = useRef(autoRotate);
  const onFrameSampleRef = useRef(onFrameSample);
  const resetCamFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    onFrameSampleRef.current = onFrameSample;
  }, [onFrameSample]);

  useEffect(() => {
    protocolRef.current = protocol;
  }, [protocol]);
  useEffect(() => {
    poweredRef.current = powered;
  }, [powered]);
  useEffect(() => {
    explodeRef.current = explode;
  }, [explode]);
  useEffect(() => {
    wireframeRef.current = wireframe;
  }, [wireframe]);
  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'h' || e.key === 'H') {
        setDockOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setGlError('WebGL is unavailable in this browser view.');
      return;
    }

    const gl = renderer.getContext();
    const isSoftwareGl = detectSoftwareGl(gl);
    if (isSoftwareGl) {
      setAutoRotate(false);
      autoRotateRef.current = false;
    }

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 320, container.clientHeight || 320);
    renderer.setClearColor(0x04080d, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x04080d, 0.085);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.72;

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      50
    );
    const defaultCamPos = new THREE.Vector3(0, 2.35, 5.1);
    camera.position.copy(defaultCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.1, 0);
    controls.enablePan = false;
    controls.minDistance = 2.6;
    controls.maxDistance = 9.5;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.autoRotate = !isSoftwareGl && autoRotateRef.current;
    controls.autoRotateSpeed = 1.15;
    controls.update();

    resetCamFnRef.current = () => {
      camera.position.copy(defaultCamPos);
      controls.target.set(0, 0.1, 0);
      controls.update();
    };

    // Warm key directional light + cool sky/ground hemisphere light
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.4);
    keyLight.position.set(4.5, 6.2, 4.0);
    scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight(0x88c8ff, 0x0b1622, 1.1);
    scene.add(hemiLight);

    const corePointLight = new THREE.PointLight(PROTOCOL_HEX[protocolRef.current], 3.2, 8);
    corePointLight.position.set(0, 0.1, 0);
    scene.add(corePointLight);

    // Materials (kept in array so wireframe + color update smoothly)
    const accentColor = new THREE.Color(PROTOCOL_HEX[protocolRef.current]);

    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x162433,
      metalness: 0.85,
      roughness: 0.28,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.65,
      metalness: 0.5,
      roughness: 0.25,
    });
    const coilMat = new THREE.MeshStandardMaterial({
      color: 0xb87a4b,
      metalness: 0.88,
      roughness: 0.24,
    });
    const strutMat = new THREE.MeshStandardMaterial({
      color: 0x22384c,
      metalness: 0.78,
      roughness: 0.3,
    });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 1.8,
      metalness: 0.2,
      roughness: 0.12,
    });
    const gyroMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.5,
      metalness: 0.6,
      roughness: 0.3,
      transparent: true,
      opacity: 0.85,
    });

    const holoMaterials = [chassisMat, trimMat, coilMat, strutMat, crystalMat, gyroMat];

    // Composite Arc Reactor assembly
    const reactor = new THREE.Group();
    scene.add(reactor);

    // 1. Lower base pedestal ring
    const baseGroup = new THREE.Group();
    const baseGeo = new THREE.CylinderGeometry(1.52, 1.68, 0.22, 48, 1, false);
    const baseMesh = new THREE.Mesh(baseGeo, chassisMat);
    baseGroup.add(baseMesh);
    reactor.add(baseGroup);

    // 2. Main outer torus housing
    const outerHousingGroup = new THREE.Group();
    const outerTorusGeo = new THREE.TorusGeometry(1.38, 0.19, 24, 64);
    const outerTorus = new THREE.Mesh(outerTorusGeo, chassisMat);
    outerTorus.rotation.x = Math.PI / 2;
    outerHousingGroup.add(outerTorus);

    const trimRingGeo = new THREE.TorusGeometry(1.22, 0.032, 12, 64);
    const trimRing = new THREE.Mesh(trimRingGeo, trimMat);
    trimRing.rotation.x = Math.PI / 2;
    trimRing.position.y = 0.14;
    outerHousingGroup.add(trimRing);
    reactor.add(outerHousingGroup);

    // 3. InstancedMesh of 10 emitter coils around the ring
    const coilGeo = new THREE.BoxGeometry(0.18, 0.36, 0.42);
    const coilCount = 10;
    const coils = new THREE.InstancedMesh(coilGeo, coilMat, coilCount);
    const dummy = new THREE.Object3D();
    reactor.add(coils);

    // 4. Inner beveled triangular containment frame
    const strutGroup = new THREE.Group();
    const triShape = createRoundedTriangleShape(0.86, 0.52);
    const triGeo = new THREE.ExtrudeGeometry(triShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 2,
    });
    triGeo.center();
    const triMesh = new THREE.Mesh(triGeo, strutMat);
    triMesh.rotation.x = -Math.PI / 2;
    strutGroup.add(triMesh);

    const triTrimGeo = new THREE.TorusGeometry(0.68, 0.02, 10, 3);
    const triTrim = new THREE.Mesh(triTrimGeo, trimMat);
    triTrim.rotation.x = Math.PI / 2;
    triTrim.rotation.z = Math.PI / 6;
    triTrim.position.y = 0.09;
    strutGroup.add(triTrim);
    reactor.add(strutGroup);

    // 5. Glowing central crystal core
    const coreGroup = new THREE.Group();
    const crystalGeo = new THREE.IcosahedronGeometry(0.36, 1);
    const crystalMesh = new THREE.Mesh(crystalGeo, crystalMat);
    coreGroup.add(crystalMesh);
    reactor.add(coreGroup);

    // 6. Counter-rotating orbital azimuth gyro rings
    const gyroOuterGroup = new THREE.Group();
    const gyroOuterGeo = new THREE.TorusGeometry(1.88, 0.022, 10, 72);
    const gyroOuter = new THREE.Mesh(gyroOuterGeo, gyroMat);
    gyroOuter.rotation.x = Math.PI / 3;
    gyroOuterGroup.add(gyroOuter);
    reactor.add(gyroOuterGroup);

    const gyroInnerGroup = new THREE.Group();
    const gyroInnerGeo = new THREE.TorusGeometry(2.1, 0.014, 8, 84);
    const gyroInner = new THREE.Mesh(gyroInnerGeo, gyroMat);
    gyroInner.rotation.x = -Math.PI / 4;
    gyroInner.rotation.y = Math.PI / 5;
    gyroInnerGroup.add(gyroInner);
    reactor.add(gyroInnerGroup);

    // 7. Faint polar hologram grid underneath
    const polarGrid = new THREE.PolarGridHelper(2.7, 12, 6, 48, 0x1c4b68, 0x122e42);
    polarGrid.position.y = -0.82;
    scene.add(polarGrid);

    let rafId = 0;
    let lastTime = performance.now();
    let currentExplode = 0;
    const targetColor = new THREE.Color(PROTOCOL_HEX[protocolRef.current]);
    const currentColor = new THREE.Color(PROTOCOL_HEX[protocolRef.current]);

    const updateCoilInstances = (explodeAmt: number) => {
      const radialOffset = 1.38 + explodeAmt * 0.62;
      const yOffset = 0.06 + explodeAmt * 0.42;
      for (let i = 0; i < coilCount; i++) {
        const angle = (i / coilCount) * Math.PI * 2;
        dummy.position.set(Math.cos(angle) * radialOffset, yOffset, Math.sin(angle) * radialOffset);
        dummy.rotation.set(0, -angle + Math.PI / 2, 0);
        dummy.updateMatrix();
        coils.setMatrixAt(i, dummy.matrix);
      }
      coils.instanceMatrix.needsUpdate = true;
    };
    updateCoilInstances(0);

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const isPowered = poweredRef.current;
      onFrameSampleRef.current?.(now);
      const audioLevel = audioRef.current.level || 0;
      const flash = audioRef.current.flash || 0;
      audioRef.current.flash = Math.max(0, flash - dt * 1.8);

      // Smoothly damp explode ratio
      currentExplode = THREE.MathUtils.damp(currentExplode, explodeRef.current / 100, 5.5, dt);

      // Update exploded sub-assembly positions
      baseGroup.position.y = -0.22 - currentExplode * 0.72;
      outerHousingGroup.position.y = 0.02 + currentExplode * 0.14;
      strutGroup.position.y = 0.16 + currentExplode * 0.68;
      coreGroup.position.y = 0.2 + currentExplode * 1.18;
      updateCoilInstances(currentExplode);

      // Protocol color transition
      targetColor.setHex(PROTOCOL_HEX[protocolRef.current]);
      currentColor.lerp(targetColor, Math.min(1, dt * 6));
      trimMat.color.copy(currentColor);
      trimMat.emissive.copy(currentColor);
      crystalMat.color.copy(currentColor);
      crystalMat.emissive.copy(currentColor);
      gyroMat.color.copy(currentColor);
      gyroMat.emissive.copy(currentColor);
      corePointLight.color.copy(currentColor);

      // Wireframe toggle
      const wf = wireframeRef.current;
      for (const m of holoMaterials) {
        if (m.wireframe !== wf) m.wireframe = wf;
      }

      // Power & audio reactive intensity
      const powerFactor = isPowered ? 1 : 0.12;
      const pulse = isPowered ? 0.18 * Math.sin(now * 0.0032) + audioLevel * 1.9 + flash * 1.4 : 0;
      crystalMat.emissiveIntensity = (1.5 + pulse) * powerFactor;
      trimMat.emissiveIntensity = (0.55 + pulse * 0.45) * powerFactor;
      corePointLight.intensity = (2.8 + pulse * 1.8) * powerFactor;

      // Continuous rotation
      const spinScale = isPowered ? 1 + audioLevel * 1.6 : 0.08;
      crystalMesh.rotation.y += dt * 0.9 * spinScale;
      crystalMesh.rotation.x += dt * 0.45 * spinScale;
      gyroOuterGroup.rotation.y += dt * 0.35 * spinScale;
      gyroOuterGroup.rotation.z += dt * 0.12 * spinScale;
      gyroInnerGroup.rotation.y -= dt * 0.26 * spinScale;
      gyroInnerGroup.rotation.x += dt * 0.09 * spinScale;

      controls.autoRotate = !isSoftwareGl && autoRotateRef.current && isPowered;
      controls.update();

      renderer.render(scene, camera);
    };
    rafId = window.requestAnimationFrame(animate);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      baseGeo.dispose();
      outerTorusGeo.dispose();
      trimRingGeo.dispose();
      coilGeo.dispose();
      triGeo.dispose();
      triTrimGeo.dispose();
      crystalGeo.dispose();
      gyroOuterGeo.dispose();
      gyroInnerGeo.dispose();
      polarGrid.geometry.dispose();
      (polarGrid.material as THREE.Material).dispose();
      holoMaterials.forEach((m) => m.dispose());
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      resetCamFnRef.current = null;
    };
  }, [audioRef]);

  return (
    <div
      className={`relative w-full overflow-hidden border border-lumen-line bg-[#04080d] ${
        expanded ? 'h-[62vh] min-h-[380px]' : 'aspect-square max-w-[440px]'
      }`}
    >
      {glError ? (
        <div className="flex h-full items-center justify-center p-4 text-center text-xs text-lumen-dim">
          {glError}
        </div>
      ) : (
        <div ref={mountRef} className="h-full w-full" aria-label="Interactive 3D holographic reactor viewport" />
      )}

      {/* Corner viewport label (no backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute top-2 left-2.5 font-display text-[10px] tracking-[0.18em] text-lumen-cyan uppercase">
        Holo Viewport · Arc Assembly
      </div>

      {onToggleExpand ? (
        <button
          type="button"
          onClick={onToggleExpand}
          aria-label={expanded ? 'Exit expanded 3D view' : 'Expand 3D view'}
          className="absolute top-1.5 right-1.5 cursor-pointer border border-lumen-line-hot bg-[#060f18] p-1.5 text-lumen-cyan transition-colors hover:border-lumen-cyan"
        >
          {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      ) : null}

      {/* Collapsible bottom dock (solid opaque bg — zero backdrop-filter over WebGL) */}
      <div className="absolute right-2 bottom-2 left-2 border border-lumen-line bg-[#060f18]">
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => setDockOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 font-display text-[10px] tracking-[0.14em] text-lumen-cyan uppercase"
          >
            {dockOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            Controls
          </button>
          <span className="font-mono text-[10px] text-lumen-dim">Drag to rotate · Pinch/scroll zoom</span>
        </div>

        {dockOpen ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-lumen-line px-2.5 py-2">
            <label className="flex min-w-[120px] flex-1 items-center gap-2 text-[10px] tracking-[0.1em] text-lumen-dim uppercase">
              <span>Explode</span>
              <input
                type="range"
                min={0}
                max={100}
                value={explode}
                onChange={(e) => setExplode(Number(e.target.value))}
                className="flex-1 accent-[#5ad8ff]"
              />
              <span className="w-8 text-right tabular-nums text-lumen-cyan">{explode}%</span>
            </label>

            <button
              type="button"
              aria-pressed={wireframe}
              onClick={() => setWireframe((v) => !v)}
              className="lumen-chip px-2 py-1 text-[9px]"
            >
              {wireframe ? 'Solid' : 'Wireframe'}
            </button>

            <button
              type="button"
              aria-pressed={autoRotate}
              onClick={() => setAutoRotate((v) => !v)}
              className="lumen-chip px-2 py-1 text-[9px]"
            >
              Orbit
            </button>

            <button
              type="button"
              onClick={() => resetCamFnRef.current?.()}
              aria-label="Reset 3D camera view"
              className="lumen-chip inline-flex items-center gap-1 px-2 py-1 text-[9px]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
