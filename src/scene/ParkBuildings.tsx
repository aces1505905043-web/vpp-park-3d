import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { BUILDING_CONFIGS } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { BuildingConfig, BuildingId } from '../types/vpp';
import {
  cloneTextureWithRepeat,
  createTiledSolarTextures,
  getIndustrialFacadeTextures,
  getOfficeFacadeTextures,
  type FacadeTextureSet,
  type PbrTextureSet,
} from './textures';

/**
 * 园区 1#～8# 建筑群渲染组件。
 *
 * 【未来高精度 .glb 精模无缝替换预留说明】
 * 当前每栋楼均按 `BUILDING_CONFIGS` 中唯一 `id` (`b1`..`b8`) 独立封装为 `<SingleBuilding>`：
 * 后续若导入真实 BIM / 倾斜摄影 `.glb` 精模（如 `/models/b1.glb`），
 * 只需在 `<SingleBuilding>` 内部将几何体组替换为 `useGLTF(`/models/${config.id}.glb`)` 节点，
 * 保留外层的事件交互、屋顶微标签与遥测联动即可零改造升级。
 */

const SOLAR_TILT_RAD = (5 * Math.PI) / 180; // 5° 向南倾角

interface SolarCanopyBlock {
  x: number;
  z: number;
  w: number;
  d: number;
}

interface BuildingFootprintAdjustment {
  renderWidth: number;
  renderDepth: number;
  offsetZ: number;
}

/**
 * 细微建筑退界校准（严格保留 parkConfig 原始中心参考，仅消解 7#/8# 紧邻间隙与 8# 北侧路缘退让）
 */
function getFootprintAdjustment(b: BuildingConfig): BuildingFootprintAdjustment {
  if (b.id === 'b7') {
    return { renderWidth: b.width, renderDepth: 17.6, offsetZ: 0.6 };
  }
  if (b.id === 'b8') {
    return { renderWidth: b.width, renderDepth: 17.4, offsetZ: -0.4 };
  }
  return { renderWidth: b.width, renderDepth: b.depth, offsetZ: 0 };
}

/**
 * 极简高性能屋顶光伏阳光棚分块方案（每栋仅 2～6 块大面片，全园合计 29 块，严格留出 ≥1.2m 检修通道）
 */
function getSolarCanopyBlocks(b: BuildingConfig, adj: BuildingFootprintAdjustment): SolarCanopyBlock[] {
  if (b.shape === 'l_corner') {
    // 1# L形综合楼：南翼 2 大块 + 东翼 1 大块 = 3 块
    return [
      { x: -10.5, z: 6.2, w: 13.8, d: 8.2 },
      { x: 6.0, z: 6.2, w: 13.6, d: 8.2 },
      { x: 13.0, z: -4.2, w: 8.6, d: 6.6 },
    ];
  }

  const w = adj.renderWidth;
  const d = adj.renderDepth;
  const marginX = 2.0; // 女儿墙+外圈检修道 ≥ 1.6m
  const marginZNorth = 3.6; // 北侧预留屋顶电梯机房与汇流检修通道，彻底避免穿插
  const marginZSouth = 1.6;
  const aisle = 1.4; // 中央主检修通道 ≥ 1.2m

  // 根据楼栋尺寸分配 2 / 4 / 6 块大面片
  let cols = 2;
  let rows = 2;
  if (b.id === 'b2') {
    cols = 1;
    rows = 2; // 窄长型运维楼：纵排 2 块
  } else if (b.id === 'b3') {
    cols = 2;
    rows = 1; // 科创实验楼：横排 2 块
  } else if (b.id === 'b8') {
    cols = 3;
    rows = 2; // 核心总装主厂房 54m 跨度：3×2 = 6 块
  }

  const usableW = w - marginX * 2 - aisle * (cols - 1);
  const usableD = d - marginZNorth - marginZSouth - aisle * (rows - 1);
  const bw = usableW / cols;
  const bd = usableD / rows;

  const blocks: SolarCanopyBlock[] = [];
  for (let r = 0; r < rows; r += 1) {
    const z = -d * 0.5 + marginZNorth + bd * 0.5 + r * (bd + aisle);
    for (let c = 0; c < cols; c += 1) {
      const x = -w * 0.5 + marginX + bw * 0.5 + c * (bw + aisle);
      blocks.push({ x, z: z + adj.offsetZ, w: bw, d: bd });
    }
  }
  return blocks;
}

