import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { PARK_LAYOUT, STORAGE_STATION_CONFIG } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import { getStorageContainerTextures } from './textures';

const COLOR_PV_CHARGE = new THREE.Color('#f59e0b');
const COLOR_GRID_CHARGE = new THREE.Color('#38bdf8');
const COLOR_DISCHARGE = new THREE.Color('#10b981');
const COLOR_DR_DISCHARGE = new THREE.Color('#f97316');
const COLOR_STANDBY = new THREE.Color('#64748b');

export function GroundStorageStation() {
  const selectEntity = useParkStore((s) => s.selectEntity);
  const setHoveredEntity = useParkStore((s) => s.setHoveredEntity);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const isSelected = selectedEntityId === 'storage';
  const isHovered = useParkStore((s) => s.hoveredEntityId === 'storage');
  const cleanMode = useParkStore((s) => s.cleanMode);
  const showLabels = useParkStore((s) => s.showLabels);
  const storageTelemetry = useParkStore((s) => s.telemetry.storage);
  const isDaytime = useParkStore((s) => s.telemetry.solar.isDaytime);

  // Per-container dynamic SOC bar mesh & material refs (direct mutation in useFrame, zero setState)
  const socFillMeshRefs = useRef<(THREE.Mesh | null)[]>([]);
  const socFillMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const beaconMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const pcsBeaconMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const gridTieBeaconMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const highlightMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const smoothSocRefs = useRef<number[]>(
    STORAGE_STATION_CONFIG.containers.map(() => storageTelemetry.socPct / 100),
  );
  const tempColorRef = useRef<THREE.Color>(new THREE.Color('#10b981'));

  // Cached container PBR materials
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

  // Real-time glowing SOC bar height/color & breathing LED pulse in useFrame (zero setState)
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const t = state.clock.elapsedTime;
    const { telemetry } = useParkStore.getState();
    const st = telemetry.storage;

    // Determine target status color based on real-time operating mode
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

    st.containers.forEach((c, idx) => {
      const targetRatio = THREE.MathUtils.clamp(c.socPct / 100, 0.05, 1);
      smoothSocRefs.current[idx] = THREE.MathUtils.lerp(
        smoothSocRefs.current[idx] ?? targetRatio,
        targetRatio,
        1 - Math.exp(-dt * 4),
      );
      const ratio = smoothSocRefs.current[idx];

      // Update vertical SOC liquid-level bar scale & anchored bottom Y
      const fillMesh = socFillMeshRefs.current[idx];
      if (fillMesh) {
        const barMaxH = 1.48;
        fillMesh.scale.y = ratio;
        fillMesh.position.y = -barMaxH * 0.5 + barMaxH * ratio * 0.5;
      }

      const fillMat = socFillMatRefs.current[idx];
      if (fillMat) {
        fillMat.color.lerp(targetColor, 1 - Math.exp(-dt * 6));
        fillMat.emissive.lerp(targetColor, 1 - Math.exp(-dt * 6));
        fillMat.emissiveIntensity = isActiveFlow ? 1.45 + Math.sin(t * breathSpeed + idx * 0.6) * 0.35 : 0.75;
      }

      const beaconMat = beaconMatRefs.current[idx];
      if (beaconMat) {
        beaconMat.color.lerp(targetColor, 1 - Math.exp(-dt * 6));
        beaconMat.emissive.lerp(targetColor, 1 - Math.exp(-dt * 6));
        const wave = 0.5 + 0.5 * Math.sin(t * breathSpeed + idx * 0.55);
        beaconMat.emissiveIntensity = isActiveFlow ? 0.8 + wave * 2.0 : 0.35;
      }
    });

    if (pcsBeaconMatRef.current) {
      pcsBeaconMatRef.current.color.lerp(targetColor, 1 - Math.exp(-dt * 6));
      pcsBeaconMatRef.current.emissive.lerp(targetColor, 1 - Math.exp(-dt * 6));
      pcsBeaconMatRef.current.emissiveIntensity = isActiveFlow
        ? 1.1 + Math.sin(t * breathSpeed) * 0.6
        : 0.45;
    }

    if (gridTieBeaconMatRef.current) {
      const exporting = telemetry.gridPowerKw < -5;
      const importing = telemetry.gridPowerKw > 5;
      const tieColor = exporting ? COLOR_PV_CHARGE : importing ? COLOR_GRID_CHARGE : COLOR_STANDBY;
      gridTieBeaconMatRef.current.color.lerp(tieColor, 1 - Math.exp(-dt * 6));
      gridTieBeaconMatRef.current.emissive.lerp(tieColor, 1 - Math.exp(-dt * 6));
      gridTieBeaconMatRef.current.emissiveIntensity =
        exporting || importing ? 1.2 + Math.sin(t * 3.0) * 0.55 : 0.4;
    }

    if (highlightMatRef.current) {
      const targetOp = isSelected ? 0.9 : isHovered ? 0.58 : 0.0;
      highlightMatRef.current.opacity = THREE.MathUtils.lerp(
        highlightMatRef.current.opacity,
        targetOp,
        1 - Math.exp(-dt * 10),
      );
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
  const padW = STORAGE_STATION_CONFIG.width; // 16m
  const padD = STORAGE_STATION_CONFIG.depth; // 14m
  const padH = 0.28;
  const fenceH = 1.65;

  // 10kV external grid-tie substation positioned cleanly at gridTiePoint [27, 0, -23]
  // Slight +0.3m X / +0.9m Z micro-clearance so it sits cleanly between 2# (z<=-23) and Storage fence (z>=-21)
  const [gx, , gz] = PARK_LAYOUT.gridTiePoint;
  const gridSubstationPos: [number, number, number] = [gx + 0.35, 0, gz + 0.95];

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

  // Fence corner and perimeter post coordinates (local to storage center)
  const fencePosts = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = [];
    const hx = padW * 0.5 - 0.15;
    const hz = padD * 0.5 - 0.15;
    for (let x = -hx; x <= hx + 0.01; x += 2.6) {
      pts.push([x, -hz]);
      pts.push([x, hz]);
    }
    for (let z = -hz + 2.5; z <= hz - 2.4; z += 2.6) {
      pts.push([-hx, z]);
      // Leave east side central 3.2m opening for maintenance access gate
      if (Math.abs(z) > 1.7) {
        pts.push([hx, z]);
      }
    }
    return pts;
  }, [padW, padD]);

  return (
    <group name="ground-storage-station-root">
      {/* === 地上液冷储能站主体（2# 楼旁地面围栏设备区 [20, 0, -14]） === */}
      <group
        position={[sx, 0, sz]}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        {/* 1. 混凝土硬化抬高基座 + 安全黄黑警示边线 */}
        <mesh position={[0, padH * 0.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[padW, padH, padD]} />
          <meshStandardMaterial color="#cfd7e0" roughness={0.84} metalness={0.05} />
        </mesh>
        {/* 基座顶部浅灰防滑检修步道标线 */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, padH + 0.012, 0]} receiveShadow>
          <planeGeometry args={[padW - 1.2, 2.2]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.8} />
        </mesh>
        {/* 中央检修走廊双侧安全黄线 */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, padH + 0.016, -1.15]}>
          <planeGeometry args={[padW - 1.2, 0.12]} />
          <meshStandardMaterial color="#eab308" roughness={0.6} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, padH + 0.016, 1.15]}>
          <planeGeometry args={[padW - 1.2, 0.12]} />
          <meshStandardMaterial color="#eab308" roughness={0.6} />
        </mesh>

        {/* 悬停/选中高亮光框 */}
        <mesh position={[0, padH + 0.08, 0]}>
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

        {/* 2. 金属安全防护围栏（四周立柱 + 横杆 + 半透明网格面，东侧留检修门） */}
        <group position={[0, padH, 0]} name="storage-safety-fence">
          {fencePosts.map(([px, pz], idx) => (
            <mesh key={`fp-${idx}`} position={[px, fenceH * 0.5, pz]} castShadow>
              <boxGeometry args={[0.09, fenceH, 0.09]} />
              <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.65} />
            </mesh>
          ))}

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
          {[-4.25, 4.25].map((zMid, idx) => (
            <group key={`fence-e-${idx}`} position={[padW * 0.5 - 0.15, 0, zMid]}>
              <mesh position={[0, fenceH - 0.08, 0]}>
                <boxGeometry args={[0.07, 0.07, 5.2]} />
                <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.65} />
              </mesh>
              <mesh position={[0, fenceH * 0.5, 0]}>
                <boxGeometry args={[0.02, fenceH - 0.25, 5.1]} />
                <meshStandardMaterial color="#64748b" transparent opacity={0.22} roughness={0.5} />
              </mesh>
            </group>
          ))}
        </group>

        {/* 3. 6 台现代液冷磷酸铁锂储能一体集装箱 */}
        {STORAGE_STATION_CONFIG.containers.map((c, idx) => {
          const [lx, , lz] = c.localPosition;
          return (
            <group key={c.id} position={[lx, padH, lz]} name={`bess-${c.id}`}>
              {/* 集装箱主体 */}
              <mesh
                position={[0, c.height * 0.5, 0]}
                material={containerMaterials.boxMaterials}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[c.width, c.height, c.depth]} />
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

              {/* 正面 (+Z 朝向主视角) 实时发光 SOC 电量液位条与状态呼吸灯 */}
              <group position={[c.width * 0.34, c.height * 0.48, c.depth * 0.5 + 0.03]}>
                {/* 深色仪表面板凹槽 */}
                <mesh>
                  <boxGeometry args={[0.42, 1.66, 0.05]} />
                  <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.5} />
                </mesh>
                {/* 发光 SOC 液位柱（useFrame 直接驱动 scale.y 与 emissive 颜色） */}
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

              {/* 集装箱顶部前缘充放状态呼吸灯带 */}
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

        {/* 4. 1 座 PCS 变流升压一体舱（位于围栏内北侧） */}
        <group position={[0, padH, -5.6]} name="storage-pcs-cabin">
          <mesh position={[0, 1.25, 0]} castShadow receiveShadow>
            <boxGeometry args={[5.4, 2.5, 1.7]} />
            <meshStandardMaterial color="#e5ecf3" roughness={0.48} metalness={0.26} />
          </mesh>
          {/* PCS 顶帽与高压青蓝饰带 */}
          <mesh position={[0, 2.58, 0]} castShadow>
            <boxGeometry args={[5.65, 0.16, 1.9]} />
            <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.45} />
          </mesh>
          <mesh position={[0, 2.15, 0.87]}>
            <boxGeometry args={[4.8, 0.16, 0.04]} />
            <meshStandardMaterial color="#0ea5e9" roughness={0.35} />
          </mesh>
          {/* PCS 散热百叶 */}
          <mesh position={[-1.4, 1.15, 0.87]}>
            <boxGeometry args={[1.9, 1.2, 0.04]} />
            <meshStandardMaterial color="#1e293b" roughness={0.75} />
          </mesh>
          {/* PCS 实时运行呼吸灯条 */}
          <mesh position={[1.4, 1.65, 0.87]}>
            <boxGeometry args={[1.6, 0.14, 0.05]} />
            <meshStandardMaterial
              ref={pcsBeaconMatRef}
              color="#10b981"
              emissive="#10b981"
              emissiveIntensity={1.4}
            />
          </mesh>
        </group>

        {/* 5. 地上储能站极简悬浮微标（显示实时 SOC% 与充/放功率；选中实体时仅保留当前选中标签） */}
        {!cleanMode && showLabels && (selectedEntityId === null || isSelected) && (
          <Html position={[0, padH + 5.2, 0]} center zIndexRange={[10, 0]}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                selectEntity('storage');
              }}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-md backdrop-blur-md transition-all duration-200 select-none whitespace-nowrap ${
                isSelected
                  ? 'scale-105 border-emerald-400 bg-emerald-500/90 text-white shadow-emerald-500/30'
                  : isDaytime
                    ? `bg-white/85 text-slate-800 hover:bg-white ${modePillColor}`
                    : `bg-slate-900/85 text-slate-100 hover:bg-slate-800 ${modePillColor}`
              }`}
            >
              <span aria-hidden="true">🔋</span>
              <span>储能 {Math.round(storageTelemetry.socPct)}%</span>
              <span
                className={`text-[10px] font-medium ${
                  isSelected ? 'text-white/95' : modePillColor.split(' ')[0]
                }`}
              >
                · {powerLabel}
              </span>
            </button>
          </Html>
        )}
      </group>

      {/* === 6. 10kV 外部并网箱变（位于 gridTiePoint [27, 0, -23] 旁，作为市电能量流起点） === */}
      <group
        position={gridSubstationPos}
        name="grid-tie-10kv-substation"
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        {/* 混凝土小基座 */}
        <mesh position={[0, 0.14, 0]} receiveShadow>
          <boxGeometry args={[2.9, 0.28, 1.9]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.85} />
        </mesh>
        {/* 10kV 箱变主体 */}
        <mesh position={[0, 1.24, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.5, 1.95, 1.5]} />
          <meshStandardMaterial color="#cbd4dc" roughness={0.55} metalness={0.22} />
        </mesh>
        {/* 欧式箱变防雨坡顶 */}
        <mesh position={[0, 2.34, 0]} castShadow>
          <boxGeometry args={[2.8, 0.26, 1.8]} />
          <meshStandardMaterial color="#334155" roughness={0.5} metalness={0.4} />
        </mesh>
        {/* 10kV 高压安全警示条与散热格栅 */}
        <mesh position={[0, 1.82, 0.77]}>
          <boxGeometry args={[2.2, 0.12, 0.04]} />
          <meshStandardMaterial color="#f59e0b" roughness={0.4} />
        </mesh>
        <mesh position={[0, 1.05, 0.77]}>
          <boxGeometry args={[1.6, 0.95, 0.04]} />
          <meshStandardMaterial color="#1e293b" roughness={0.78} />
        </mesh>
        {/* 3 根高压瓷瓶套管 */}
        {[-0.65, 0, 0.65].map((bx, bi) => (
          <mesh key={`bushing-${bi}`} position={[bx, 2.75, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.1, 0.62, 8]} />
            <meshStandardMaterial color="#7c2d12" roughness={0.35} metalness={0.2} />
          </mesh>
        ))}
        {/* 并网联络实时状态灯 */}
        <mesh position={[0, 2.15, 0.78]}>
          <boxGeometry args={[0.9, 0.1, 0.05]} />
          <meshStandardMaterial
            ref={gridTieBeaconMatRef}
            color="#38bdf8"
            emissive="#38bdf8"
            emissiveIntensity={1.2}
          />
        </mesh>
      </group>
    </group>
  );
}

export default GroundStorageStation;
