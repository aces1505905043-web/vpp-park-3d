import { ComponentRef, Suspense, useCallback, useEffect, useRef } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  BUILDING_CONFIG_MAP,
  CAMERA_PRESETS,
  STORAGE_STATION_CONFIG,
  TOUR_STATIONS,
  getEntityCameraPose,
} from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { AssetHighlightTarget, CameraPreset, EntityId } from '../types/vpp';
import { WeatherSkySystem } from './WeatherSkySystem';
import { ParkEnvironment } from './ParkEnvironment';
import { ParkBuildings } from './ParkBuildings';
import { GroundStorageStation } from './GroundStorageStation';
import { SolarChargingStation } from './SolarChargingStation';
import { ParkTrafficAndPeople } from './ParkTrafficAndPeople';
import { EnergyFlowLines } from './EnergyFlowLines';

export interface VppDebugProbe {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  fps: number;
  cameraPos: [number, number, number];
  target: [number, number, number];
  tourActive: boolean;
  tourStationIndex: number;
}

declare global {
  interface Window {
    __VPP_DEBUG__?: VppDebugProbe;
  }
}

const OVERVIEW_POSITION = CAMERA_PRESETS.overview.position;
const OVERVIEW_TARGET = CAMERA_PRESETS.overview.target;

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const scratchBasePos = new THREE.Vector3();
const scratchBaseTarget = new THREE.Vector3();
const scratchForward = new THREE.Vector3();
const scratchRight = new THREE.Vector3();
const scratchMoveFwd = new THREE.Vector3();
const scratchMoveRight = new THREE.Vector3();
const scratchMoveDelta = new THREE.Vector3();

const MOVE_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function isEditableElementFocused(): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  const tag = active.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    active.isContentEditable
  );
}

function applyRightDrawerOffset(
  basePos: THREE.Vector3,
  baseTarget: THREE.Vector3,
  shiftFactor: number,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3
): void {
  if (shiftFactor <= 0.001) {
    outPos.copy(basePos);
    outTarget.copy(baseTarget);
    return;
  }

  scratchForward.subVectors(baseTarget, basePos);
  const dist = scratchForward.length();
  if (dist < 0.01) {
    outPos.copy(basePos);
    outTarget.copy(baseTarget);
    return;
  }

  scratchForward.divideScalar(dist);
  scratchRight.crossVectors(scratchForward, WORLD_UP);
  if (scratchRight.lengthSq() < 1e-5) {
    scratchRight.set(1, 0, 0);
  } else {
    scratchRight.normalize();
  }

  const targetShift = dist * shiftFactor;
  const camShift = targetShift * 0.62;
  outTarget.copy(baseTarget).addScaledVector(scratchRight, targetShift);
  outPos.copy(basePos).addScaledVector(scratchRight, camShift);
}