const SOURCE_BADGE_STYLE = {
  pv: {
    icon: '☀️',
    label: '光伏',
    dotClass: 'bg-amber-400',
    ringClass: 'border-amber-400/70',
    textClass: 'text-amber-500',
  },
  storage: {
    icon: '🔋',
    label: '储能',
    dotClass: 'bg-emerald-400',
    ringClass: 'border-emerald-400/70',
    textClass: 'text-emerald-500',
  },
  grid: {
    icon: '⚡',
    label: '市电',
    dotClass: 'bg-sky-400',
    ringClass: 'border-sky-400/70',
    textClass: 'text-sky-500',
  },
} as const;

interface RooftopSolarArrayProps {
  blocks: SolarCanopyBlock[];
  roofY: number;
}

/** 极简大面片屋顶光伏阳光棚（自带 5° 倾角、铝背框与简洁金属立柱） */
function RooftopSolarArray({ blocks, roofY }: RooftopSolarArrayProps) {
  const blockTextures = useMemo<PbrTextureSet[]>(() => {
    return blocks.map((blk) => createTiledSolarTextures(blk.w, blk.d));
  }, [blocks]);

  useEffect(() => {
    return () => {
      blockTextures.forEach((t) => {
        t.map.dispose();
        t.roughnessMap.dispose();
      });
    };
  }, [blockTextures]);

  const elevation = 1.05;

  return (
    <group name="rooftop-solar-canopies">
      {blocks.map((blk, idx) => {
        const tex = blockTextures[idx];
        const colOffsetX = Math.max(1.2, blk.w * 0.42);
        const colOffsetZ = Math.max(1.0, blk.d * 0.38);
        return (
          <group key={`pv-blk-${idx}`} position={[blk.x, roofY + elevation, blk.z]}>
            {/* 5° 向南倾斜的高清单晶硅光伏大面片 + 金属背框 */}
            <group rotation={[SOLAR_TILT_RAD, 0, 0]}>
              {/* 顶部光伏电池片面 */}
              <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
                <planeGeometry args={[blk.w, blk.d]} />
                <meshStandardMaterial
                  map={tex.map}
                  roughnessMap={tex.roughnessMap}
                  color="#f0f6ff"
                  roughness={0.42}
                  metalness={0.35}
                />
              </mesh>
              {/* 铝合金边框托盘 */}
              <mesh position={[0, 0, 0]} castShadow>
                <boxGeometry args={[blk.w + 0.16, 0.09, blk.d + 0.16]} />
                <meshStandardMaterial color="#8c99a8" roughness={0.45} metalness={0.62} />
              </mesh>
            </group>

            {/* 4 根简洁镀锌钢立柱 */}
            {[
              [-colOffsetX, -colOffsetZ],
              [colOffsetX, -colOffsetZ],
              [-colOffsetX, colOffsetZ],
              [colOffsetX, colOffsetZ],
            ].map(([px, pz], ci) => (
              <mesh key={`col-${ci}`} position={[px, -elevation * 0.5, pz]}>
                <boxGeometry args={[0.14, elevation, 0.14]} />
                <meshStandardMaterial color="#64748b" roughness={0.5} metalness={0.65} />
              </mesh>
            ))}
          </group>
        );
      })}
    </group>
  );
}

interface SingleBuildingProps {
  config: BuildingConfig;
  facadeMaterialsRef: React.MutableRefObject<THREE.MeshStandardMaterial[]>;
}

