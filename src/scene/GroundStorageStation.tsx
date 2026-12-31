import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { PCC_STATION_CONFIG, STORAGE_STATION_CONFIG } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import { getStorageContainerTextures } from './textures';

const COLOR_PV_CHARGE = new THREE.Color('#f59e0b');
const COLOR_GRID_CHARGE = new THREE.Color('#38bdf8');
const COLOR_DISCHARGE = new THREE.Color('#10b981');
const COLOR_DR_DISCHARGE = new THREE.Color('#f97316');
const COLOR_STANDBY = new THREE.Color('#64748b');
const COLOR_ALARM_RED = new THREE.Color('#ef4444');
const COLOR_HIGHLIGHT_CYAN = new THREE.Color('#2dd4bf');

/**
 * 园区液冷储能电站（1.5 MW / 3.0 MWh）+ 独立 10kV PCC 园区市电入口渲染组件
 *
 * - 严格消费 STORAGE_STATION_CONFIG.center / yawRad（28° 斜角朝向）渲染 6 台液冷舱与安全围栏；
 * - 围栏立柱全部使用 InstancedMesh 合批（极低 Draw Calls）；
 * - useFrame 直读 highlightedAsset 与 activeAlarms，支持单舱悬停高亮与温升告警高频红闪（零 setState）；
 * - 独立 10kV PCC 市电并网区按 PCC_STATION_CONFIG 迁至 2# 与 8# 间东南临路绿化带（安全围栏 + 高压进线门型构架 + 瓷瓶绝缘子 + 配电亭 + 悬浮微标）。
 */