function computeTargetCameraPose(
  preset: CameraPreset,
  selectedEntityId: EntityId | null,
  highlightedAsset: AssetHighlightTarget,
  rightPanelOpen: boolean,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3
): void {
  // 资产精确聚焦：逆变器/组件区/液冷舱「指哪亮哪」直飞细看视角
  if (highlightedAsset && 'buildingId' in highlightedAsset) {
    const b = BUILDING_CONFIG_MAP[highlightedAsset.buildingId];
    if (b) {
      const anchor =
        highlightedAsset.kind === 'inverter'
          ? b.inverterDefs[highlightedAsset.index]?.worldPosition
          : b.pvArrayDefs[highlightedAsset.index]?.worldCenter;
      if (anchor) {
        const pose = getEntityCameraPose(b.id);
        scratchBaseTarget.set(anchor[0], anchor[1], anchor[2]);
        // 沿默认建筑聚焦视线方向靠近至优雅屋顶特写距离
        scratchForward.set(
          pose.position[0] - pose.target[0],
          Math.max(18, pose.position[1] - pose.target[1]),
          pose.position[2] - pose.target[2]
        );
        const len = scratchForward.length();
        const closeDist = clamp(len * 0.62, 26, 46);
        if (len > 0.01) scratchForward.multiplyScalar(closeDist / len);
        scratchBasePos.copy(scratchBaseTarget).add(scratchForward);
        applyRightDrawerOffset(
          scratchBasePos,
          scratchBaseTarget,
          rightPanelOpen ? 0.13 : 0,
          outPos,
          outTarget
        );
        return;
      }
    }
  } else if (
    highlightedAsset &&
    highlightedAsset.entityId === 'storage' &&
    highlightedAsset.kind === 'container'
  ) {
    const cont = STORAGE_STATION_CONFIG.containers[highlightedAsset.index];
    if (cont) {
      scratchBaseTarget.set(cont.worldPosition[0], 2.2, cont.worldPosition[2]);
      scratchBasePos.set(
        CAMERA_PRESETS.storage.position[0] * 0.72 + cont.worldPosition[0] * 0.28,
        17.5,
        CAMERA_PRESETS.storage.position[2] * 0.72 + cont.worldPosition[2] * 0.28
      );
      applyRightDrawerOffset(
        scratchBasePos,
        scratchBaseTarget,
        rightPanelOpen ? 0.11 : 0,
        outPos,
        outTarget
      );
      return;
    }
  }

  if (preset === 'overview') {
    outPos.set(...CAMERA_PRESETS.overview.position);
    outTarget.set(...CAMERA_PRESETS.overview.target);
    return;
  }

  if (preset === 'entrance') {
    outPos.set(...CAMERA_PRESETS.entrance.position);
    outTarget.set(...CAMERA_PRESETS.entrance.target);
    return;
  }

  if (preset === 'storage') {
    scratchBasePos.set(...CAMERA_PRESETS.storage.position);
    scratchBaseTarget.set(...CAMERA_PRESETS.storage.target);
    applyRightDrawerOffset(
      scratchBasePos,
      scratchBaseTarget,
      rightPanelOpen || selectedEntityId === 'storage' ? 0.11 : 0,
      outPos,
      outTarget
    );
    return;
  }

  if (preset === 'charging') {
    scratchBasePos.set(...CAMERA_PRESETS.charging.position);
    scratchBaseTarget.set(...CAMERA_PRESETS.charging.target);
    applyRightDrawerOffset(
      scratchBasePos,
      scratchBaseTarget,
      rightPanelOpen || selectedEntityId === 'charging' ? 0.11 : 0,
      outPos,
      outTarget
    );
    return;
  }

  // Entity focus (1#..8# buildings or storage/charging fallback)
  if (selectedEntityId) {
    const pose = getEntityCameraPose(selectedEntityId);
    scratchBasePos.set(...pose.position);
    scratchBaseTarget.set(...pose.target);

    const shiftRatio =
      selectedEntityId === 'storage' || selectedEntityId === 'charging' ? 0.11 : 0.145;
    applyRightDrawerOffset(scratchBasePos, scratchBaseTarget, shiftRatio, outPos, outTarget);
    return;
  }

  outPos.set(...OVERVIEW_POSITION);
  outTarget.set(...OVERVIEW_TARGET);
}