function SingleBuilding({ config, facadeMaterialsRef }: SingleBuildingProps) {
  const selectEntity = useParkStore((s) => s.selectEntity);
  const setHoveredEntity = useParkStore((s) => s.setHoveredEntity);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const isSelected = selectedEntityId === config.id;
  const isHovered = useParkStore((s) => s.hoveredEntityId === config.id);
  const cleanMode = useParkStore((s) => s.cleanMode);
  const showLabels = useParkStore((s) => s.showLabels);
  const buildingTelemetry = useParkStore((s) =>
    s.telemetry.buildings.find((b) => b.id === config.id),
  );
  const isDaytime = useParkStore((s) => s.telemetry.solar.isDaytime);

  const highlightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const highlightMatSecondaryRef = useRef<THREE.MeshStandardMaterial>(null);

  const adj = useMemo(() => getFootprintAdjustment(config), [config]);
  const solarBlocks = useMemo(() => getSolarCanopyBlocks(config, adj), [config, adj]);

  const isOfficeStyle = config.category === 'office' || config.category === 'lab' || config.category === 'service';

  // Clone facade textures proportionally to building width & height
  const facadeSet = useMemo(() => {
    const base: FacadeTextureSet = isOfficeStyle
      ? getOfficeFacadeTextures()
      : getIndustrialFacadeTextures();

    const rxLong = Math.max(1, Math.round(adj.renderWidth / (isOfficeStyle ? 12 : 16)));
    const rxShort = Math.max(1, Math.round(adj.renderDepth / (isOfficeStyle ? 12 : 16)));
    const ry = Math.max(1, Math.round(config.height / (isOfficeStyle ? 12 : 14)));

    const longMap = cloneTextureWithRepeat(base.map, rxLong, ry);
    const longEmi = cloneTextureWithRepeat(base.emissiveMap, rxLong, ry);
    const longRgh = cloneTextureWithRepeat(base.roughnessMap, rxLong, ry);

    const shortMap = cloneTextureWithRepeat(base.map, rxShort, ry);
    const shortEmi = cloneTextureWithRepeat(base.emissiveMap, rxShort, ry);
    const shortRgh = cloneTextureWithRepeat(base.roughnessMap, rxShort, ry);

    const longMat = new THREE.MeshStandardMaterial({
      map: longMap,
      emissiveMap: longEmi,
      emissive: new THREE.Color('#ffdfa0'),
      emissiveIntensity: 0.0,
      roughnessMap: longRgh,
      roughness: isOfficeStyle ? 0.55 : 0.78,
      metalness: isOfficeStyle ? 0.25 : 0.08,
    });

    const shortMat = new THREE.MeshStandardMaterial({
      map: shortMap,
      emissiveMap: shortEmi,
      emissive: new THREE.Color('#ffdfa0'),
      emissiveIntensity: 0.0,
      roughnessMap: shortRgh,
      roughness: isOfficeStyle ? 0.55 : 0.78,
      metalness: isOfficeStyle ? 0.25 : 0.08,
    });

    const roofMat = new THREE.MeshStandardMaterial({
      color: '#cfd6df',
      roughness: 0.88,
      metalness: 0.04,
    });

    return {
      longMat,
      shortMat,
      roofMat,
      boxMaterials: [shortMat, shortMat, roofMat, roofMat, longMat, longMat],
      disposables: [longMap, longEmi, longRgh, shortMap, shortEmi, shortRgh, longMat, shortMat, roofMat],
    };
  }, [adj.renderWidth, adj.renderDepth, config.height, isOfficeStyle]);

  // Register facade materials with parent so one single useFrame drives all nighttime glow
  useEffect(() => {
    const arr = facadeMaterialsRef.current;
    arr.push(facadeSet.longMat, facadeSet.shortMat);
    return () => {
      const idx1 = arr.indexOf(facadeSet.longMat);
      if (idx1 !== -1) arr.splice(idx1, 1);
      const idx2 = arr.indexOf(facadeSet.shortMat);
      if (idx2 !== -1) arr.splice(idx2, 1);
      facadeSet.disposables.forEach((d) => d.dispose());
    };
  }, [facadeSet, facadeMaterialsRef]);

  // Smooth highlight ring opacity/emissive on hover/select (zero setState)
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const active = isSelected || isHovered;
    const targetOp = isSelected ? 0.92 : isHovered ? 0.62 : 0.0;
    const factor = 1 - Math.exp(-dt * 10);
    const pulse = active ? (isSelected ? 1.5 : 0.9) * (1.0 + Math.sin(state.clock.elapsedTime * 3.2) * 0.22) : 0;

    if (highlightMatRef.current) {
      highlightMatRef.current.opacity = THREE.MathUtils.lerp(highlightMatRef.current.opacity, targetOp, factor);
      if (active) highlightMatRef.current.emissiveIntensity = pulse;
    }
    if (highlightMatSecondaryRef.current) {
      highlightMatSecondaryRef.current.opacity = THREE.MathUtils.lerp(
        highlightMatSecondaryRef.current.opacity,
        targetOp,
        factor,
      );
      if (active) highlightMatSecondaryRef.current.emissiveIntensity = pulse;
    }
  });

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'pointer';
    setHoveredEntity(config.id as BuildingId);
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'auto';
    if (useParkStore.getState().hoveredEntityId === config.id) {
      setHoveredEntity(null);
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta <= 5) {
      selectEntity(config.id);
    }
  };

  const dominantSource = buildingTelemetry?.sourceMix.dominantSource ?? 'pv';
  const badge = SOURCE_BADGE_STYLE[dominantSource];
  const isPeakShaving = buildingTelemetry?.isPeakShaving ?? false;
  const [cx, , cz] = config.center;
  const h = config.height;
  const rw = adj.renderWidth;
  const rd = adj.renderDepth;
  const oz = adj.offsetZ;

  // 1# 标志性西南转角 L 形/折角现代玻璃幕墙综合楼
  const renderLCornerBuilding = () => {
    const southW = 38;
    const southD = 12;
    const eastW = 12;
    const eastD = 9.5;
    const parapetH = 0.65;

    return (
      <group>
        {/* 主南翼（沿园区大道展开） */}
        <mesh
          position={[0, h * 0.5, 6]}
          material={facadeSet.boxMaterials}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[southW, h, southD]} />
        </mesh>

        {/* 东翼折角翼楼（面向门户广场与主入口） */}
        <mesh
          position={[13, h * 0.5, -4.75]}
          material={facadeSet.boxMaterials}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[eastW, h, eastD]} />
        </mesh>

        {/* 标志性东南转角折面玻璃中庭挑檐 */}
        <mesh
          position={[19.2, h * 0.5 + 0.35, 11.4]}
          rotation={[0, Math.PI / 4, 0]}
          castShadow
        >
          <boxGeometry args={[4.4, h + 0.7, 1.2]} />
          <meshStandardMaterial color="#e8eef4" roughness={0.35} metalness={0.32} />
        </mesh>

        {/* 1F 门户大堂玻璃幕墙入口雨棚（朝东面向 1# 门户广场） */}
        <mesh position={[19.9, 4.2, 5.2]} castShadow>
          <boxGeometry args={[2.2, 0.32, 9.2]} />
          <meshStandardMaterial color="#f1f5f9" roughness={0.32} metalness={0.38} />
        </mesh>
        <mesh position={[19.2, 2.0, 5.2]}>
          <boxGeometry args={[0.5, 4.0, 8.2]} />
          <meshStandardMaterial color="#1e293b" roughness={0.14} metalness={0.45} />
        </mesh>

        {/* 屋顶白色铝板悬挑冠檐与女儿墙 */}
        <mesh position={[0, h + parapetH * 0.5, 11.8]} castShadow>
          <boxGeometry args={[southW + 0.6, parapetH, 0.45]} />
          <meshStandardMaterial color="#eef2f6" roughness={0.42} metalness={0.22} />
        </mesh>
        <mesh position={[-18.8, h + parapetH * 0.5, 6]} castShadow>
          <boxGeometry args={[0.45, parapetH, southD + 0.4]} />
          <meshStandardMaterial color="#eef2f6" roughness={0.42} metalness={0.22} />
        </mesh>
        <mesh position={[18.8, h + parapetH * 0.5, 1.25]} castShadow>
          <boxGeometry args={[0.45, parapetH, southD + eastD + 0.4]} />
          <meshStandardMaterial color="#eef2f6" roughness={0.42} metalness={0.22} />
        </mesh>
        <mesh position={[13, h + parapetH * 0.5, -9.35]} castShadow>
          <boxGeometry args={[eastW + 0.4, parapetH, 0.45]} />
          <meshStandardMaterial color="#eef2f6" roughness={0.42} metalness={0.22} />
        </mesh>

        {/* 屋顶电梯核心筒与空调机房（位于东南转角设备平台，完全避让 3 块光伏阳光棚） */}
        <mesh position={[16.0, h + 1.35, 5.5]} castShadow receiveShadow>
          <boxGeometry args={[3.8, 2.7, 3.6]} />
          <meshStandardMaterial color="#dce3ec" roughness={0.62} />
        </mesh>
        <mesh position={[16.0, h + 2.78, 5.5]}>
          <boxGeometry args={[4.0, 0.18, 3.8]} />
          <meshStandardMaterial color="#475569" roughness={0.5} />
        </mesh>

        {/* 悬停/选中柔和轮廓高亮框（南翼 + 东翼完整 L 形青蓝流光边） */}
        <mesh position={[0, h + parapetH + 0.15, 6]}>
          <boxGeometry args={[southW + 0.9, 0.28, southD + 0.9]} />
          <meshStandardMaterial
            ref={highlightMatRef}
            color="#38bdf8"
            emissive="#38bdf8"
            emissiveIntensity={1.2}
            transparent
            opacity={0}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[13, h + parapetH + 0.15, -4.75]}>
          <boxGeometry args={[eastW + 0.9, 0.28, eastD + 0.9]} />
          <meshStandardMaterial
            ref={highlightMatSecondaryRef}
            color="#38bdf8"
            emissive="#38bdf8"
            emissiveIntensity={1.2}
            transparent
            opacity={0}
            depthWrite={false}
          />
        </mesh>
      </group>
    );
  };

  // 2#～8# 现代灰白框架 + 深灰大窗工业/研发建筑
  const renderBoxBuilding = () => {
    const parapetH = 0.65;
    const wallT = 0.42;

    return (
      <group position={[0, 0, oz]}>
        {/* 建筑主体 */}
        <mesh
          position={[0, h * 0.5, 0]}
          material={facadeSet.boxMaterials}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[rw, h, rd]} />
        </mesh>

        {/* 四周屋顶女儿墙边框（赋予真实建筑立体轮廓） */}
        <mesh position={[0, h + parapetH * 0.5, rd * 0.5 - wallT * 0.5]} castShadow>
          <boxGeometry args={[rw + 0.2, parapetH, wallT]} />
          <meshStandardMaterial color="#e5eaf0" roughness={0.55} />
        </mesh>
        <mesh position={[0, h + parapetH * 0.5, -rd * 0.5 + wallT * 0.5]} castShadow>
          <boxGeometry args={[rw + 0.2, parapetH, wallT]} />
          <meshStandardMaterial color="#e5eaf0" roughness={0.55} />
        </mesh>
        <mesh position={[-rw * 0.5 + wallT * 0.5, h + parapetH * 0.5, 0]} castShadow>
          <boxGeometry args={[wallT, parapetH, rd]} />
          <meshStandardMaterial color="#e5eaf0" roughness={0.55} />
        </mesh>
        <mesh position={[rw * 0.5 - wallT * 0.5, h + parapetH * 0.5, 0]} castShadow>
          <boxGeometry args={[wallT, parapetH, rd]} />
          <meshStandardMaterial color="#e5eaf0" roughness={0.55} />
        </mesh>

        {/* 女儿墙顶部深灰金属压顶条 */}
        <mesh position={[0, h + parapetH + 0.06, rd * 0.5 - wallT * 0.5]}>
          <boxGeometry args={[rw + 0.28, 0.12, wallT + 0.08]} />
          <meshStandardMaterial color="#475569" roughness={0.48} metalness={0.45} />
        </mesh>

        {/* 屋顶电梯机房/设备间细节（严格位于北缘 3.6m 检修带内，100% 不遮挡光伏阵列） */}
        <group position={[-rw * 0.5 + 3.4, h, -rd * 0.5 + 1.9]}>
          <mesh position={[0, 1.1, 0]} castShadow receiveShadow>
            <boxGeometry args={[3.2, 2.2, 2.2]} />
            <meshStandardMaterial color="#d8e0e9" roughness={0.68} />
          </mesh>
          <mesh position={[0, 2.26, 0]}>
            <boxGeometry args={[3.36, 0.14, 2.36]} />
            <meshStandardMaterial color="#475569" roughness={0.5} />
          </mesh>
        </group>

        {/* 厂房首层出入口挑檐细节 */}
        <mesh position={[rw * 0.5 + 0.55, 3.6, 0]} castShadow>
          <boxGeometry args={[1.1, 0.26, Math.min(6.4, rd * 0.36)]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.45} metalness={0.35} />
        </mesh>

        {/* 悬停/选中屋顶柔和轮廓高亮光带 */}
        <mesh position={[0, h + parapetH + 0.16, 0]}>
          <boxGeometry args={[rw + 0.7, 0.26, rd + 0.7]} />
          <meshStandardMaterial
            ref={highlightMatRef}
            color={isPeakShaving ? '#f97316' : '#38bdf8'}
            emissive={isPeakShaving ? '#f97316' : '#38bdf8'}
            emissiveIntensity={1.2}
            transparent
            opacity={0}
            depthWrite={false}
          />
        </mesh>
      </group>
    );
  };

  return (
    <group
      name={`building-${config.id}`}
      position={[cx, 0, cz]}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onClick={handleClick}
    >
      {config.shape === 'l_corner' ? renderLCornerBuilding() : renderBoxBuilding()}

      {/* 极简分块屋顶单晶硅光伏阳光棚 */}
      <RooftopSolarArray blocks={solarBlocks} roofY={h} />

      {/* 屋顶极简通透微标签（显示楼号 + 实时主供电来源色标小徽章；选中实体时仅保留当前选中标签） */}
      {!cleanMode && showLabels && (selectedEntityId === null || isSelected) && (
        <Html
          position={[config.shape === 'l_corner' ? 5 : 0, h + 3.4, oz]}
          center
          zIndexRange={[10, 0]}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              selectEntity(config.id);
            }}
            className={`group flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight shadow-sm backdrop-blur-md transition-all duration-200 select-none whitespace-nowrap ${
              isSelected
                ? 'scale-110 border-sky-400 bg-sky-500/90 text-white shadow-sky-500/30'
                : isDaytime
                  ? `bg-white/80 text-slate-800 hover:bg-white ${badge.ringClass}`
                  : `bg-slate-900/80 text-slate-100 hover:bg-slate-800 ${badge.ringClass}`
            }`}
            title={`${config.code} ${config.name} · 主供：${badge.label}`}
          >
            <span className="font-bold">{config.code}</span>
            <span
              className={`inline-flex items-center gap-0.5 text-[10px] ${
                isSelected ? 'text-white' : badge.textClass
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
              <span aria-hidden="true">{badge.icon}</span>
            </span>
            {isPeakShaving && (
              <span
                className="h-1.5 w-1.5 animate-pulse rounded-full bg-orange-500"
                title="VPP 需求响应削峰中"
              />
            )}
          </button>
        </Html>
      )}
    </group>
  );
}

export function ParkBuildings() {
  const facadeMaterialsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const smoothNightRef = useRef<number>(0);

  // 卸载时兜底恢复光标
  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
    };
  }, []);

  // 统一在单个 useFrame 中平滑更新全部楼栋夜间窗口自发光强度（零 setState）
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const { telemetry } = useParkStore.getState();
    const altDeg = telemetry.solar.altitudeDeg;
    const cond = telemetry.weather.condition;

    // 太阳低于 8° 时开始渐亮，夜间完全亮起；暴雨/雷暴白天也微亮室内办公灯光
    let targetGlow = THREE.MathUtils.clamp((8 - altDeg) / 11, 0, 1);
    if (cond === 'thunderstorm' || cond === 'heavy_rain') {
      targetGlow = Math.max(targetGlow, 0.42);
    } else if (cond === 'light_rain' || cond === 'cloudy' || cond === 'fog') {
      targetGlow = Math.max(targetGlow, 0.16);
    }

    smoothNightRef.current = THREE.MathUtils.lerp(
      smoothNightRef.current,
      targetGlow,
      1 - Math.exp(-dt * 2.4),
    );

    const intensity = smoothNightRef.current * 1.18;
    const mats = facadeMaterialsRef.current;
    for (let i = 0; i < mats.length; i += 1) {
      mats[i].emissiveIntensity = intensity;
    }
  });

  return (
    <group name="park-buildings">
      {BUILDING_CONFIGS.map((config) => (
        <SingleBuilding
          key={config.id}
          config={config}
          facadeMaterialsRef={facadeMaterialsRef}
        />
      ))}
    </group>
  );
}

export default ParkBuildings;
