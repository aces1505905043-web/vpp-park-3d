import { ComponentRef, Suspense, useCallback, useEffect, useRef } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { CAMERA_PRESETS, getEntityCameraPose } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { CameraPreset, EntityId } from '../types/vpp';
import { WeatherSkySystem } from './WeatherSkySystem';
import { ParkEnvironment } from './ParkEnvironment';
import { ParkBuildings } from './ParkBuildings';
import { GroundStorageStation } from './GroundStorageStation';
import { SolarChargingStation } from './SolarChargingStation';
import { ParkTrafficAndPeople } from './ParkTrafficAndPeople';
import { EnergyFlowLines } from './EnergyFlowLines';

/** Default golden bird's-eye overview pose (Southwest-Southeast elevated view) */
const OVERVIEW_POSITION: [number, number, number] = [92, 68, 108];
const OVERVIEW_TARGET: [number, number, number] = [0, 2, -4];

/** Entrance preset framing 1# SW corner glass plaza + main gate + (44,0,88) traffic intersection */
const ENTRANCE_POSITION: [number, number, number] = [56, 16, 101];
const ENTRANCE_TARGET: [number, number, number] = [24, 2.2, 70];

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const scratchBasePos = new THREE.Vector3();
const scratchBaseTarget = new THREE.Vector3();
const scratchForward = new THREE.Vector3();
const scratchRight = new THREE.Vector3();

function computeTargetCameraPose(
  preset: CameraPreset,
  selectedEntityId: EntityId | null,
  rightPanelOpen: boolean,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3
): void {
  if (preset === 'overview') {
    outPos.set(...OVERVIEW_POSITION);
    outTarget.set(...OVERVIEW_TARGET);
    return;
  }

  if (preset === 'entrance') {
    outPos.set(...ENTRANCE_POSITION);
    outTarget.set(...ENTRANCE_TARGET);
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

    // Offset target slightly to camera-right so the focused building sits cleanly
    // left-of-center on screen and is never occluded by the right detail drawer
    const shiftRatio =
      selectedEntityId === 'storage' || selectedEntityId === 'charging' ? 0.11 : 0.145;
    applyRightDrawerOffset(scratchBasePos, scratchBaseTarget, shiftRatio, outPos, outTarget);
    return;
  }

  outPos.set(...OVERVIEW_POSITION);
  outTarget.set(...OVERVIEW_TARGET);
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

function CameraController() {
  const { camera, gl } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);

  const cameraTransitionToken = useParkStore((s) => s.cameraTransitionToken);

  const isFlyingRef = useRef(false);
  const lastTokenRef = useRef<number>(-1);
  const goalPosRef = useRef(new THREE.Vector3(...OVERVIEW_POSITION));
  const goalTargetRef = useRef(new THREE.Vector3(...OVERVIEW_TARGET));

  // Cancel active Fly-to immediately upon any user camera input so controls never fight the user
  useEffect(() => {
    const dom = gl.domElement;
    const cancelFly = () => {
      isFlyingRef.current = false;
    };

    dom.addEventListener('pointerdown', cancelFly, { passive: true });
    dom.addEventListener('wheel', cancelFly, { passive: true });
    dom.addEventListener('touchstart', cancelFly, { passive: true });

    const controls = controlsRef.current;
    controls?.addEventListener('start', cancelFly);

    return () => {
      dom.removeEventListener('pointerdown', cancelFly);
      dom.removeEventListener('wheel', cancelFly);
      dom.removeEventListener('touchstart', cancelFly);
      controls?.removeEventListener('start', cancelFly);
    };
  }, [gl]);

  // Trigger smooth Fly-to ONLY when cameraTransitionToken advances (explicit preset or entity focus)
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

    const { cameraPreset, selectedEntityId, rightPanelOpen } = useParkStore.getState();
    computeTargetCameraPose(
      cameraPreset,
      selectedEntityId,
      rightPanelOpen,
      goalPosRef.current,
      goalTargetRef.current
    );
    isFlyingRef.current = true;
  }, [camera, cameraTransitionToken]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const dt = Math.min(rawDelta, 0.08);

    if (isFlyingRef.current) {
      const damping = 1 - Math.exp(-dt * 4.4);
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

    // Keep pan target within reasonable park bounds
    controls.target.x = Math.min(95, Math.max(-95, controls.target.x));
    controls.target.y = Math.min(38, Math.max(0, controls.target.y));
    controls.target.z = Math.min(120, Math.max(-120, controls.target.z));

    controls.update();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      rotateSpeed={0.72}
      zoomSpeed={0.92}
      panSpeed={0.8}
      minDistance={16}
      maxDistance={265}
      minPolarAngle={0.14}
      maxPolarAngle={Math.PI * 0.468}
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
          far: 1400,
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

          {/* Real-time 3-Source Color-Coded 3D Energy Flow Ribbons */}
          <EnergyFlowLines />

          <CameraController />
        </Suspense>
      </Canvas>
    </div>
  );
}

export default ParkCanvas;