function CameraController() {
  const { camera, gl } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);

  const cameraTransitionToken = useParkStore((s) => s.cameraTransitionToken);
  const tourActive = useParkStore((s) => s.tourActive);
  const tourStationIndex = useParkStore((s) => s.tourStationIndex);

  const isFlyingRef = useRef(false);
  const flyDampingRef = useRef(4.4);
  const lastTokenRef = useRef<number>(-1);
  const goalPosRef = useRef(new THREE.Vector3(...OVERVIEW_POSITION));
  const goalTargetRef = useRef(new THREE.Vector3(...OVERVIEW_TARGET));

  // Keyboard roaming state (zero React state updates)
  const pressedKeysRef = useRef<Set<string>>(new Set());

  // Lightweight FPS & WebGL info probe accumulator (~0.25s refresh)
  const debugProbeRef = useRef({
    accumSec: 0,
    frames: 0,
    fps: 60,
  });

  // Cancel active Fly-to & auto-tour immediately upon any mouse/touch camera interaction
  useEffect(() => {
    const dom = gl.domElement;
    const cancelAutoMotion = () => {
      isFlyingRef.current = false;
      if (useParkStore.getState().tourActive) {
        useParkStore.getState().stopTour();
      }
    };

    dom.addEventListener('pointerdown', cancelAutoMotion, { passive: true });
    dom.addEventListener('wheel', cancelAutoMotion, { passive: true });
    dom.addEventListener('touchstart', cancelAutoMotion, { passive: true });

    const controls = controlsRef.current;
    controls?.addEventListener('start', cancelAutoMotion);

    return () => {
      dom.removeEventListener('pointerdown', cancelAutoMotion);
      dom.removeEventListener('wheel', cancelAutoMotion);
      dom.removeEventListener('touchstart', cancelAutoMotion);
      controls?.removeEventListener('start', cancelAutoMotion);
    };
  }, [gl]);

  // Free keyboard roaming listener: WASD / Arrows + Q/E + Shift (2.5x)
  useEffect(() => {
    const clearKeys = () => {
      pressedKeysRef.current.clear();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableElementFocused()) return;

      const code = e.code;
      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        pressedKeysRef.current.add(code);
        return;
      }

      if (!MOVE_KEYS.has(code)) return;

      if (code.startsWith('Arrow')) {
        e.preventDefault();
      }

      pressedKeysRef.current.add(code);
      isFlyingRef.current = false;
      if (useParkStore.getState().tourActive) {
        useParkStore.getState().stopTour();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      pressedKeysRef.current.delete(e.code);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) clearKeys();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Auto-tour 5-station cadence scheduler (clean timer outside useFrame -> zero setState in useFrame)
  useEffect(() => {
    if (!tourActive) return undefined;

    const station = TOUR_STATIONS[tourStationIndex] ?? TOUR_STATIONS[0];
    goalPosRef.current.set(...station.position);
    goalTargetRef.current.set(...station.target);
    flyDampingRef.current = 2.6;
    isFlyingRef.current = true;

    const holdMs = Math.max(2500, Math.round(station.durationSeconds * 1000));
    const timer = window.setTimeout(() => {
      if (useParkStore.getState().tourActive) {
        useParkStore.getState().nextTourStation();
      }
    }, holdMs);

    return () => window.clearTimeout(timer);
  }, [tourActive, tourStationIndex]);

  // Trigger smooth Fly-to ONLY when cameraTransitionToken advances (explicit preset / entity / tour switch)
  useEffect(() => {
    if (lastTokenRef.current === -1) {
      lastTokenRef.current = cameraTransitionToken;
      camera.position.set(...OVERVIEW_POSITION);
      if (controlsRef.current) {
        controlsRef.current.target.set(...OVERVIEW_TARGET);
        controlsRef.current.update();
      }
      return;
    }

    if (cameraTransitionToken === lastTokenRef.current) {
      return;
    }
    lastTokenRef.current = cameraTransitionToken;

    const state = useParkStore.getState();
    if (state.tourActive) {
      const station = TOUR_STATIONS[state.tourStationIndex] ?? TOUR_STATIONS[0];
      goalPosRef.current.set(...station.position);
      goalTargetRef.current.set(...station.target);
      flyDampingRef.current = 2.6;
      isFlyingRef.current = true;
      return;
    }

    computeTargetCameraPose(
      state.cameraPreset,
      state.selectedEntityId,
      state.highlightedAsset,
      state.rightPanelOpen,
      goalPosRef.current,
      goalTargetRef.current
    );
    flyDampingRef.current = 4.4;
    isFlyingRef.current = true;
  }, [camera, cameraTransitionToken]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const dt = Math.min(rawDelta, 0.08);
    const keys = pressedKeysRef.current;

    // 1. Free keyboard roaming (WASD / Arrows horizontal + Q/E vertical + Shift 2.5x boost)
    const moveFwd =
      (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
      (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const moveRight =
      (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
      (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const moveUp = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);

    if (moveFwd !== 0 || moveRight !== 0 || moveUp !== 0) {
      isFlyingRef.current = false;

      const camDist = camera.position.distanceTo(controls.target);
      const speedMult = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.5 : 1.0;
      const horizSpeed = clamp(camDist * 0.42, 16, 48) * speedMult;
      const vertSpeed = clamp(camDist * 0.3, 12, 34) * speedMult;

      camera.getWorldDirection(scratchMoveFwd);
      scratchMoveFwd.y = 0;
      if (scratchMoveFwd.lengthSq() < 1e-5) {
        scratchMoveFwd.set(0, 0, -1);
      } else {
        scratchMoveFwd.normalize();
      }
      scratchMoveRight.crossVectors(scratchMoveFwd, WORLD_UP).normalize();

      scratchMoveDelta.set(0, 0, 0);
      if (moveFwd !== 0) scratchMoveDelta.addScaledVector(scratchMoveFwd, moveFwd);
      if (moveRight !== 0) scratchMoveDelta.addScaledVector(scratchMoveRight, moveRight);
      const horizLen = Math.hypot(scratchMoveDelta.x, scratchMoveDelta.z);
      if (horizLen > 1e-5) {
        const scale = (horizSpeed * dt) / horizLen;
        scratchMoveDelta.x *= scale;
        scratchMoveDelta.z *= scale;
      }

      // 垂直升降同时保护最低离地高度（camera.y >= 2.2, target.y >= 0.5）
      let dy = moveUp * vertSpeed * dt;
      if (camera.position.y + dy < 2.2) {
        dy = Math.max(0, 2.2 - camera.position.y);
      }
      if (controls.target.y + dy < 0.5) {
        dy = Math.max(dy, 0.5 - controls.target.y);
      }
      if (camera.position.y + dy > 240) {
        dy = Math.min(dy, 240 - camera.position.y);
      }
      scratchMoveDelta.y = dy;

      camera.position.add(scratchMoveDelta);
      controls.target.add(scratchMoveDelta);
    } else if (isFlyingRef.current) {
      // 2. Smooth Fly-to / Auto-Tour Interpolation
      const damping = 1 - Math.exp(-dt * flyDampingRef.current);
      camera.position.lerp(goalPosRef.current, damping);
      controls.target.lerp(goalTargetRef.current, damping);

      const posDone = camera.position.distanceToSquared(goalPosRef.current) < 0.04;
      const targetDone = controls.target.distanceToSquared(goalTargetRef.current) < 0.02;
      if (posDone && targetDone) {
        camera.position.copy(goalPosRef.current);
        controls.target.copy(goalTargetRef.current);
        isFlyingRef.current = false;
      }
    }

    // 3. Enforce ground clearance & expanded 28° site pan bounds
    if (camera.position.y < 2.2) {
      camera.position.y = 2.2;
    }
    controls.target.x = clamp(controls.target.x, -185, 185);
    controls.target.y = clamp(controls.target.y, 0.5, 115);
    controls.target.z = clamp(controls.target.z, -185, 185);

    controls.update();

    // 4. Read-only performance probe window.__VPP_DEBUG__ (refreshed ~every 0.25s, zero setState)
    const probe = debugProbeRef.current;
    probe.accumSec += rawDelta;
    probe.frames += 1;
    if (probe.accumSec >= 0.25) {
      probe.fps = Math.round(probe.frames / Math.max(0.001, probe.accumSec));
      probe.accumSec = 0;
      probe.frames = 0;

      const storeState = useParkStore.getState();
      const info = gl.info;
      window.__VPP_DEBUG__ = {
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        fps: probe.fps,
        cameraPos: [
          round2(camera.position.x),
          round2(camera.position.y),
          round2(camera.position.z),
        ],
        target: [
          round2(controls.target.x),
          round2(controls.target.y),
          round2(controls.target.z),
        ],
        tourActive: storeState.tourActive,
        tourStationIndex: storeState.tourStationIndex,
      };
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      rotateSpeed={0.72}
      zoomSpeed={0.92}
      panSpeed={0.85}
      minDistance={12}
      maxDistance={340}
      minPolarAngle={0.12}
      maxPolarAngle={Math.PI * 0.478}
      target={OVERVIEW_TARGET}
    />
  );
}

export function ParkCanvas() {
  const qualityMode = useParkStore((s) => s.qualityMode);
  const selectEntity = useParkStore((s) => s.selectEntity);

  // Clicking empty park ground clears selected entity without interfering with camera drags
  const handleGroundClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      if (e.delta <= 5 && useParkStore.getState().selectedEntityId !== null) {
        selectEntity(null);
      }
    },
    [selectEntity]
  );

  const handlePointerMissed = useCallback(
    (e: MouseEvent) => {
      if (e.type === 'click' && useParkStore.getState().selectedEntityId !== null) {
        selectEntity(null);
      }
    },
    [selectEntity]
  );

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-sky-100">
      <Canvas
        shadows="percentage"
        camera={{
          position: OVERVIEW_POSITION,
          fov: 40,
          near: 0.8,
          far: 1600,
        }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
        }}
        dpr={qualityMode === 'smooth' ? [1, 1.35] : [1, 2]}
        onPointerMissed={handlePointerMissed}
      >
        <Suspense fallback={null}>
          <WeatherSkySystem />

          {/* Ground & static surroundings wrapped to allow click-to-deselect */}
          <group onClick={handleGroundClick}>
            <ParkEnvironment />
          </group>

          {/* Interactive 3D Park Assets & Dynamic Entities */}
          <ParkBuildings />
          <GroundStorageStation />
          <SolarChargingStation />
          <ParkTrafficAndPeople />

          {/* Real-time Single-Line Topology 3D Energy Flow Ribbons */}
          <EnergyFlowLines />

          <CameraController />
        </Suspense>
      </Canvas>
    </div>
  );
}

export default ParkCanvas;
