import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { PARK_LAYOUT } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { WeatherCondition } from '../types/vpp';
import {
  cloneTextureWithRepeat,
  getAsphaltRoadTextures,
  getConcreteGroundTextures,
  getCrosswalkTexture,
  getPlazaPaverTextures,
} from './textures';

export interface ParkEnvironmentProps {
  /** 可选外部降雨湿润系数 (0..1)；未传时自动依据 useParkStore 天气状态平滑插值 */
  wetness?: number;
}

function getTargetWetness(condition: WeatherCondition): number {
  switch (condition) {
    case 'thunderstorm':
    case 'heavy_rain':
      return 1.0;
    case 'light_rain':
      return 0.72;
    case 'snow':
      return 0.45;
    case 'fog':
      return 0.28;
    default:
      return 0.0;
  }
}

interface TreePlacement {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  tint: number;
}

interface StreetLightPlacement {
  x: number;
  z: number;
  rotY: number;
}

interface ContextBuildingSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  shade: number;
}

/** Deterministic PRNG for landscape greenery & surrounding context massing */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function ParkEnvironment({ wetness }: ParkEnvironmentProps = {}) {
  const selectEntity = useParkStore((s) => s.selectEntity);

  // Refs to all wettable materials so every road segment & plaza gleams uniformly in rain (zero setState)
  const asphaltMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const internalRoadMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const intersectionMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const plazaMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const concreteMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const lampHeadMatRef = useRef<THREE.MeshStandardMaterial>(null);

  // InstancedMesh refs
  const trunkInstRef = useRef<THREE.InstancedMesh>(null);
  const foliageLowInstRef = useRef<THREE.InstancedMesh>(null);
  const foliageTopInstRef = useRef<THREE.InstancedMesh>(null);
  const poleInstRef = useRef<THREE.InstancedMesh>(null);
  const armInstRef = useRef<THREE.InstancedMesh>(null);
  const lampInstRef = useRef<THREE.InstancedMesh>(null);
  const contextBodyInstRef = useRef<THREE.InstancedMesh>(null);
  const contextRoofInstRef = useRef<THREE.InstancedMesh>(null);

  const smoothWetnessRef = useRef<number>(wetness ?? 0);
  const smoothLampGlowRef = useRef<number>(0);

  // Cloned textures with exact world-proportion UV repeats
  const textures = useMemo(() => {
    const concreteBase = getConcreteGroundTextures();
    const plazaBase = getPlazaPaverTextures();
    const road4Base = getAsphaltRoadTextures(4);
    const road2Base = getAsphaltRoadTextures(2);
    const crosswalk = getCrosswalkTexture();

    return {
      concreteMap: cloneTextureWithRepeat(concreteBase.map, 14, 32),
      concreteRgh: cloneTextureWithRepeat(concreteBase.roughnessMap, 14, 32),
      plazaMap: cloneTextureWithRepeat(plazaBase.map, 8, 12),
      plazaRgh: cloneTextureWithRepeat(plazaBase.roughnessMap, 8, 12),
      road4Map: cloneTextureWithRepeat(road4Base.map, 1, 20),
      road4Rgh: cloneTextureWithRepeat(road4Base.roughnessMap, 1, 20),
      road4HorizMap: cloneTextureWithRepeat(road4Base.map, 1, 18),
      road4HorizRgh: cloneTextureWithRepeat(road4Base.roughnessMap, 1, 18),
      road2VertMap: cloneTextureWithRepeat(road2Base.map, 1, 18),
      road2VertRgh: cloneTextureWithRepeat(road2Base.roughnessMap, 1, 18),
      road2HorizMap: cloneTextureWithRepeat(road2Base.map, 1, 10),
      road2HorizRgh: cloneTextureWithRepeat(road2Base.roughnessMap, 1, 10),
      crosswalk,
    };
  }, []);

  useEffect(() => {
    return () => {
      textures.concreteMap.dispose();
      textures.concreteRgh.dispose();
      textures.plazaMap.dispose();
      textures.plazaRgh.dispose();
      textures.road4Map.dispose();
      textures.road4Rgh.dispose();
      textures.road4HorizMap.dispose();
      textures.road4HorizRgh.dispose();
      textures.road2VertMap.dispose();
      textures.road2VertRgh.dispose();
      textures.road2HorizMap.dispose();
      textures.road2HorizRgh.dispose();
    };
  }, [textures]);

  // Curated tree placements: roadside boulevards + park greenbelts + plaza planters (zero overlap with roads/gates/buildings)
  const treePlacements = useMemo<TreePlacement[]>(() => {
    const rand = createRng(31415);
    const list: TreePlacement[] = [];
    const add = (x: number, z: number, baseScale = 1.0) => {
      list.push({
        x: x + (rand() - 0.5) * 0.6,
        z: z + (rand() - 0.5) * 0.6,
        scale: baseScale * (0.85 + rand() * 0.35),
        rotY: rand() * Math.PI * 2,
        tint: rand(),
      });
    };

    // 1. Southwest municipal boulevard (z = +88, width 18 -> edges z=79 & z=97)
    for (let x = -72; x <= 32; x += 11) {
      add(x, 77.6, 0.92);
    }
    for (let x = -80; x <= 102; x += 13) {
      if (Math.abs(x - 44) < 14) continue; // keep intersection clear
      add(x, 99.2, 1.08);
    }

    // 2. Southeast municipal boulevard (x = +44, width 16 -> edges x=36 & x=52)
    for (let z = -74; z <= 74; z += 11) {
      if (Math.abs(z - 54) < 7.5 || Math.abs(z - 6) < 7.5) continue; // keep southMain & chargingSecondary gates clear
      add(34.7, z, 0.88);
    }
    for (let z = -76; z <= 76; z += 12) {
      add(54.2, z, 1.06);
    }

    // 3. Northeast municipal boulevard (z = -88, width 16 -> edges z=-80 & z=-96)
    for (let x = -72; x <= 100; x += 13) {
      if (Math.abs(x - 44) < 14) continue;
      add(x, -98.2, 1.05);
    }

    // 4. Park western landscaped perimeter (west of west service road x=-34..-36)
    for (let z = -70; z <= 70; z += 12) {
      add(-35.6, z, 1.0);
    }

    // 5. Park interior feature green islands (1# Gateway Plaza, courtyard near 1#/3#, south of 2#)
    const plazaTrees: [number, number, number][] = [
      // Courtyard between 1# south wing and 3# lab
      [-18, 55.5, 0.82],
      [-9, 55.5, 0.88],
      [-2, 55.5, 0.84],
      // 1# Gateway Plaza planters
      [17.5, 68, 0.92],
      [25.5, 68, 0.86],
      [17.5, 48.5, 0.84],
      [25.5, 42.5, 0.86],
      // Between Charging Plaza (z<=18) and Main E-W Boulevard (z=30)
      [14.5, 24.0, 0.82],
      [21.5, 24.0, 0.86],
      [27.5, 24.0, 0.80],
      // North-east lawn pocket between 2# (z=-49) and 8# (z=-61.8)
      [15.5, -55.0, 0.90],
      [23.5, -55.0, 0.92],
      // West-side lawn pocket between 2# (x=13) and 6# (x=4)
      [8.5, -34.0, 0.78],
      [8.5, -24.5, 0.76],
    ];
    for (const [x, z, sc] of plazaTrees) {
      add(x, z, sc);
    }

    return list;
  }, []);

  // Streetlight placements along all 3 municipal boulevards + internal park spine
  const streetLightPlacements = useMemo<StreetLightPlacement[]>(() => {
    const list: StreetLightPlacement[] = [];

    // Along southwest boulevard z=+88 (north verge z=78.6, facing +Z)
    for (let x = -66; x <= 26; x += 22) {
      list.push({ x, z: 78.5, rotY: 0 });
    }
    // Along southwest boulevard south verge z=97.6, facing -Z
    for (let x = -56; x <= 96; x += 24) {
      if (Math.abs(x - 44) < 15) continue;
      list.push({ x, z: 97.6, rotY: Math.PI });
    }

    // Along southeast boulevard x=+44 (west verge x=35.5, facing +X)
    for (let z = -70; z <= 70; z += 20) {
      if (Math.abs(z - 54) < 8 || Math.abs(z - 6) < 8) continue;
      list.push({ x: 35.4, z, rotY: Math.PI * 0.5 });
    }
    // Along southeast boulevard east verge x=52.6, facing -X
    for (let z = -70; z <= 70; z += 22) {
      list.push({ x: 52.6, z, rotY: -Math.PI * 0.5 });
    }

    // Along northeast boulevard z=-88 (north verge z=-96.6, facing +Z)
    for (let x = -56; x <= 94; x += 24) {
      if (Math.abs(x - 44) < 15) continue;
      list.push({ x, z: -96.6, rotY: 0 });
    }

    // Internal park spine boulevard lights (x=28.8 facing +X, and central avenue z=33.0 facing -Z)
    const internalLights: [number, number, number][] = [
      [28.6, 64, Math.PI * 0.5],
      [28.6, 38, Math.PI * 0.5],
      [28.6, 20, Math.PI * 0.5],
      [28.6, -28, Math.PI * 0.5],
      [28.6, -54, Math.PI * 0.5],
      [-20, 33.1, Math.PI],
      [2, 33.1, Math.PI],
    ];
    for (const [x, z, rotY] of internalLights) {
      list.push({ x, z, rotY });
    }

    return list;
  }, []);

  // Low-saturation architectural gray context blocks surrounding the park (reproducing aerial masterplan setting)
  const contextBuildings = useMemo<ContextBuildingSpec[]>(() => {
    const rand = createRng(7788);
    const list: ContextBuildingSpec[] = [];
    const push = (x: number, z: number, w: number, d: number, h: number) => {
      list.push({ x, z, w, d, h, shade: rand() });
    };

    // West neighboring industrial park blocks (x < -46)
    push(-62, 52, 24, 34, 14);
    push(-64, 8, 28, 36, 15);
    push(-62, -38, 26, 34, 14.5);
    push(-66, -72, 28, 22, 13);
    push(-98, 34, 30, 44, 16);
    push(-96, -24, 28, 46, 15);

    // East across 兴园路 (x > 62)
    push(78, 52, 26, 36, 18);
    push(82, 6, 30, 34, 15);
    push(76, -42, 24, 38, 16);
    push(80, -76, 28, 18, 14);
    push(118, 28, 32, 44, 22);
    push(116, -28, 30, 42, 19);

    // South across 园区大道 (z > 108)
    push(-48, 124, 34, 24, 20);
    push(-4, 126, 38, 22, 24);
    push(34, 128, 24, 22, 18);
    push(82, 124, 34, 24, 22);

    // North across 科创北路 (z < -108)
    push(-46, -122, 34, 24, 15);
    push(-2, -124, 40, 22, 16);
    push(42, -122, 28, 22, 14);
    push(82, -124, 32, 24, 17);

    return list;
  }, []);

  // Populate all InstancedMeshes once on mount
  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // 1. Trees
    if (trunkInstRef.current && foliageLowInstRef.current && foliageTopInstRef.current) {
      treePlacements.forEach((t, i) => {
        const s = t.scale;
        // Trunk
        dummy.position.set(t.x, 1.35 * s, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        trunkInstRef.current!.setMatrixAt(i, dummy.matrix);

        // Lower fuller canopy
        dummy.position.set(t.x, 3.1 * s, t.z);
        dummy.rotation.set(0.12, t.rotY, 0.08);
        dummy.scale.set(1.55 * s, 1.28 * s, 1.55 * s);
        dummy.updateMatrix();
        foliageLowInstRef.current!.setMatrixAt(i, dummy.matrix);
        color.setHSL(0.32 + (t.tint - 0.5) * 0.045, 0.34, 0.31 + t.tint * 0.07);
        foliageLowInstRef.current!.setColorAt(i, color);

        // Upper sunlit crown cluster
        dummy.position.set(
          t.x + Math.cos(t.rotY) * 0.28 * s,
          4.15 * s,
          t.z + Math.sin(t.rotY) * 0.28 * s,
        );
        dummy.rotation.set(-0.1, t.rotY + 1.1, 0.14);
        dummy.scale.set(1.12 * s, 0.98 * s, 1.12 * s);
        dummy.updateMatrix();
        foliageTopInstRef.current!.setMatrixAt(i, dummy.matrix);
        color.setHSL(0.30 + (t.tint - 0.5) * 0.04, 0.38, 0.39 + t.tint * 0.08);
        foliageTopInstRef.current!.setColorAt(i, color);
      });
      trunkInstRef.current.instanceMatrix.needsUpdate = true;
      foliageLowInstRef.current.instanceMatrix.needsUpdate = true;
      foliageTopInstRef.current.instanceMatrix.needsUpdate = true;
      if (foliageLowInstRef.current.instanceColor) {
        foliageLowInstRef.current.instanceColor.needsUpdate = true;
      }
      if (foliageTopInstRef.current.instanceColor) {
        foliageTopInstRef.current.instanceColor.needsUpdate = true;
      }
    }

    // 2. Streetlights
    if (poleInstRef.current && armInstRef.current && lampInstRef.current) {
      streetLightPlacements.forEach((l, i) => {
        const dirX = Math.sin(l.rotY);
        const dirZ = Math.cos(l.rotY);

        // Vertical tapered pole
        dummy.position.set(l.x, 3.6, l.z);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleInstRef.current!.setMatrixAt(i, dummy.matrix);

        // Cantilever arm extending 1.6m toward road
        dummy.position.set(l.x + dirX * 0.8, 7.1, l.z + dirZ * 0.8);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        armInstRef.current!.setMatrixAt(i, dummy.matrix);

        // LED luminaire head
        dummy.position.set(l.x + dirX * 1.48, 7.0, l.z + dirZ * 1.48);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lampInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      poleInstRef.current.instanceMatrix.needsUpdate = true;
      armInstRef.current.instanceMatrix.needsUpdate = true;
      lampInstRef.current.instanceMatrix.needsUpdate = true;
    }

    // 3. Surrounding low-saturation gray context massing
    if (contextBodyInstRef.current && contextRoofInstRef.current) {
      contextBuildings.forEach((b, i) => {
        dummy.position.set(b.x, b.h * 0.5, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        contextBodyInstRef.current!.setMatrixAt(i, dummy.matrix);
        const lightness = 0.77 + b.shade * 0.08;
        color.setHSL(0.59, 0.08, lightness);
        contextBodyInstRef.current!.setColorAt(i, color);

        // Subtle roof parapet cap
        dummy.position.set(b.x, b.h + 0.18, b.z);
        dummy.scale.set(b.w - 0.6, 0.36, b.d - 0.6);
        dummy.updateMatrix();
        contextRoofInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      contextBodyInstRef.current.instanceMatrix.needsUpdate = true;
      contextRoofInstRef.current.instanceMatrix.needsUpdate = true;
      if (contextBodyInstRef.current.instanceColor) {
        contextBodyInstRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [treePlacements, streetLightPlacements, contextBuildings]);

  // Smooth per-frame wetness roughness & night streetlight glow (zero setState)
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const { telemetry } = useParkStore.getState();

    const targetWet =
      typeof wetness === 'number'
        ? THREE.MathUtils.clamp(wetness, 0, 1)
        : getTargetWetness(telemetry.weather.condition);
    smoothWetnessRef.current = THREE.MathUtils.lerp(
      smoothWetnessRef.current,
      targetWet,
      1 - Math.exp(-dt * 2.2),
    );
    const w = smoothWetnessRef.current;

    const roadRgh = THREE.MathUtils.lerp(0.84, 0.17, w);
    const roadMet = THREE.MathUtils.lerp(0.04, 0.22, w);
    for (const mat of asphaltMatRefs.current) {
      if (mat) {
        mat.roughness = roadRgh;
        mat.metalness = roadMet;
      }
    }

    const intRgh = THREE.MathUtils.lerp(0.82, 0.19, w);
    const intMet = THREE.MathUtils.lerp(0.04, 0.20, w);
    for (const mat of internalRoadMatRefs.current) {
      if (mat) {
        mat.roughness = intRgh;
        mat.metalness = intMet;
      }
    }

    const juncRgh = THREE.MathUtils.lerp(0.84, 0.16, w);
    const juncMet = THREE.MathUtils.lerp(0.05, 0.22, w);
    for (const mat of intersectionMatRefs.current) {
      if (mat) {
        mat.roughness = juncRgh;
        mat.metalness = juncMet;
      }
    }

    const plzRgh = THREE.MathUtils.lerp(0.74, 0.20, w);
    const plzMet = THREE.MathUtils.lerp(0.04, 0.18, w);
    for (const mat of plazaMatRefs.current) {
      if (mat) {
        mat.roughness = plzRgh;
        mat.metalness = plzMet;
      }
    }

    if (concreteMatRef.current) {
      concreteMatRef.current.roughness = THREE.MathUtils.lerp(0.86, 0.34, w);
      concreteMatRef.current.metalness = THREE.MathUtils.lerp(0.02, 0.12, w);
    }

    // Nighttime streetlight activation (smooth ramp across twilight sun altitude +5° -> -3°)
    const altDeg = telemetry.solar.altitudeDeg;
    const targetLamp = THREE.MathUtils.clamp((5 - altDeg) / 8, 0, 1);
    smoothLampGlowRef.current = THREE.MathUtils.lerp(
      smoothLampGlowRef.current,
      targetLamp,
      1 - Math.exp(-dt * 2.5),
    );
    if (lampHeadMatRef.current) {
      lampHeadMatRef.current.emissiveIntensity = 0.06 + smoothLampGlowRef.current * 2.7;
    }
  });

  const handleGroundClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta <= 4) {
      selectEntity(null);
    }
  };

  const { boundary, roads, mainIntersection, entrances } = PARK_LAYOUT;
  const [ix, , iz] = mainIntersection;
  const [southGateX, , southGateZ] = entrances.southMain;
  const [chargeGateX, , chargeGateZ] = entrances.chargingSecondary;

  return (
    <group name="park-environment">
      {/* 1. 外围现代城市基底大地面 */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.14, 0]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[620, 620]} />
        <meshStandardMaterial color="#cfd7d2" roughness={0.95} metalness={0.0} />
      </mesh>

      {/* 2. 园区红线硬化总平地坪（-34..34, -78..78） */}
      <mesh
        position={[0, -0.04, 0]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <boxGeometry args={[boundary.width, 0.12, boundary.depth]} />
        <meshStandardMaterial
          ref={concreteMatRef}
          map={textures.concreteMap}
          roughnessMap={textures.concreteRgh}
          color="#e4e9ef"
          roughness={0.86}
          metalness={0.02}
        />
      </mesh>

      {/* 园区红线精致石材路缘石外框 */}
      <mesh position={[0, 0.03, boundary.maxZ + 0.25]} receiveShadow>
        <boxGeometry args={[boundary.width + 0.6, 0.12, 0.5]} />
        <meshStandardMaterial color="#b4bec9" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.03, boundary.minZ - 0.25]} receiveShadow>
        <boxGeometry args={[boundary.width + 0.6, 0.12, 0.5]} />
        <meshStandardMaterial color="#b4bec9" roughness={0.8} />
      </mesh>
      <mesh position={[boundary.minX - 0.25, 0.03, 0]} receiveShadow>
        <boxGeometry args={[0.5, 0.12, boundary.depth + 0.6]} />
        <meshStandardMaterial color="#b4bec9" roughness={0.8} />
      </mesh>

      {/* 3. 现代花岗岩广场地砖区域：1# 西南门户广场 & 2# 光储充广场 */}
      {/* 1# 西南门户广场（1#楼东侧与园内东主路间，严丝合缝） */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[21.2, 0.026, 61.5]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[15.4, 29.0]} />
        <meshStandardMaterial
          ref={(el) => {
            plazaMatRefs.current[0] = el;
          }}
          map={textures.plazaMap}
          roughnessMap={textures.plazaRgh}
          color="#edf1f5"
          roughness={0.74}
          metalness={0.04}
        />
      </mesh>

      {/* 1# 楼南侧前庭迎宾石材广场 */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[-6, 0.025, 74.8]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[42, 5.2]} />
        <meshStandardMaterial
          ref={(el) => {
            plazaMatRefs.current[1] = el;
          }}
          map={textures.plazaMap}
          roughnessMap={textures.plazaRgh}
          color="#e8edf2"
          roughness={0.74}
          metalness={0.04}
        />
      </mesh>

      {/* 2# 光储充一体化广场石材铺装区 */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[19.7, 0.024, 6]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[18.6, 25.4]} />
        <meshStandardMaterial
          ref={(el) => {
            plazaMatRefs.current[2] = el;
          }}
          map={textures.plazaMap}
          roughnessMap={textures.plazaRgh}
          color="#e3e8ee"
          roughness={0.74}
          metalness={0.04}
        />
      </mesh>

      {/* 园区精致绿化草坪岛 */}
      {[
        { pos: [-11, 0.035, 55.2] as [number, number, number], size: [22, 0.05, 7.2] as [number, number, number] },
        { pos: [21, 0.035, 24.0] as [number, number, number], size: [15.5, 0.05, 4.2] as [number, number, number] },
        { pos: [19.5, 0.035, -55.2] as [number, number, number], size: [13.5, 0.05, 7.6] as [number, number, number] },
        { pos: [21.5, 0.035, 68.2] as [number, number, number], size: [11.0, 0.05, 3.2] as [number, number, number] },
        { pos: [-35.6, 0.02, 0] as [number, number, number], size: [3.2, 0.06, 152] as [number, number, number] },
      ].map((lawn, idx) => (
        <mesh key={`lawn-${idx}`} position={lawn.pos} receiveShadow>
          <boxGeometry args={lawn.size} />
          <meshStandardMaterial color="#6e9968" roughness={0.92} metalness={0.0} />
        </mesh>
      ))}

      {/* 4. 三面市政主干道（四车道柏油 + 斑马线） */}
      {/* 4A. 西南主干道：园区大道 (z = +88, 宽 18m) */}
      <mesh
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
        position={[14, 0.022, roads.southwest.z]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[roads.southwest.width, 260]} />
        <meshStandardMaterial
          ref={(el) => {
            asphaltMatRefs.current[0] = el;
          }}
          map={textures.road4HorizMap}
          roughnessMap={textures.road4HorizRgh}
          color="#d8dee6"
          roughness={0.84}
          metalness={0.04}
        />
      </mesh>
      {/* 西南主路人行道镶边 */}
      <mesh position={[14, 0.045, roads.southwest.z - roads.southwest.width * 0.5 - 1.1]} receiveShadow>
        <boxGeometry args={[260, 0.09, 2.2]} />
        <meshStandardMaterial color="#c9d1da" roughness={0.85} />
      </mesh>
      <mesh position={[14, 0.045, roads.southwest.z + roads.southwest.width * 0.5 + 1.1]} receiveShadow>
        <boxGeometry args={[260, 0.09, 2.2]} />
        <meshStandardMaterial color="#c9d1da" roughness={0.85} />
      </mesh>

      {/* 4B. 东南主干道：兴园路 (x = +44, 宽 16m) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[roads.southeast.x, 0.024, 0]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[roads.southeast.width, 280]} />
        <meshStandardMaterial
          ref={(el) => {
            asphaltMatRefs.current[1] = el;
          }}
          map={textures.road4Map}
          roughnessMap={textures.road4Rgh}
          color="#d8dee6"
          roughness={0.84}
          metalness={0.04}
        />
      </mesh>
      {/* 东南主路东侧人行道 */}
      <mesh position={[roads.southeast.x + roads.southeast.width * 0.5 + 1.2, 0.045, 0]} receiveShadow>
        <boxGeometry args={[2.4, 0.09, 280]} />
        <meshStandardMaterial color="#c9d1da" roughness={0.85} />
      </mesh>

      {/* 4C. 东北主干道：科创北路 (z = -88, 宽 16m) */}
      <mesh
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
        position={[14, 0.022, roads.northeast.z]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[roads.northeast.width, 260]} />
        <meshStandardMaterial
          ref={(el) => {
            asphaltMatRefs.current[2] = el;
          }}
          map={textures.road4HorizMap}
          roughnessMap={textures.road4HorizRgh}
          color="#d8dee6"
          roughness={0.84}
          metalness={0.04}
        />
      </mesh>
      <mesh position={[14, 0.045, roads.northeast.z - roads.northeast.width * 0.5 - 1.1]} receiveShadow>
        <boxGeometry args={[260, 0.09, 2.2]} />
        <meshStandardMaterial color="#c9d1da" roughness={0.85} />
      </mesh>

      {/* 4D. 两个市政十字路口净面柏油铺装（遮蔽交叉车道线） */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[ix, 0.032, iz]}
        receiveShadow
      >
        <planeGeometry args={[roads.southeast.width + 1.2, roads.southwest.width + 1.2]} />
        <meshStandardMaterial
          ref={(el) => {
            intersectionMatRefs.current[0] = el;
          }}
          color="#373e47"
          roughness={0.84}
          metalness={0.05}
        />
      </mesh>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[ix, 0.032, roads.northeast.z]}
        receiveShadow
      >
        <planeGeometry args={[roads.southeast.width + 1.2, roads.northeast.width + 1.2]} />
        <meshStandardMaterial
          ref={(el) => {
            intersectionMatRefs.current[1] = el;
          }}
          color="#373e47"
          roughness={0.84}
          metalness={0.05}
        />
      </mesh>

      {/* 4E. 主十字路口 (44, 0, 88) 四向白色人行斑马线与停止线 */}
      {/* 南北向横过兴园路斑马线 */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[ix, 0.04, iz - 11.4]}>
        <planeGeometry args={[14.2, 3.6]} />
        <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[ix, 0.04, iz + 11.4]}>
        <planeGeometry args={[14.2, 3.6]} />
        <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
      </mesh>
      {/* 东西向横过园区大道斑马线 */}
      <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[ix - 10.4, 0.04, iz]}>
        <planeGeometry args={[16.2, 3.6]} />
        <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[ix + 10.4, 0.04, iz]}>
        <planeGeometry args={[16.2, 3.6]} />
        <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
      </mesh>

      {/* 东北路口 (44, 0, -88) 斑马线 */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[ix, 0.04, roads.northeast.z + 10.4]}>
        <planeGeometry args={[14.2, 3.4]} />
        <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.9} roughness={0.7} depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[ix - 10.4, 0.04, roads.northeast.z]}>
        <planeGeometry args={[14.2, 3.4]} />
        <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.9} roughness={0.7} depthWrite={false} />
      </mesh>

      {/* 5. 园区内部双向沥青环路 */}
      {/* 东侧主纵通道 (x = 31.4, z ∈ [-56, 74]) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[31.4, 0.028, 9]} receiveShadow>
        <planeGeometry args={[4.8, 130]} />
        <meshStandardMaterial
          ref={(el) => {
            internalRoadMatRefs.current[0] = el;
          }}
          map={textures.road2VertMap}
          roughnessMap={textures.road2VertRgh}
          color="#dde3eb"
          roughness={0.82}
          metalness={0.04}
        />
      </mesh>
      {/* 西侧消防服务环道 (x = -31.5, z ∈ [-58, 74]) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-31.5, 0.028, 8]} receiveShadow>
        <planeGeometry args={[4.2, 132]} />
        <meshStandardMaterial
          ref={(el) => {
            internalRoadMatRefs.current[1] = el;
          }}
          map={textures.road2VertMap}
          roughnessMap={textures.road2VertRgh}
          color="#dde3eb"
          roughness={0.82}
          metalness={0.04}
        />
      </mesh>
      {/* 中部东西主景观车行道 (z = 30.0, 位于 3# 与 4# 之间) */}
      <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[0, 0.03, 30.0]} receiveShadow>
        <planeGeometry args={[5.2, 65.0]} />
        <meshStandardMaterial
          ref={(el) => {
            internalRoadMatRefs.current[2] = el;
          }}
          map={textures.road2HorizMap}
          roughnessMap={textures.road2HorizRgh}
          color="#dde3eb"
          roughness={0.82}
          metalness={0.04}
        />
      </mesh>
      {/* 南主入口衔接沥青引道 (x ∈ [31.4, 36.4], z = 54) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[34.0, 0.03, southGateZ]} receiveShadow>
        <planeGeometry args={[6.2, 8.2]} />
        <meshStandardMaterial
          ref={(el) => {
            internalRoadMatRefs.current[3] = el;
          }}
          color="#3c434d"
          roughness={0.82}
          metalness={0.04}
        />
      </mesh>
      {/* 光储充次入口直通沥青引道 (x ∈ [28.5, 36.5], z = 6) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[32.8, 0.031, chargeGateZ]} receiveShadow>
        <planeGeometry args={[8.4, 6.2]} />
        <meshStandardMaterial
          ref={(el) => {
            internalRoadMatRefs.current[4] = el;
          }}
          color="#3c434d"
          roughness={0.82}
          metalness={0.04}
        />
      </mesh>

      {/* 6. 园区入口道闸门亭（南主入口 [34, 0, 54] + 光储充次入口 [34, 0, 6]） */}
      <group position={[southGateX, 0, southGateZ]} name="south-main-gatehouse">
        {/* 现代悬浮钢结构门廊雨棚 */}
        <mesh position={[0, 4.4, 0]} castShadow receiveShadow>
          <boxGeometry args={[3.4, 0.42, 11.4]} />
          <meshStandardMaterial color="#eef2f6" roughness={0.38} metalness={0.25} />
        </mesh>
        {/* 门廊青蓝科技灯带 */}
        <mesh position={[1.72, 4.4, 0]}>
          <boxGeometry args={[0.06, 0.14, 10.8]} />
          <meshStandardMaterial color="#0ea5e9" emissive="#38bdf8" emissiveIntensity={0.8} />
        </mesh>
        {/* 门廊双侧钢立柱 */}
        <mesh position={[0, 2.15, -5.2]} castShadow>
          <boxGeometry args={[0.55, 4.3, 0.55]} />
          <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.5} />
        </mesh>
        <mesh position={[0, 2.15, 5.2]} castShadow>
          <boxGeometry args={[0.55, 4.3, 0.55]} />
          <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.5} />
        </mesh>
        {/* 现代化玻璃岗亭 */}
        <group position={[-0.2, 0, -3.5]}>
          <mesh position={[0, 1.45, 0]} castShadow receiveShadow>
            <boxGeometry args={[2.1, 2.9, 2.6]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.42} metalness={0.2} />
          </mesh>
          <mesh position={[0, 1.75, 0]}>
            <boxGeometry args={[2.16, 1.25, 2.66]} />
            <meshStandardMaterial color="#1e293b" roughness={0.18} metalness={0.45} />
          </mesh>
        </group>
        {/* 智能识别道闸机座与红白抬杆 */}
        <mesh position={[0.4, 0.55, -0.4]} castShadow>
          <boxGeometry args={[0.38, 1.1, 0.36]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0.4, 1.0, 1.5]} castShadow>
          <boxGeometry args={[0.08, 0.1, 3.6]} />
          <meshStandardMaterial color="#ef4444" roughness={0.4} />
        </mesh>
        {/* 第二通道常开抬起道闸 */}
        <mesh position={[0.4, 0.55, 4.2]} castShadow>
          <boxGeometry args={[0.38, 1.1, 0.36]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0.4, 2.4, 3.7]} rotation={[-1.15, 0, 0]} castShadow>
          <boxGeometry args={[0.08, 0.1, 3.4]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.4} />
        </mesh>
        {/* 园区南入口形象标识景墙 */}
        <group position={[0.2, 0, 8.2]}>
          <mesh position={[0, 1.6, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.6, 3.2, 3.8]} />
            <meshStandardMaterial color="#e6ebf0" roughness={0.5} />
          </mesh>
          <mesh position={[0.32, 2.2, 0]}>
            <boxGeometry args={[0.06, 0.22, 3.2]} />
            <meshStandardMaterial color="#10b981" emissive="#10b981" emissiveIntensity={0.65} />
          </mesh>
        </group>
      </group>

      {/* 光储充次入口智能车牌识别柱 (z = 6，保持通道完全净空供新能源车顺畅驶入) */}
      <group position={[chargeGateX, 0, chargeGateZ]} name="charging-secondary-entrance">
        <mesh position={[0, 0.85, -3.5]} castShadow>
          <boxGeometry args={[0.45, 1.7, 0.45]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0.24, 1.35, -3.5]}>
          <boxGeometry args={[0.06, 0.32, 0.32]} />
          <meshStandardMaterial color="#10b981" emissive="#10b981" emissiveIntensity={1.1} />
        </mesh>
        <mesh position={[0, 0.85, 3.5]} castShadow>
          <boxGeometry args={[0.45, 1.7, 0.45]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0.24, 1.35, 3.5]}>
          <boxGeometry args={[0.06, 0.32, 0.32]} />
          <meshStandardMaterial color="#0ea5e9" emissive="#38bdf8" emissiveIntensity={1.1} />
        </mesh>
      </group>

      {/* 7. InstancedMesh 批量写实绿化乔木（多层次树冠+树干，极低 Draw Call） */}
      <instancedMesh
        ref={trunkInstRef}
        args={[undefined, undefined, treePlacements.length]}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[0.16, 0.25, 2.7, 7]} />
        <meshStandardMaterial color="#6e5747" roughness={0.92} />
      </instancedMesh>
      <instancedMesh
        ref={foliageLowInstRef}
        args={[undefined, undefined, treePlacements.length]}
        castShadow
        receiveShadow
      >
        <icosahedronGeometry args={[1.3, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.86} metalness={0.0} />
      </instancedMesh>
      <instancedMesh
        ref={foliageTopInstRef}
        args={[undefined, undefined, treePlacements.length]}
        castShadow
      >
        <icosahedronGeometry args={[1.05, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.82} metalness={0.0} />
      </instancedMesh>

      {/* 8. InstancedMesh 批量现代路灯杆（入夜自动点亮柔和暖光灯头） */}
      <instancedMesh
        ref={poleInstRef}
        args={[undefined, undefined, streetLightPlacements.length]}
        castShadow
      >
        <cylinderGeometry args={[0.08, 0.14, 7.2, 7]} />
        <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.6} />
      </instancedMesh>
      <instancedMesh
        ref={armInstRef}
        args={[undefined, undefined, streetLightPlacements.length]}
      >
        <boxGeometry args={[0.12, 0.12, 1.75]} />
        <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.6} />
      </instancedMesh>
      <instancedMesh
        ref={lampInstRef}
        args={[undefined, undefined, streetLightPlacements.length]}
      >
        <boxGeometry args={[0.38, 0.12, 0.65]} />
        <meshStandardMaterial
          ref={lampHeadMatRef}
          color="#fff4db"
          emissive="#ffcf7d"
          emissiveIntensity={0.08}
          roughness={0.3}
        />
      </instancedMesh>

      {/* 9. InstancedMesh 园区外围低饱和现代灰衬托建筑体块（还原鸟瞰周边环境） */}
      <instancedMesh
        ref={contextBodyInstRef}
        args={[undefined, undefined, contextBuildings.length]}
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.88} metalness={0.05} />
      </instancedMesh>
      <instancedMesh
        ref={contextRoofInstRef}
        args={[undefined, undefined, contextBuildings.length]}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#aeb8c4" roughness={0.9} metalness={0.05} />
      </instancedMesh>
    </group>
  );
}

export default ParkEnvironment;