export function GroundStorageStation() {
  const selectEntity = useParkStore((s) => s.selectEntity);
  const setHoveredEntity = useParkStore((s) => s.setHoveredEntity);
  const focusAsset = useParkStore((s) => s.focusAsset);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const isSelected = selectedEntityId === 'storage';
  const isHovered = useParkStore((s) => s.hoveredEntityId === 'storage');
  const cleanMode = useParkStore((s) => s.cleanMode);
  const showLabels = useParkStore((s) => s.showLabels);
  const storageTelemetry = useParkStore((s) => s.telemetry.storage);
  const gridPowerKw = useParkStore((s) => s.telemetry.gridPowerKw);
  const isNearDemandLimit = useParkStore((s) => s.telemetry.gridQuality.isNearDemandLimit);
  const hasStorageAlarm = useParkStore((s) =>
    s.activeAlarms.some((a) => a.status === 'active' && a.targetEntityId === 'storage'),
  );
  const isDaytime = useParkStore((s) => s.telemetry.solar.isDaytime);

  // Per-container dynamic SOC bar, beacon & highlight refs (direct mutation in useFrame, zero setState)
  const socFillMeshRefs = useRef<(THREE.Mesh | null)[]>([]);
  const socFillMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const beaconMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const containerHighlightMeshRefs = useRef<(THREE.Mesh | null)[]>([]);
  const containerHighlightMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const pcsBeaconMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const gridTieBeaconMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const highlightMeshRef = useRef<THREE.Mesh>(null);
  const highlightMatRef = useRef<THREE.MeshStandardMaterial>(null);

  // InstancedMesh refs for perimeter fence posts (storage + PCC)
  const storageFencePostInstRef = useRef<THREE.InstancedMesh>(null);
  const pccFencePostInstRef = useRef<THREE.InstancedMesh>(null);

  const smoothSocRefs = useRef<number[]>(
    STORAGE_STATION_CONFIG.containers.map(() => storageTelemetry.socPct / 100),
  );
  const tempColorRef = useRef<THREE.Color>(new THREE.Color('#10b981'));

  // Cached liquid-cooled container PBR materials
  const containerMaterials = useMemo(() => {
    const tex = getStorageContainerTextures();
    const sideMat = new THREE.MeshStandardMaterial({
      map: tex.sideMap,
      roughnessMap: tex.roughnessMap,
      roughness: 0.48,
      metalness: 0.28,
    });
    const frontMat = new THREE.MeshStandardMaterial({
      map: tex.frontMap,
      roughness: 0.48,
      metalness: 0.28,
    });
    const topMat = new THREE.MeshStandardMaterial({
      color: '#dce3ec',
      roughness: 0.56,
      metalness: 0.25,
    });
    return {
      // BoxGeometry material order: [+X, -X, +Y, -Y, +Z, -Z]
      boxMaterials: [frontMat, frontMat, topMat, topMat, sideMat, sideMat],
      disposables: [sideMat, frontMat, topMat],
    };
  }, []);

  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
      containerMaterials.disposables.forEach((m) => m.dispose());
    };
  }, [containerMaterials]);

  const padW = STORAGE_STATION_CONFIG.width; // 16m
  const padD = STORAGE_STATION_CONFIG.depth; // 16m
  const padH = 0.28;
  const fenceH = 1.65;

  const pccW = PCC_STATION_CONFIG.width; // 8m
  const pccD = PCC_STATION_CONFIG.depth; // 7m
  const pccPadH = 0.26;
  const pccFenceH = 1.75;

  // Fence post coordinates for Storage Station (east gate opening 3.4m)
  const storageFencePosts = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = [];
    const hx = padW * 0.5 - 0.15;
    const hz = padD * 0.5 - 0.15;
    for (let x = -hx; x <= hx + 0.01; x += 2.6) {
      pts.push([x, -hz]);
      pts.push([x, hz]);
    }
    for (let z = -hz + 2.6; z <= hz - 2.4; z += 2.6) {
      pts.push([-hx, z]);
      if (Math.abs(z) > 1.8) {
        pts.push([hx, z]);
      }
    }
    return pts;
  }, [padW, padD]);

  // Fence post coordinates for Independent 10kV PCC Zone (south maintenance access gate)
  const pccFencePosts = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = [];
    const hx = pccW * 0.5 - 0.14;
    const hz = pccD * 0.5 - 0.14;
    for (let x = -hx; x <= hx + 0.01; x += 1.9) {
      pts.push([x, -hz]);
      if (Math.abs(x) > 1.15) {
        pts.push([x, hz]);
      }
    }
    for (let z = -hz + 1.8; z <= hz - 1.6; z += 1.8) {
      pts.push([-hx, z]);
      pts.push([hx, z]);
    }
    return pts;
  }, [pccW, pccD]);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    if (storageFencePostInstRef.current) {
      storageFencePosts.forEach(([px, pz], i) => {
        dummy.position.set(px, fenceH * 0.5, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        storageFencePostInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      storageFencePostInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (pccFencePostInstRef.current) {
      pccFencePosts.forEach(([px, pz], i) => {
        dummy.position.set(px, pccFenceH * 0.5, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pccFencePostInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      pccFencePostInstRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [storageFencePosts, pccFencePosts, fenceH, pccFenceH]);

  // Real-time SOC liquid bar, per-container highlight & high-frequency thermal fault red flash (zero setState)
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const t = state.clock.elapsedTime;
    const { telemetry, highlightedAsset, activeAlarms } = useParkStore.getState();
    const st = telemetry.storage;

    const targetColor = tempColorRef.current;
    if (st.mode === 'pv_surplus_charge') {
      targetColor.copy(COLOR_PV_CHARGE);
    } else if (st.mode === 'valley_charge') {
      targetColor.copy(COLOR_GRID_CHARGE);
    } else if (st.mode === 'vpp_dr_discharge') {
      targetColor.copy(COLOR_DR_DISCHARGE);
    } else if (st.mode === 'peak_discharge') {
      targetColor.copy(COLOR_DISCHARGE);
    } else {
      targetColor.copy(COLOR_STANDBY);
    }

    const isActiveFlow = Math.abs(st.powerKw) > 5;
    const breathSpeed = st.mode === 'vpp_dr_discharge' ? 5.2 : isActiveFlow ? 2.8 : 1.0;
    const fastFlash = 0.5 + 0.5 * Math.sin(t * 16.0);
    const slowPulse = 0.5 + 0.5 * Math.sin(t * 4.4);
    const lerpFast = 1 - Math.exp(-dt * 10);
    const colorLerp = 1 - Math.exp(-dt * 6);

    st.containers.forEach((c, idx) => {
      const targetRatio = THREE.MathUtils.clamp(c.socPct / 100, 0.05, 1);
      smoothSocRefs.current[idx] = THREE.MathUtils.lerp(
        smoothSocRefs.current[idx] ?? targetRatio,
        targetRatio,
        1 - Math.exp(-dt * 4),
      );
      const ratio = smoothSocRefs.current[idx];

      const isContainerHighlighted =
        highlightedAsset !== null &&
        'entityId' in highlightedAsset &&
        highlightedAsset.entityId === 'storage' &&
        highlightedAsset.kind === 'container' &&
        highlightedAsset.index === idx;

      const hasContainerAlarm =
        c.status === 'fault' ||
        activeAlarms.some(
          (a) =>
            a.status === 'active' &&
            a.assetTarget !== null &&
            'entityId' in a.assetTarget &&
            a.assetTarget.entityId === 'storage' &&
            a.assetTarget.kind === 'container' &&
            a.assetTarget.index === idx,
        );

      const fillMesh = socFillMeshRefs.current[idx];
      if (fillMesh) {
        const barMaxH = 1.48;
        fillMesh.scale.y = ratio;
        fillMesh.position.y = -barMaxH * 0.5 + barMaxH * ratio * 0.5;
      }

      const fillMat = socFillMatRefs.current[idx];
      if (fillMat) {
        if (hasContainerAlarm) {
          fillMat.color.copy(COLOR_ALARM_RED);
          fillMat.emissive.copy(COLOR_ALARM_RED);
          fillMat.emissiveIntensity = 1.2 + fastFlash * 2.4;
        } else {
          fillMat.color.lerp(targetColor, colorLerp);
          fillMat.emissive.lerp(targetColor, colorLerp);
          fillMat.emissiveIntensity = isActiveFlow
            ? 1.45 + Math.sin(t * breathSpeed + idx * 0.6) * 0.35
            : 0.75;
        }
      }

      const beaconMat = beaconMatRefs.current[idx];
      if (beaconMat) {
        if (hasContainerAlarm) {
          beaconMat.color.copy(COLOR_ALARM_RED);
          beaconMat.emissive.copy(COLOR_ALARM_RED);
          beaconMat.emissiveIntensity = 1.4 + fastFlash * 2.8;
        } else {
          beaconMat.color.lerp(targetColor, colorLerp);
          beaconMat.emissive.lerp(targetColor, colorLerp);
          const wave = 0.5 + 0.5 * Math.sin(t * breathSpeed + idx * 0.55);
          beaconMat.emissiveIntensity = isActiveFlow ? 0.8 + wave * 2.0 : 0.35;
        }
      }

      // Per-container hover highlight / thermal fault red pulsing shell
      const hlMesh = containerHighlightMeshRefs.current[idx];
      const hlMat = containerHighlightMatRefs.current[idx];
      if (hlMesh && hlMat) {
        const targetOp = hasContainerAlarm
          ? 0.25 + fastFlash * 0.45
          : isContainerHighlighted
            ? 0.28 + slowPulse * 0.3
            : 0;
        hlMat.opacity = THREE.MathUtils.lerp(hlMat.opacity, targetOp, lerpFast);
        if (hasContainerAlarm) {
          hlMat.color.copy(COLOR_ALARM_RED);
          hlMat.emissive.copy(COLOR_ALARM_RED);
          hlMat.emissiveIntensity = 1.2 + fastFlash * 1.8;
        } else if (isContainerHighlighted) {
          hlMat.color.copy(COLOR_HIGHLIGHT_CYAN);
          hlMat.emissive.copy(COLOR_HIGHLIGHT_CYAN);
          hlMat.emissiveIntensity = 1.1 + slowPulse * 0.9;
        }
        hlMesh.visible = hlMat.opacity > 0.015;
      }
    });

    if (pcsBeaconMatRef.current) {
      pcsBeaconMatRef.current.color.lerp(targetColor, colorLerp);
      pcsBeaconMatRef.current.emissive.lerp(targetColor, colorLerp);
      pcsBeaconMatRef.current.emissiveIntensity = isActiveFlow
        ? 1.1 + Math.sin(t * breathSpeed) * 0.6
        : 0.45;
    }

    if (gridTieBeaconMatRef.current) {
      const exporting = telemetry.gridPowerKw < -5;
      const importing = telemetry.gridPowerKw > 5;
      const nearLimit = telemetry.gridQuality.isNearDemandLimit;
      const tieColor = nearLimit
        ? COLOR_ALARM_RED
        : exporting
          ? COLOR_PV_CHARGE
          : importing
            ? COLOR_GRID_CHARGE
            : COLOR_STANDBY;
      gridTieBeaconMatRef.current.color.lerp(tieColor, colorLerp);
      gridTieBeaconMatRef.current.emissive.lerp(tieColor, colorLerp);
      gridTieBeaconMatRef.current.emissiveIntensity = nearLimit
        ? 1.5 + fastFlash * 2.0
        : exporting || importing
          ? 1.2 + Math.sin(t * 3.0) * 0.55
          : 0.45;
    }

    if (highlightMatRef.current) {
      const targetOp = isSelected ? 0.9 : isHovered ? 0.58 : 0.0;
      highlightMatRef.current.opacity = THREE.MathUtils.lerp(
        highlightMatRef.current.opacity,
        targetOp,
        lerpFast,
      );
      if (highlightMeshRef.current) {
        highlightMeshRef.current.visible = highlightMatRef.current.opacity > 0.015;
      }
    }
  });

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'pointer';
    setHoveredEntity('storage');
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'auto';
    if (useParkStore.getState().hoveredEntityId === 'storage') {
      setHoveredEntity(null);
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta <= 5) {
      selectEntity('storage');
    }
  };

  const [sx, , sz] = STORAGE_STATION_CONFIG.center;
  const [px, , pz] = PCC_STATION_CONFIG.worldPosition;

  const powerKw = storageTelemetry.powerKw;
  const isCharging = powerKw > 2;
  const isDischarging = powerKw < -2;
  const modePillColor =
    storageTelemetry.mode === 'pv_surplus_charge'
      ? 'text-amber-500 border-amber-400/70'
      : storageTelemetry.mode === 'valley_charge'
        ? 'text-sky-500 border-sky-400/70'
        : storageTelemetry.mode === 'vpp_dr_discharge'
          ? 'text-orange-500 border-orange-400/80'
          : isDischarging
            ? 'text-emerald-500 border-emerald-400/70'
            : 'text-slate-400 border-slate-400/50';

  const powerLabel = isCharging
    ? `充电 +${Math.round(powerKw)} kW`
    : isDischarging
      ? `放电 ${Math.round(Math.abs(powerKw))} kW`
      : '待机 0 kW';

  const pccFlowLabel =
    gridPowerKw > 5
      ? `购电 ${Math.round(gridPowerKw)} kW`
      : gridPowerKw < -5
        ? `上网 ${Math.round(Math.abs(gridPowerKw))} kW`
        : '零交换';

  return (
    <group name="liquid-cooled-storage-and-pcc-root">
      {/* === 1. 园区液冷储能电站（28° 斜角对齐，6 台 500kWh 液冷舱 + PCS 一体舱） === */}
      <group
        position={[sx, 0, sz]}
        rotation={[0, STORAGE_STATION_CONFIG.yawRad, 0]}
        name="liquid-cooled-storage-station"
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        {/* 混凝土硬化抬高基座 */}
        <mesh position={[0, padH * 0.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[padW, padH, padD]} />
          <meshStandardMaterial color="#cfd7e0" roughness={0.84} metalness={0.05} />
        </mesh>
        {/* 中央防滑检修走廊与双侧黄色安全警示线 */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, padH + 0.012, 0]} receiveShadow>
          <planeGeometry args={[padW - 1.2, 2.4]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.8} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, padH + 0.016, -1.25]}>
          <planeGeometry args={[padW - 1.2, 0.12]} />
          <meshStandardMaterial color="#eab308" roughness={0.6} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, padH + 0.016, 1.25]}>
          <planeGeometry args={[padW - 1.2, 0.12]} />
          <meshStandardMaterial color="#eab308" roughness={0.6} />
        </mesh>

        {/* 场站悬停/选中高亮光框（平时隐藏，0 Draw Call） */}
        <mesh ref={highlightMeshRef} position={[0, padH + 0.08, 0]} visible={false}>
          <boxGeometry args={[padW + 0.5, 0.14, padD + 0.5]} />
          <meshStandardMaterial
            ref={highlightMatRef}
            color="#10b981"
            emissive="#10b981"
            emissiveIntensity={1.4}
            transparent
            opacity={0}
            depthWrite={false}
          />
        </mesh>

        {/* 金属安全防护围栏（立柱合批 InstancedMesh，东侧留 3.4m 检修门） */}
        <group position={[0, padH, 0]} name="storage-safety-fence">
          <instancedMesh
            ref={storageFencePostInstRef}
            args={[undefined, undefined, storageFencePosts.length]}
            castShadow
          >
            <boxGeometry args={[0.09, fenceH, 0.09]} />
            <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.65} />
          </instancedMesh>

          {/* 北/南两侧横杆与半透明安全网 */}
          {[-1, 1].map((sign) => (
            <group key={`fence-ns-${sign}`} position={[0, 0, sign * (padD * 0.5 - 0.15)]}>
              <mesh position={[0, fenceH - 0.08, 0]}>
                <boxGeometry args={[padW - 0.3, 0.07, 0.07]} />
                <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
              </mesh>
              <mesh position={[0, fenceH * 0.45, 0]}>
                <boxGeometry args={[padW - 0.3, 0.05, 0.05]} />
                <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
              </mesh>
              <mesh position={[0, fenceH * 0.5, 0]}>
                <boxGeometry args={[padW - 0.4, fenceH - 0.25, 0.02]} />
                <meshStandardMaterial
                  color="#64748b"
                  transparent
                  opacity={0.22}
                  roughness={0.5}
                  metalness={0.4}
                />
              </mesh>
            </group>
          ))}

          {/* 西侧完整围栏 */}
          <group position={[-(padW * 0.5 - 0.15), 0, 0]}>
            <mesh position={[0, fenceH - 0.08, 0]}>
              <boxGeometry args={[0.07, 0.07, padD - 0.3]} />
              <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
            </mesh>
            <mesh position={[0, fenceH * 0.5, 0]}>
              <boxGeometry args={[0.02, fenceH - 0.25, padD - 0.4]} />
              <meshStandardMaterial color="#64748b" transparent opacity={0.22} roughness={0.5} />
            </mesh>
          </group>

          {/* 东侧双段围栏（中央留出检修通道门） */}
          {[-4.85, 4.85].map((zMid, idx) => (
            <group key={`fence-e-${idx}`} position={[padW * 0.5 - 0.15, 0, zMid]}>
              <mesh position={[0, fenceH - 0.08, 0]}>
                <boxGeometry args={[0.07, 0.07, 5.9]} />
                <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
              </mesh>
              <mesh position={[0, fenceH * 0.5, 0]}>
                <boxGeometry args={[0.02, fenceH - 0.25, 5.8]} />
                <meshStandardMaterial color="#64748b" transparent opacity={0.22} roughness={0.5} />
              </mesh>
            </group>
          ))}
        </group>

        {/* 6 台现代液冷磷酸铁锂储能一体舱 */}
        {STORAGE_STATION_CONFIG.containers.map((c, idx) => {
          const [lx, , lz] = c.localPosition;
          return (
            <group
              key={c.id}
              position={[lx, padH, lz]}
              name={`bess-${c.id}`}
              onClick={(e) => {
                e.stopPropagation();
                if (e.delta <= 5) {
                  focusAsset({ entityId: 'storage', kind: 'container', index: idx });
                }
              }}
            >
              {/* 液冷舱主体 */}
              <mesh
                position={[0, c.height * 0.5, 0]}
                material={containerMaterials.boxMaterials}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[c.width, c.height, c.depth]} />
              </mesh>

              {/* 单舱悬停高亮 / 温升告警高频红闪外罩（平时隐藏，零开销） */}
              <mesh
                ref={(el) => {
                  containerHighlightMeshRefs.current[idx] = el;
                }}
                position={[0, c.height * 0.5 + 0.12, 0]}
                visible={false}
              >
                <boxGeometry args={[c.width + 0.26, c.height + 0.32, c.depth + 0.26]} />
                <meshStandardMaterial
                  ref={(el) => {
                    containerHighlightMatRefs.current[idx] = el;
                  }}
                  color="#2dd4bf"
                  emissive="#2dd4bf"
                  emissiveIntensity={1.4}
                  transparent
                  opacity={0}
                  depthWrite={false}
                />
              </mesh>

              {/* 顶部液冷换热散热机组（含双圆风口） */}
              <group position={[0, c.height, 0]}>
                <mesh position={[0, 0.24, 0]} castShadow>
                  <boxGeometry args={[c.width * 0.72, 0.48, c.depth * 0.72]} />
                  <meshStandardMaterial color="#e2e8f0" roughness={0.45} metalness={0.3} />
                </mesh>
                {[-0.65, 0.65].map((fx, fi) => (
                  <mesh key={`fan-${fi}`} position={[fx, 0.5, 0]}>
                    <cylinderGeometry args={[0.42, 0.42, 0.08, 12]} />
                    <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.5} />
                  </mesh>
                ))}
              </group>

              {/* 正面实时发光 SOC 电量液位条 */}
              <group position={[c.width * 0.34, c.height * 0.48, c.depth * 0.5 + 0.03]}>
                <mesh>
                  <boxGeometry args={[0.42, 1.66, 0.05]} />
                  <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.5} />
                </mesh>
                <mesh
                  ref={(el) => {
                    socFillMeshRefs.current[idx] = el;
                  }}
                  position={[0, 0, 0.035]}
                >
                  <boxGeometry args={[0.24, 1.48, 0.03]} />
                  <meshStandardMaterial
                    ref={(el) => {
                      socFillMatRefs.current[idx] = el;
                    }}
                    color="#10b981"
                    emissive="#10b981"
                    emissiveIntensity={1.4}
                    roughness={0.2}
                  />
                </mesh>
              </group>

              {/* 液冷舱顶部前缘状态呼吸灯带 */}
              <mesh position={[0, c.height - 0.14, c.depth * 0.5 + 0.03]}>
                <boxGeometry args={[c.width * 0.84, 0.11, 0.05]} />
                <meshStandardMaterial
                  ref={(el) => {
                    beaconMatRefs.current[idx] = el;
                  }}
                  color="#10b981"
                  emissive="#10b981"
                  emissiveIntensity={1.5}
                  roughness={0.2}
                />
              </mesh>
            </group>
          );
        })}

        {/* 1 座 PCS 变流升压一体舱（位于围栏内北侧，与北排液冷舱保留清晰检修间距） */}
        <group position={[0, padH, -6.2]} name="storage-pcs-cabin">
          <mesh position={[0, 1.25, 0]} castShadow receiveShadow>
            <boxGeometry args={[5.6, 2.5, 1.6]} />
            <meshStandardMaterial color="#e5ecf3" roughness={0.48} metalness={0.26} />
          </mesh>
          <mesh position={[0, 2.58, 0]} castShadow>
            <boxGeometry args={[5.85, 0.16, 1.8]} />
            <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.45} />
          </mesh>
          <mesh position={[0, 2.15, 0.82]}>
            <boxGeometry args={[5.0, 0.16, 0.04]} />
            <meshStandardMaterial color="#0ea5e9" roughness={0.35} />
          </mesh>
          <mesh position={[-1.4, 1.15, 0.82]}>
            <boxGeometry args={[1.9, 1.2, 0.04]} />
            <meshStandardMaterial color="#1e293b" roughness={0.75} />
          </mesh>
          <mesh position={[1.4, 1.65, 0.82]}>
            <boxGeometry args={[1.6, 0.14, 0.05]} />
            <meshStandardMaterial
              ref={pcsBeaconMatRef}
              color="#10b981"
              emissive="#10b981"
              emissiveIntensity={1.4}
            />
          </mesh>
        </group>

        {/* 园区液冷储能电站极简悬浮微标 */}
        {!cleanMode && showLabels && (selectedEntityId === null || isSelected) && (
          <Html position={[0, padH + 5.2, 0]} center zIndexRange={[10, 0]}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                selectEntity('storage');
              }}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-md backdrop-blur-md transition-all duration-200 select-none whitespace-nowrap ${
                hasStorageAlarm
                  ? 'border-red-500 bg-red-600/90 text-white shadow-red-500/40'
                  : isSelected
                    ? 'scale-105 border-emerald-400 bg-emerald-500/90 text-white shadow-emerald-500/30'
                    : isDaytime
                      ? `bg-white/85 text-slate-800 hover:bg-white ${modePillColor}`
                      : `bg-slate-900/85 text-slate-100 hover:bg-slate-800 ${modePillColor}`
              }`}
              title={`${STORAGE_STATION_CONFIG.name} · ${powerLabel}`}
            >
              <span aria-hidden="true">🔋</span>
              <span>液冷储能 {Math.round(storageTelemetry.socPct)}%</span>
              <span
                className={`text-[10px] font-medium ${
                  isSelected || hasStorageAlarm ? 'text-white/95' : modePillColor.split(' ')[0]
                }`}
              >
                · {powerLabel}
              </span>
              {hasStorageAlarm && (
                <span className="h-1.5 w-1.5 animate-ping rounded-full bg-white" title="液冷舱温升告警" />
              )}
            </button>
          </Html>
        )}
      </group>

      {/* === 2. 独立 10kV PCC 园区市电入口（迁至 2# 与 8# 间东南临路绿化带，四周净距 >= 13m） === */}
      <group
        position={[px, 0, pz]}
        rotation={[0, PCC_STATION_CONFIG.yawRad, 0]}
        name="independent-10kv-pcc-station"
      >
        {/* 1. 硬化抬高设备基座 + 四周黄色安全警示地坪线 */}
        <mesh position={[0, pccPadH * 0.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[pccW, pccPadH, pccD]} />
          <meshStandardMaterial color="#cfd7e0" roughness={0.84} metalness={0.05} />
        </mesh>
        {/* 四周高压警示黄线 */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, pccPadH + 0.014, pccD * 0.5 - 0.42]}>
          <planeGeometry args={[pccW - 0.7, 0.14]} />
          <meshStandardMaterial color="#eab308" roughness={0.55} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, pccPadH + 0.014, -(pccD * 0.5 - 0.42)]}>
          <planeGeometry args={[pccW - 0.7, 0.14]} />
          <meshStandardMaterial color="#eab308" roughness={0.55} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[pccW * 0.5 - 0.42, pccPadH + 0.014, 0]}>
          <planeGeometry args={[0.14, pccD - 0.7]} />
          <meshStandardMaterial color="#eab308" roughness={0.55} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-(pccW * 0.5 - 0.42), pccPadH + 0.014, 0]}>
          <planeGeometry args={[0.14, pccD - 0.7]} />
          <meshStandardMaterial color="#eab308" roughness={0.55} />
        </mesh>

        {/* 2. 独立高压安全防护围栏（立柱合批 InstancedMesh，南侧留 2.2m 检修门） */}
        <group position={[0, pccPadH, 0]} name="pcc-safety-fence">
          <instancedMesh
            ref={pccFencePostInstRef}
            args={[undefined, undefined, pccFencePosts.length]}
            castShadow
          >
            <boxGeometry args={[0.08, pccFenceH, 0.08]} />
            <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.65} />
          </instancedMesh>

          {/* 北侧完整围栏 */}
          <group position={[0, 0, -(pccD * 0.5 - 0.14)]}>
            <mesh position={[0, pccFenceH - 0.08, 0]}>
              <boxGeometry args={[pccW - 0.28, 0.07, 0.07]} />
              <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
            </mesh>
            <mesh position={[0, pccFenceH * 0.5, 0]}>
              <boxGeometry args={[pccW - 0.34, pccFenceH - 0.24, 0.02]} />
              <meshStandardMaterial color="#64748b" transparent opacity={0.24} roughness={0.5} />
            </mesh>
          </group>

          {/* 东/西两侧围栏 */}
          {[-1, 1].map((sign) => (
            <group key={`pcc-ew-${sign}`} position={[sign * (pccW * 0.5 - 0.14), 0, 0]}>
              <mesh position={[0, pccFenceH - 0.08, 0]}>
                <boxGeometry args={[0.07, 0.07, pccD - 0.28]} />
                <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
              </mesh>
              <mesh position={[0, pccFenceH * 0.5, 0]}>
                <boxGeometry args={[0.02, pccFenceH - 0.24, pccD - 0.34]} />
                <meshStandardMaterial color="#64748b" transparent opacity={0.24} roughness={0.5} />
              </mesh>
            </group>
          ))}

          {/* 南侧双段围栏（中间留 2.2m 检修门） */}
          {[-2.5, 2.5].map((xMid, idx) => (
            <group key={`pcc-s-${idx}`} position={[xMid, 0, pccD * 0.5 - 0.14]}>
              <mesh position={[0, pccFenceH - 0.08, 0]}>
                <boxGeometry args={[2.7, 0.07, 0.07]} />
                <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
              </mesh>
              <mesh position={[0, pccFenceH * 0.5, 0]}>
                <boxGeometry args={[2.6, pccFenceH - 0.24, 0.02]} />
                <meshStandardMaterial color="#64748b" transparent opacity={0.24} roughness={0.5} />
              </mesh>
            </group>
          ))}
        </group>

        {/* 3. 高压 10kV 进线门型构架 + 瓷瓶绝缘子串（位于场站东侧临市政主路） */}
        <group position={[2.25, pccPadH, 0]} name="pcc-hv-gantry">
          {/* 双侧镀锌钢门型立柱 */}
          <mesh position={[0, 2.2, -1.9]} castShadow>
            <boxGeometry args={[0.24, 4.4, 0.24]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.68} />
          </mesh>
          <mesh position={[0, 2.2, 1.9]} castShadow>
            <boxGeometry args={[0.24, 4.4, 0.24]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.42} metalness={0.68} />
          </mesh>
          {/* 顶部 H 型钢横梁 */}
          <mesh position={[0, 4.25, 0]} castShadow>
            <boxGeometry args={[0.28, 0.24, 4.2]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.4} metalness={0.68} />
          </mesh>
          {/* A/B/C 三相高压棕色瓷瓶绝缘子 + 水平汇流母线引入配电亭 */}
          {[-1.15, 0, 1.15].map((zOff, idx) => (
            <group key={`insulator-${idx}`} position={[0, 0, zOff]}>
              {/* 悬垂瓷瓶绝缘子串 */}
              <mesh position={[0, 3.82, 0]} castShadow>
                <cylinderGeometry args={[0.11, 0.13, 0.62, 10]} />
                <meshStandardMaterial color="#7c2d12" roughness={0.32} metalness={0.22} />
              </mesh>
              <mesh position={[0, 3.82, 0]}>
                <cylinderGeometry args={[0.17, 0.17, 0.12, 10]} />
                <meshStandardMaterial color="#9a3412" roughness={0.3} metalness={0.2} />
              </mesh>
              {/* 水平高压铜铝母线引入 10kV 配电亭 */}
              <mesh position={[-1.45, 3.45, 0]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.032, 0.032, 2.9, 6]} />
                <meshStandardMaterial color="#d97706" roughness={0.35} metalness={0.78} />
              </mesh>
            </group>
          ))}
        </group>

        {/* 4. 独立 10kV 配电亭 / 4000kVA 欧式主变开关站（位于场站西侧） */}
        <group position={[-1.1, pccPadH, 0]} name="pcc-10kv-switchgear-kiosk">
          {/* 配电亭主体 */}
          <mesh position={[0, 1.25, 0]} castShadow receiveShadow>
            <boxGeometry args={[3.4, 2.5, 4.2]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.5} metalness={0.22} />
          </mesh>
          {/* 深灰防雨挑檐坡顶 */}
          <mesh position={[0, 2.62, 0]} castShadow>
            <boxGeometry args={[3.8, 0.28, 4.6]} />
            <meshStandardMaterial color="#334155" roughness={0.48} metalness={0.42} />
          </mesh>
          {/* 高压黄色安全警示带 */}
          <mesh position={[0, 2.08, 2.12]}>
            <boxGeometry args={[3.1, 0.15, 0.04]} />
            <meshStandardMaterial color="#f59e0b" roughness={0.4} />
          </mesh>
          <mesh position={[1.72, 2.08, 0]}>
            <boxGeometry args={[0.04, 0.15, 3.8]} />
            <meshStandardMaterial color="#f59e0b" roughness={0.4} />
          </mesh>
          {/* 散热百叶面板 */}
          <mesh position={[0, 1.1, 2.12]}>
            <boxGeometry args={[2.2, 1.15, 0.04]} />
            <meshStandardMaterial color="#1e293b" roughness={0.78} />
          </mesh>
          {/* 3 根箱变高压进线套管（承接门型构架母线） */}
          {[-1.15, 0, 1.15].map((zOff, idx) => (
            <mesh key={`kiosk-bushing-${idx}`} position={[0.9, 3.08, zOff]} castShadow>
              <cylinderGeometry args={[0.075, 0.105, 0.72, 8]} />
              <meshStandardMaterial color="#7c2d12" roughness={0.34} metalness={0.2} />
            </mesh>
          ))}
          {/* 10kV 并网联络实时状态呼吸灯带 */}
          <mesh position={[0, 2.34, 2.13]}>
            <boxGeometry args={[1.6, 0.12, 0.05]} />
            <meshStandardMaterial
              ref={gridTieBeaconMatRef}
              color="#38bdf8"
              emissive="#38bdf8"
              emissiveIntensity={1.2}
            />
          </mesh>
        </group>

        {/* 5. 独立 10kV 园区市电入口精致悬浮微标（微偏东北，全景视角与 2# 屋顶标牌完全错开） */}
        {!cleanMode && showLabels && selectedEntityId === null && (
          <Html position={[1.4, pccPadH + 6.4, -3.4]} center zIndexRange={[10, 0]}>
            <div
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold shadow-md backdrop-blur-md select-none whitespace-nowrap ${
                isNearDemandLimit
                  ? 'border-red-500 bg-red-600/90 text-white shadow-red-500/30'
                  : isDaytime
                    ? 'border-sky-400/75 bg-white/90 text-slate-800'
                    : 'border-sky-400/75 bg-slate-900/90 text-slate-100'
              }`}
              title={`${PCC_STATION_CONFIG.name} · 4000 kVA 主变 · ${pccFlowLabel}`}
            >
              <span>⚡ 10kV 园区市电入口</span>
              <span
                className={`text-[10px] font-medium ${
                  isNearDemandLimit
                    ? 'text-white'
                    : gridPowerKw < -5
                      ? 'text-amber-500'
                      : 'text-sky-500'
                }`}
              >
                · {pccFlowLabel}
              </span>
            </div>
          </Html>
        )}
      </group>
    </group>
  );
}

export default GroundStorageStation;
