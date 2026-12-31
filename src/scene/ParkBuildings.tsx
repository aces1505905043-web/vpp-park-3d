import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { BUILDING_CONFIGS } from '../config/parkConfig';
import { parcelToWorld, rotateYaw } from '../config/siteGeometry';
import { useParkStore } from '../store/useParkStore';
import type { BuildingConfig, BuildingId } from '../types/vpp';
import {
  cloneTextureWithRepeat,
  getIndustrialFacadeTextures,
  getIndustrialGableTextures,
  getOfficeFacadeTextures,
  getSolarPanelTextures,
  type FacadeTextureSet,
} from './textures';

/**
 * 园区 1#～8# 建筑群渲染组件（V2 28° 斜角真源 · 高性能合批版）
 *
 * - 100% 消费 BUILDING_CONFIGS 的 center / yawRad / width / depth / height / bentWings / pvArrayDefs / inverterDefs；
 * - 1# 严格按 bentWings 构建 130° 钝角折线 3 层综合楼（竖向灰白格栅玻璃幕墙 + 防共面微差处理）；
 * - 2# 低矮 2 层纵向配套楼；3#/6# 紧凑体量；4#/5#/7# 修长工业厂房（侧面连续大窗带 + 端头深炭灰三联窗山墙）；8# 双跨超长主厂房；
 * - 性能合批：27 块屋顶 690Wp 单晶硅大面片按米制 UV 合批为 1 Draw Call；27 个铝背框、108 根支架立柱、23 台实体逆变器机身/散热片/LED、27 条屋顶汇流管全部 InstancedMesh 合批；
 * - 统一单 useFrame 驱动夜间窗光、悬停/选中轮廓、「指哪亮哪」青金脉冲、逆变器故障高频红闪与「能碳热力着色」（零 setState）。
 */

const SOLAR_TILT_RAD = (5 * Math.PI) / 180; // 5° 向南倾角
const MAX_ALARM_OVERLAYS = 4;

// 共享模块级几何体
const INV_BODY_GEOM = new THREE.BoxGeometry(1.26, 0.86, 0.56);
const INV_LED_GEOM = new THREE.BoxGeometry(0.92, 0.12, 0.08);
const INV_RING_GEOM = new THREE.RingGeometry(0.84, 1.24, 24);
INV_RING_GEOM.rotateX(-Math.PI / 2);

// 预分配临时颜色与变换矩阵对象（严禁在 useFrame 内 new 对象）
const COLOR_HEAT_GREEN = new THREE.Color('#10b981');
const COLOR_HEAT_AMBER = new THREE.Color('#f59e0b');
const COLOR_HEAT_ORANGE = new THREE.Color('#f97316');
const COLOR_ALARM_RED = new THREE.Color('#ef4444');
const COLOR_ALARM_FLASH = new THREE.Color('#ff5555');
const COLOR_HIGHLIGHT_CYAN = new THREE.Color('#38bdf8');
const COLOR_HIGHLIGHT_GOLD = new THREE.Color('#fbbf24');
const COLOR_LED_ONLINE = new THREE.Color('#10b981');
const COLOR_LED_ISOLATED = new THREE.Color('#f59e0b');
const COLOR_BODY_NORMAL = new THREE.Color('#e6edf5');
const COLOR_TEMP = new THREE.Color();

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

interface BuildingAnimRefs {
  buildingId: BuildingId;
  highlightMeshes: THREE.Mesh[];
  highlightMats: THREE.MeshStandardMaterial[];
  heatmapMeshes: THREE.Mesh[];
  heatmapMats: THREE.MeshStandardMaterial[];
}

interface PvArrayInstanceMeta {
  buildingId: BuildingId;
  arrayIndex: number;
  width: number;
  depth: number;
  worldPos: [number, number, number];
  worldYawRad: number;
}

interface InverterInstanceMeta {
  buildingId: BuildingId;
  inverterIndex: number;
  worldPos: [number, number, number];
  worldYawRad: number;
}

/** 合并多个静态 BufferGeometry（含 position / normal / 可选 uv） */
function mergeGeometries(
  parts: THREE.BufferGeometry[],
  includeUv: boolean,
): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of parts) {
    totalVerts += g.getAttribute('position').count;
    const idx = g.getIndex();
    totalIdx += idx ? idx.count : g.getAttribute('position').count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = includeUv ? new Float32Array(totalVerts * 2) : null;
  const indices = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const g of parts) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = includeUv ? g.getAttribute('uv') : null;
    const idx = g.getIndex();
    const count = pos.count;

    positions.set(pos.array as Float32Array, vOff * 3);
    if (norm) normals.set(norm.array as Float32Array, vOff * 3);
    if (uvs && uv) uvs.set(uv.array as Float32Array, vOff * 2);

    if (idx) {
      const arr = idx.array;
      for (let k = 0; k < arr.length; k += 1) {
        indices[iOff + k] = arr[k] + vOff;
      }
      iOff += arr.length;
    } else {
      for (let k = 0; k < count; k += 1) {
        indices[iOff + k] = vOff + k;
      }
      iOff += count;
    }

    vOff += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

/** 合批多个静态建筑装饰盒体为单次 Draw Call */
function mergeBoxSpecs(
  specs: Array<{
    size: [number, number, number];
    pos: [number, number, number];
    rotY?: number;
  }>,
): THREE.BufferGeometry {
  const parts = specs.map((s) => {
    const g = new THREE.BoxGeometry(s.size[0], s.size[1], s.size[2]);
    if (s.rotY) g.rotateY(s.rotY);
    g.translate(s.pos[0], s.pos[1], s.pos[2]);
    return g;
  });
  return mergeGeometries(parts, false);
}

interface SingleBuildingProps {
  config: BuildingConfig;
  facadeMaterialsRef: React.MutableRefObject<THREE.MeshStandardMaterial[]>;
  animRegistryRef: React.MutableRefObject<Map<BuildingId, BuildingAnimRefs>>;
}

function SingleBuilding({ config, facadeMaterialsRef, animRegistryRef }: SingleBuildingProps) {
  const selectEntity = useParkStore((s) => s.selectEntity);
  const setHoveredEntity = useParkStore((s) => s.setHoveredEntity);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const isSelected = selectedEntityId === config.id;
  const cleanMode = useParkStore((s) => s.cleanMode);
  const showLabels = useParkStore((s) => s.showLabels);
  const buildingTelemetry = useParkStore((s) =>
    s.telemetry.buildings.find((b) => b.id === config.id),
  );
  const hasBuildingAlarm = useParkStore((s) =>
    s.activeAlarms.some((a) => a.status === 'active' && a.targetEntityId === config.id),
  );
  const isDaytime = useParkStore((s) => s.telemetry.solar.isDaytime);

  const localAnimRef = useRef<BuildingAnimRefs>({
    buildingId: config.id,
    highlightMeshes: [],
    highlightMats: [],
    heatmapMeshes: [],
    heatmapMats: [],
  });

  useEffect(() => {
    const reg = animRegistryRef.current;
    const entry = localAnimRef.current;
    reg.set(config.id, entry);
    return () => {
      reg.delete(config.id);
    };
  }, [config.id, animRegistryRef]);

  const isOfficeStyle = config.category === 'office' || config.category === 'service';
  const isLab = config.category === 'lab';
  const h = config.height;
  const w = config.width;
  const d = config.depth;

  // Facade PBR materials matching architectural references
  const facadeSet = useMemo(() => {
    const officeBase: FacadeTextureSet = getOfficeFacadeTextures();
    const indSideBase: FacadeTextureSet = getIndustrialFacadeTextures();
    const indGableBase: FacadeTextureSet = getIndustrialGableTextures();

    const longBase = isOfficeStyle ? officeBase : indSideBase;
    const shortBase = isOfficeStyle ? officeBase : indGableBase;

    const spanLong = config.shape === 'obtuse_bent' ? 24 : config.id === 'b2' ? d : w;
    const spanShort = config.shape === 'obtuse_bent' ? 11 : config.id === 'b2' ? w : d;

    const rxLong = isOfficeStyle
      ? Math.max(1, Math.round(spanLong / 11))
      : Math.max(1, Math.round(spanLong / 15));
    const rxShort = isOfficeStyle ? Math.max(1, Math.round(spanShort / 10)) : 1;
    const ry = isOfficeStyle ? (config.id === 'b2' ? 0.68 : 1) : 1;

    const longMap = cloneTextureWithRepeat(longBase.map, rxLong, ry);
    const longEmi = cloneTextureWithRepeat(longBase.emissiveMap, rxLong, ry);
    const longRgh = cloneTextureWithRepeat(longBase.roughnessMap, rxLong, ry);

    const shortMap = cloneTextureWithRepeat(shortBase.map, rxShort, ry);
    const shortEmi = cloneTextureWithRepeat(shortBase.emissiveMap, rxShort, ry);
    const shortRgh = cloneTextureWithRepeat(shortBase.roughnessMap, rxShort, ry);

    const longMat = new THREE.MeshStandardMaterial({
      map: longMap,
      emissiveMap: longEmi,
      emissive: new THREE.Color('#ffdfa0'),
      emissiveIntensity: 0.0,
      roughnessMap: longRgh,
      roughness: isOfficeStyle ? 0.52 : 0.76,
      metalness: isOfficeStyle ? 0.24 : 0.08,
    });

    const shortMat = new THREE.MeshStandardMaterial({
      map: shortMap,
      emissiveMap: shortEmi,
      emissive: new THREE.Color('#ffdfa0'),
      emissiveIntensity: 0.0,
      roughnessMap: shortRgh,
      roughness: isOfficeStyle ? 0.52 : isLab ? 0.7 : 0.8,
      metalness: isOfficeStyle ? 0.24 : 0.08,
    });

    const roofMat = new THREE.MeshStandardMaterial({
      color: '#d2dae3',
      roughness: 0.88,
      metalness: 0.04,
    });

    const boxMaterials =
      config.id === 'b2'
        ? [longMat, longMat, roofMat, roofMat, shortMat, shortMat]
        : [shortMat, shortMat, roofMat, roofMat, longMat, longMat];

    return {
      longMat,
      shortMat,
      roofMat,
      boxMaterials,
      disposables: [
        longMap,
        longEmi,
        longRgh,
        shortMap,
        shortEmi,
        shortRgh,
        longMat,
        shortMat,
        roofMat,
      ],
    };
  }, [config.id, config.shape, w, d, isOfficeStyle, isLab]);

  useEffect(() => {
    const arr = facadeMaterialsRef.current;
    arr.push(facadeSet.longMat, facadeSet.shortMat);
    return () => {
      const i1 = arr.indexOf(facadeSet.longMat);
      if (i1 !== -1) arr.splice(i1, 1);
      const i2 = arr.indexOf(facadeSet.shortMat);
      if (i2 !== -1) arr.splice(i2, 1);
      facadeSet.disposables.forEach((item) => item.dispose());
    };
  }, [facadeSet, facadeMaterialsRef]);

  // Merged architectural trim (parapets, canopies, rooftop coping) -> only 2 Draw Calls per building
  const archTrimGeoms = useMemo(() => {
    const lightSpecs: Array<{
      size: [number, number, number];
      pos: [number, number, number];
      rotY?: number;
    }> = [];
    const darkSpecs: Array<{
      size: [number, number, number];
      pos: [number, number, number];
      rotY?: number;
    }> = [];

    const parapetH = 0.68;
    const wallT = 0.44;

    if (config.shape === 'obtuse_bent' && config.bentWings && config.bentWings.length === 2) {
      const [cu, , cv] = config.parcelCenter;
      config.bentWings.forEach((wing, wIdx) => {
        const du = wing.parcelCenter[0] - cu;
        const dv = wing.parcelCenter[2] - cv;
        // 微差 0.02m 消除两翼交叠区域屋顶与女儿墙共面 Z-fighting
        const wingH = h - wIdx * 0.02;
        const cos = Math.cos(wing.localYawRad);
        const sin = Math.sin(wing.localYawRad);
        const toLocal = (lx: number, ly: number, lz: number): [number, number, number] => [
          du + lx * cos + lz * sin,
          ly,
          dv - lx * sin + lz * cos,
        ];

        lightSpecs.push(
          {
            size: [wing.width + 0.24, parapetH, wallT],
            pos: toLocal(0, wingH + parapetH * 0.5, wing.depth * 0.5 - wallT * 0.5),
            rotY: wing.localYawRad,
          },
          {
            size: [wing.width + 0.24, parapetH, wallT],
            pos: toLocal(0, wingH + parapetH * 0.5, -wing.depth * 0.5 + wallT * 0.5),
            rotY: wing.localYawRad,
          },
          {
            size: [wallT, parapetH, wing.depth],
            pos: toLocal(-wing.width * 0.5 + wallT * 0.5, wingH + parapetH * 0.5, 0),
            rotY: wing.localYawRad,
          },
          {
            size: [wallT, parapetH, wing.depth],
            pos: toLocal(wing.width * 0.5 - wallT * 0.5, wingH + parapetH * 0.5, 0),
            rotY: wing.localYawRad,
          },
        );
        darkSpecs.push(
          {
            size: [wing.width + 0.32, 0.12, wallT + 0.08],
            pos: toLocal(0, wingH + parapetH + 0.06, wing.depth * 0.5 - wallT * 0.5),
            rotY: wing.localYawRad,
          },
          {
            size: [wing.width + 0.32, 0.12, wallT + 0.08],
            pos: toLocal(0, wingH + parapetH + 0.06, -wing.depth * 0.5 + wallT * 0.5),
            rotY: wing.localYawRad,
          },
        );
      });

      // 1# 钝角门户入口悬挑雨棚与 1F 大堂落地玻璃幕墙（精准对齐 130° 拐点南立面 [0.5, 11.1]）
      lightSpecs.push({ size: [8.8, 0.34, 2.6], pos: [0.5, 4.3, 11.5], rotY: 0.087 });
      darkSpecs.push({ size: [7.4, 3.9, 0.45], pos: [0.5, 1.95, 10.65], rotY: 0.087 });
    } else {
      lightSpecs.push(
        { size: [w + 0.24, parapetH, wallT], pos: [0, h + parapetH * 0.5, d * 0.5 - wallT * 0.5] },
        { size: [w + 0.24, parapetH, wallT], pos: [0, h + parapetH * 0.5, -d * 0.5 + wallT * 0.5] },
        { size: [wallT, parapetH, d], pos: [-w * 0.5 + wallT * 0.5, h + parapetH * 0.5, 0] },
        { size: [wallT, parapetH, d], pos: [w * 0.5 - wallT * 0.5, h + parapetH * 0.5, 0] },
      );
      darkSpecs.push(
        { size: [w + 0.34, 0.12, wallT + 0.08], pos: [0, h + parapetH + 0.06, d * 0.5 - wallT * 0.5] },
        { size: [w + 0.34, 0.12, wallT + 0.08], pos: [0, h + parapetH + 0.06, -d * 0.5 + wallT * 0.5] },
        { size: [wallT + 0.08, 0.12, d + 0.12], pos: [w * 0.5 - wallT * 0.5, h + parapetH + 0.06, 0] },
        { size: [wallT + 0.08, 0.12, d + 0.12], pos: [-w * 0.5 + wallT * 0.5, h + parapetH + 0.06, 0] },
      );

      // 东端 (+X 面向东南主路) 建筑入口雨棚挑檐
      lightSpecs.push({
        size: [1.3, 0.28, Math.min(6.4, d * 0.34)],
        pos: [w * 0.5 + 0.65, 3.6, 0],
      });

      // 8# 全园最长双跨超长主厂房中跨结构翼柱与双门厅雨棚
      if (config.id === 'b8') {
        lightSpecs.push(
          { size: [1.2, h + 0.3, 0.5], pos: [0, h * 0.5 + 0.15, d * 0.5 + 0.12] },
          { size: [1.2, h + 0.3, 0.5], pos: [0, h * 0.5 + 0.15, -d * 0.5 - 0.12] },
          { size: [6.8, 0.28, 1.3], pos: [-16, 3.8, d * 0.5 + 0.65] },
          { size: [6.8, 0.28, 1.3], pos: [16, 3.8, d * 0.5 + 0.65] },
        );
      }

      // 屋顶角落检修机房（避开全部 pvArrayDefs 与 inverterDefs）
      if (config.id === 'b4' || config.id === 'b5' || config.id === 'b7' || config.id === 'b8') {
        const bx = -w * 0.5 + 2.1;
        const bz = d * 0.5 - 1.8;
        lightSpecs.push({ size: [2.2, 1.7, 1.8], pos: [bx, h + 0.85, bz] });
        darkSpecs.push({ size: [2.36, 0.14, 1.96], pos: [bx, h + 1.76, bz] });
      }
    }

    return {
      lightTrimGeom: mergeBoxSpecs(lightSpecs),
      darkTrimGeom: mergeBoxSpecs(darkSpecs),
    };
  }, [config.shape, config.bentWings, config.parcelCenter, config.id, w, d, h]);

  useEffect(() => {
    return () => {
      archTrimGeoms.lightTrimGeom.dispose();
      archTrimGeoms.darkTrimGeom.dispose();
    };
  }, [archTrimGeoms]);

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'pointer';
    setHoveredEntity(config.id);
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'auto';
    if (useParkStore.getState().hoveredEntityId === config.id) {
      setHoveredEntity(null);
    }
  };

  const handleBuildingClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta <= 5) {
      selectEntity(config.id);
    }
  };

  const dominantSource = buildingTelemetry?.sourceMix.dominantSource ?? 'pv';
  const badge = SOURCE_BADGE_STYLE[dominantSource];
  const isPeakShaving = buildingTelemetry?.isPeakShaving ?? false;
  const isFlexCurtailed = buildingTelemetry?.isFlexCurtailed ?? false;
  const [cx, , cz] = config.center;
  const [cu, , cv] = config.parcelCenter;

  const renderBuildingVolumes = () => {
    if (config.shape === 'obtuse_bent' && config.bentWings && config.bentWings.length > 0) {
      return (
        <group name="b1-obtuse-bent-wings">
          {config.bentWings.map((wing, wIdx) => {
            const du = wing.parcelCenter[0] - cu;
            const dv = wing.parcelCenter[2] - cv;
            const wingH = h - wIdx * 0.02;
            return (
              <group
                key={wing.id}
                position={[du, 0, dv]}
                rotation={[0, wing.localYawRad, 0]}
              >
                <mesh
                  position={[0, wingH * 0.5, 0]}
                  material={facadeSet.boxMaterials}
                  castShadow
                  receiveShadow
                >
                  <boxGeometry args={[wing.width, wingH, wing.depth]} />
                </mesh>

                {/* 能碳热力着色半透明外罩（平时隐藏，0 Draw Call） */}
                <mesh
                  ref={(el) => {
                    if (el) localAnimRef.current.heatmapMeshes[wIdx] = el;
                  }}
                  position={[0, wingH * 0.5 + 0.05, 0]}
                  visible={false}
                >
                  <boxGeometry args={[wing.width + 0.36, wingH + 0.25, wing.depth + 0.36]} />
                  <meshStandardMaterial
                    ref={(el) => {
                      if (el) localAnimRef.current.heatmapMats[wIdx] = el;
                    }}
                    color="#10b981"
                    emissive="#10b981"
                    emissiveIntensity={0.45}
                    transparent
                    opacity={0}
                    roughness={0.4}
                    depthWrite={false}
                  />
                </mesh>

                {/* 悬停/选中屋顶柔光轮廓框（平时隐藏，0 Draw Call） */}
                <mesh
                  ref={(el) => {
                    if (el) localAnimRef.current.highlightMeshes[wIdx] = el;
                  }}
                  position={[0, wingH + 0.84, 0]}
                  visible={false}
                >
                  <boxGeometry args={[wing.width + 0.85, 0.26, wing.depth + 0.85]} />
                  <meshStandardMaterial
                    ref={(el) => {
                      if (el) localAnimRef.current.highlightMats[wIdx] = el;
                    }}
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
          })}

          {/* 130° 钝角拐点无缝衔接折面玻璃中庭柱（略高 0.14m 形成精致转角造型并防共面闪烁） */}
          <mesh
            position={[0.35, (h + 0.14) * 0.5, 6.2]}
            rotation={[0, 0.087, 0]}
            material={facadeSet.boxMaterials}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[5.8, h + 0.14, 7.6]} />
          </mesh>
        </group>
      );
    }

    return (
      <group name="box-building-volume">
        <mesh
          position={[0, h * 0.5, 0]}
          material={facadeSet.boxMaterials}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[w, h, d]} />
        </mesh>

        {/* 能碳热力着色半透明通透外罩（平时隐藏） */}
        <mesh
          ref={(el) => {
            if (el) localAnimRef.current.heatmapMeshes[0] = el;
          }}
          position={[0, h * 0.5 + 0.05, 0]}
          visible={false}
        >
          <boxGeometry args={[w + 0.36, h + 0.25, d + 0.36]} />
          <meshStandardMaterial
            ref={(el) => {
              if (el) localAnimRef.current.heatmapMats[0] = el;
            }}
            color="#10b981"
            emissive="#10b981"
            emissiveIntensity={0.45}
            transparent
            opacity={0}
            roughness={0.4}
            depthWrite={false}
          />
        </mesh>

        {/* 悬停/选中屋顶柔光轮廓框（平时隐藏） */}
        <mesh
          ref={(el) => {
            if (el) localAnimRef.current.highlightMeshes[0] = el;
          }}
          position={[0, h + 0.84, 0]}
          visible={false}
        >
          <boxGeometry args={[w + 0.72, 0.26, d + 0.72]} />
          <meshStandardMaterial
            ref={(el) => {
              if (el) localAnimRef.current.highlightMats[0] = el;
            }}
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
      rotation={[0, config.yawRad, 0]}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onClick={handleBuildingClick}
    >
      {renderBuildingVolumes()}

      {/* 合批女儿墙 / 门廊雨棚 / 金属压顶 */}
      <mesh geometry={archTrimGeoms.lightTrimGeom} castShadow receiveShadow>
        <meshStandardMaterial color="#eaeff4" roughness={0.5} metalness={0.14} />
      </mesh>
      <mesh geometry={archTrimGeoms.darkTrimGeom}>
        <meshStandardMaterial color="#3f4c5e" roughness={0.45} metalness={0.42} />
      </mesh>

      {/* 屋顶极简通透微标签（楼号 + 主供来源 + 📉 控荷中 + 活跃告警提示） */}
      {!cleanMode && showLabels && (selectedEntityId === null || isSelected) && (
        <Html
          position={[0, h + 3.4, config.shape === 'obtuse_bent' ? 3.8 : 0]}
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
              hasBuildingAlarm
                ? 'border-red-500 bg-red-600/90 text-white shadow-red-500/40'
                : isSelected
                  ? 'scale-110 border-sky-400 bg-sky-500/90 text-white shadow-sky-500/30'
                  : isDaytime
                    ? `bg-white/85 text-slate-800 hover:bg-white ${badge.ringClass}`
                    : `bg-slate-900/85 text-slate-100 hover:bg-slate-800 ${badge.ringClass}`
            }`}
            title={`${config.code} ${config.name} · 主供：${badge.label}`}
          >
            <span className="font-bold">{config.code}</span>
            <span
              className={`inline-flex items-center gap-0.5 text-[10px] ${
                isSelected || hasBuildingAlarm ? 'text-white' : badge.textClass
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
              <span aria-hidden="true">{badge.icon}</span>
            </span>
            {isFlexCurtailed && (
              <span className="rounded-full bg-amber-500/95 px-1.5 py-0 text-[9.5px] font-bold text-white shadow-xs">
                📉 控荷中
              </span>
            )}
            {isPeakShaving && !isFlexCurtailed && (
              <span
                className="h-1.5 w-1.5 animate-pulse rounded-full bg-orange-500"
                title="VPP 需求响应削峰中"
              />
            )}
            {hasBuildingAlarm && (
              <span className="h-1.5 w-1.5 animate-ping rounded-full bg-white" title="逆变器活跃告警" />
            )}
          </button>
        </Html>
      )}
    </group>
  );
}

export function ParkBuildings() {
  const focusAsset = useParkStore((s) => s.focusAsset);
  const facadeMaterialsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const animRegistryRef = useRef<Map<BuildingId, BuildingAnimRefs>>(new Map());
  const smoothNightRef = useRef<number>(0);

  // Batched InstancedMesh refs (entire rooftop PV + 23 string inverters + conduits in only 6 Draw Calls!)
  const pvFrameInstRef = useRef<THREE.InstancedMesh>(null);
  const pvPostInstRef = useRef<THREE.InstancedMesh>(null);
  const invBodyInstRef = useRef<THREE.InstancedMesh>(null);
  const invHeatsinkInstRef = useRef<THREE.InstancedMesh>(null);
  const invLedInstRef = useRef<THREE.InstancedMesh>(null);
  const conduitInstRef = useRef<THREE.InstancedMesh>(null);

  // Dynamic highlight & alarm overlays (visible=false when idle -> 0 Draw Calls in steady state!)
  const pvHighlightMeshRef = useRef<THREE.Mesh>(null);
  const pvHighlightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const invHighlightRingRef = useRef<THREE.Mesh>(null);
  const invHighlightRingMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const invHighlightBoxRef = useRef<THREE.Mesh>(null);
  const invHighlightBoxMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const alarmRingRefs = useRef<(THREE.Mesh | null)[]>([]);
  const alarmRingMatRefs = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const alarmBoxRefs = useRef<(THREE.Mesh | null)[]>([]);
  const alarmBoxMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);

  const solarBaseTex = useMemo(() => getSolarPanelTextures(), []);

  // Pre-build merged 27-panel rooftop PV BufferGeometry + all InstancedMesh metadata
  const batchedData = useMemo(() => {
    const pvMetas: PvArrayInstanceMeta[] = [];
    const pvPanelGeoms: THREE.BufferGeometry[] = [];
    const pvPosts: Array<{ pos: [number, number, number]; h: number; yaw: number }> = [];
    const invMetas: InverterInstanceMeta[] = [];
    const invHeatsinks: Array<{ pos: [number, number, number]; yaw: number }> = [];
    const invIndexLookup = new Map<string, number>();
    const pvLookup = new Map<string, PvArrayInstanceMeta>();
    const conduits: Array<{ mid: [number, number, number]; len: number; yaw: number }> = [];

    const tileMeters = 4.6;
    const mat4 = new THREE.Matrix4();
    const rotYMat = new THREE.Matrix4();
    const tiltMat = new THREE.Matrix4();
    const transMat = new THREE.Matrix4();
    const localOffMat = new THREE.Matrix4();

    for (const b of BUILDING_CONFIGS) {
      const [cu, , cv] = b.parcelCenter;
      const postH = 0.92;
      const invById = new Map(b.inverterDefs.map((inv) => [inv.id, inv]));

      for (const arr of b.pvArrayDefs) {
        const [du, dv] = arr.localOffset;
        const ly = arr.localYaw ?? 0;
        const cos = Math.cos(ly);
        const sin = Math.sin(ly);
        // 1# 东翼光伏抬高 0.03m，防止两翼交汇角轻微共面闪烁
        const yElev = b.height + 0.92 + (b.id === 'b1' && arr.index === 1 ? 0.03 : 0);
        const worldPos = parcelToWorld(cu + du, yElev, cv + dv);

        const meta: PvArrayInstanceMeta = {
          buildingId: b.id,
          arrayIndex: arr.index,
          width: arr.width,
          depth: arr.depth,
          worldPos,
          worldYawRad: arr.worldYawRad,
        };
        pvMetas.push(meta);
        pvLookup.set(`${b.id}:${arr.index}`, meta);

        // 构建带真实米制平铺 UV 的单个光伏大面片并变换到世界坐标
        const g = new THREE.PlaneGeometry(arr.width, arr.depth);
        const uvAttr = g.getAttribute('uv');
        const rx = Math.max(1, Math.round((arr.width / tileMeters) * 2) / 2);
        const ry = Math.max(1, Math.round((arr.depth / tileMeters) * 2) / 2);
        for (let k = 0; k < uvAttr.count; k += 1) {
          uvAttr.setXY(k, uvAttr.getX(k) * rx, uvAttr.getY(k) * ry);
        }
        g.rotateX(-Math.PI / 2);

        transMat.makeTranslation(worldPos[0], worldPos[1], worldPos[2]);
        rotYMat.makeRotationY(arr.worldYawRad);
        tiltMat.makeRotationX(SOLAR_TILT_RAD);
        localOffMat.makeTranslation(0, 0.06, 0);
        mat4.copy(transMat).multiply(rotYMat).multiply(tiltMat).multiply(localOffMat);
        g.applyMatrix4(mat4);
        pvPanelGeoms.push(g);

        // 4 根镀锌钢支架立柱
        const ox = Math.max(1.2, arr.width * 0.42);
        const oz = Math.max(1.0, arr.depth * 0.38);
        const corners: [number, number][] = [
          [-ox, -oz],
          [ox, -oz],
          [-ox, oz],
          [ox, oz],
        ];
        for (const [cxOff, czOff] of corners) {
          const u = cu + du + cxOff * cos + czOff * sin;
          const v = cv + dv - cxOff * sin + czOff * cos;
          pvPosts.push({
            pos: parcelToWorld(u, b.height + postH * 0.5, v),
            h: postH,
            yaw: arr.worldYawRad,
          });
        }

        // 光伏组件区中心 → 归属实体逆变器的屋顶金属汇流导管
        const targetInv = invById.get(arr.inverterId);
        if (targetInv) {
          const pStart = parcelToWorld(cu + du, b.height + 0.16, cv + dv);
          const pEnd = parcelToWorld(
            cu + targetInv.localOffset[0],
            b.height + 0.16,
            cv + targetInv.localOffset[2],
          );
          const dx = pEnd[0] - pStart[0];
          const dz = pEnd[2] - pStart[2];
          const len = Math.hypot(dx, dz);
          if (len > 0.3) {
            conduits.push({
              mid: [(pStart[0] + pEnd[0]) * 0.5, b.height + 0.16, (pStart[2] + pEnd[2]) * 0.5],
              len,
              yaw: Math.atan2(dx, dz),
            });
          }
        }
      }

      for (const inv of b.inverterDefs) {
        const [du, invY, dv] = inv.localOffset;
        const worldPos = parcelToWorld(cu + du, invY, cv + dv);
        const worldYawRad = rotateYaw(0);
        const flatIdx = invMetas.length;
        invMetas.push({
          buildingId: b.id,
          inverterIndex: inv.index,
          worldPos,
          worldYawRad,
        });
        invIndexLookup.set(`${b.id}:${inv.index}`, flatIdx);
        invHeatsinks.push({
          pos: parcelToWorld(cu + du, invY, cv + dv - 0.34),
          yaw: worldYawRad,
        });
      }
    }

    const mergedPvGeom = mergeGeometries(pvPanelGeoms, true);
    return {
      mergedPvGeom,
      pvMetas,
      pvLookup,
      pvPosts,
      invMetas,
      invHeatsinks,
      invIndexLookup,
      conduits,
    };
  }, []);

  useEffect(() => {
    return () => {
      batchedData.mergedPvGeom.dispose();
    };
  }, [batchedData]);

  // Populate all InstancedMeshes once on mount
  useEffect(() => {
    const dummy = new THREE.Object3D();

    if (pvFrameInstRef.current) {
      batchedData.pvMetas.forEach((m, i) => {
        dummy.position.set(m.worldPos[0], m.worldPos[1], m.worldPos[2]);
        dummy.rotation.order = 'YXZ';
        dummy.rotation.set(SOLAR_TILT_RAD, m.worldYawRad, 0);
        dummy.scale.set(m.width + 0.16, 1, m.depth + 0.16);
        dummy.updateMatrix();
        pvFrameInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      pvFrameInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (pvPostInstRef.current) {
      batchedData.pvPosts.forEach((p, i) => {
        dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
        dummy.rotation.order = 'XYZ';
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, p.h, 1);
        dummy.updateMatrix();
        pvPostInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      pvPostInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (invBodyInstRef.current && invLedInstRef.current) {
      const cosSite = Math.cos(rotateYaw(0));
      const sinSite = Math.sin(rotateYaw(0));

      batchedData.invMetas.forEach((m, i) => {
        dummy.position.set(m.worldPos[0], m.worldPos[1], m.worldPos[2]);
        dummy.rotation.order = 'XYZ';
        dummy.rotation.set(0, m.worldYawRad, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        invBodyInstRef.current!.setMatrixAt(i, dummy.matrix);
        invBodyInstRef.current!.setColorAt(i, COLOR_BODY_NORMAL);

        // LED strip mounted on upper front face (+Z local offset = 0.29)
        const ledX = m.worldPos[0] + 0.29 * sinSite;
        const ledZ = m.worldPos[2] + 0.29 * cosSite;
        dummy.position.set(ledX, m.worldPos[1] + 0.33, ledZ);
        dummy.updateMatrix();
        invLedInstRef.current!.setMatrixAt(i, dummy.matrix);
        invLedInstRef.current!.setColorAt(i, COLOR_LED_ONLINE);
      });
      invBodyInstRef.current.instanceMatrix.needsUpdate = true;
      invLedInstRef.current.instanceMatrix.needsUpdate = true;
      if (invBodyInstRef.current.instanceColor) invBodyInstRef.current.instanceColor.needsUpdate = true;
      if (invLedInstRef.current.instanceColor) invLedInstRef.current.instanceColor.needsUpdate = true;
    }

    if (invHeatsinkInstRef.current) {
      batchedData.invHeatsinks.forEach((hs, i) => {
        dummy.position.set(hs.pos[0], hs.pos[1], hs.pos[2]);
        dummy.rotation.order = 'XYZ';
        dummy.rotation.set(0, hs.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        invHeatsinkInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      invHeatsinkInstRef.current.instanceMatrix.needsUpdate = true;
    }

    if (conduitInstRef.current) {
      batchedData.conduits.forEach((c, i) => {
        dummy.position.set(c.mid[0], c.mid[1], c.mid[2]);
        dummy.rotation.order = 'XYZ';
        dummy.rotation.set(0, c.yaw, 0);
        dummy.scale.set(1, 1, c.len);
        dummy.updateMatrix();
        conduitInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      conduitInstRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [batchedData]);

  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
    };
  }, []);

  // 单一集中 useFrame：夜间窗光 + 轮廓高亮 + 能碳热力 + 指哪亮哪 + 逆变器故障红闪（严格 0 setState！）
  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1);
    const t = state.clock.elapsedTime;
    const {
      telemetry,
      selectedEntityId,
      hoveredEntityId,
      highlightedAsset,
      heatmapEnabled,
      activeAlarms,
    } = useParkStore.getState();

    // 1. 全园夜间暖黄窗光平滑过渡
    const altDeg = telemetry.solar.altitudeDeg;
    const cond = telemetry.weather.condition;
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
    const nightIntensity = smoothNightRef.current * 1.18;
    const mats = facadeMaterialsRef.current;
    for (let i = 0; i < mats.length; i += 1) {
      mats[i].emissiveIntensity = nightIntensity;
    }

    const lerpFactor = 1 - Math.exp(-dt * 10);
    const heatLerp = 1 - Math.exp(-dt * 5.5);
    const fastFlash = 0.5 + 0.5 * Math.sin(t * 16.0);
    const slowPulse = 0.5 + 0.5 * Math.sin(t * 4.2);

    // 2. 建筑轮廓高亮与能碳热力着色
    for (const bTel of telemetry.buildings) {
      const anim = animRegistryRef.current.get(bTel.id);
      if (!anim) continue;

      const isSel = selectedEntityId === bTel.id;
      const isHov = hoveredEntityId === bTel.id;
      const activeOutline = isSel || isHov;
      const targetOp = isSel ? 0.92 : isHov ? 0.62 : 0.0;
      const outlinePulse = activeOutline
        ? (isSel ? 1.45 : 0.9) * (1.0 + Math.sin(t * 3.2) * 0.22)
        : 0;

      for (let i = 0; i < anim.highlightMats.length; i += 1) {
        const hMat = anim.highlightMats[i];
        const hMesh = anim.highlightMeshes[i];
        hMat.opacity = THREE.MathUtils.lerp(hMat.opacity, targetOp, lerpFactor);
        if (activeOutline) hMat.emissiveIntensity = outlinePulse;
        if (hMesh) hMesh.visible = hMat.opacity > 0.015;
      }

      // 能碳热力着色：高绿电翡翠绿 #10b981 → 中绿电暖琥珀 #f59e0b → 高碳大户暖橙红 #f97316
      const greenRatio = THREE.MathUtils.clamp(bTel.sourceMix.greenRatio, 0, 1);
      if (greenRatio >= 0.5) {
        COLOR_TEMP.copy(COLOR_HEAT_AMBER).lerp(COLOR_HEAT_GREEN, (greenRatio - 0.5) / 0.5);
      } else {
        COLOR_TEMP.copy(COLOR_HEAT_ORANGE).lerp(COLOR_HEAT_AMBER, greenRatio / 0.5);
      }
      const targetHeatOp = heatmapEnabled ? (telemetry.solar.isDaytime ? 0.34 : 0.38) : 0.0;
      for (let i = 0; i < anim.heatmapMats.length; i += 1) {
        const hmMat = anim.heatmapMats[i];
        const hmMesh = anim.heatmapMeshes[i];
        hmMat.opacity = THREE.MathUtils.lerp(hmMat.opacity, targetHeatOp, heatLerp);
        hmMat.color.lerp(COLOR_TEMP, heatLerp);
        hmMat.emissive.lerp(COLOR_TEMP, heatLerp);
        hmMat.emissiveIntensity = heatmapEnabled ? 0.36 + (1 - greenRatio) * 0.34 : 0;
        if (hmMesh) hmMesh.visible = hmMat.opacity > 0.015;
      }
    }

    // 3. 屋顶光伏组件区「指哪亮哪」青金色脉冲高亮覆盖框
    if (pvHighlightMeshRef.current && pvHighlightMatRef.current) {
      let pvMeta: PvArrayInstanceMeta | undefined;
      if (
        highlightedAsset &&
        'buildingId' in highlightedAsset &&
        highlightedAsset.kind === 'pv_array'
      ) {
        pvMeta = batchedData.pvLookup.get(
          `${highlightedAsset.buildingId}:${highlightedAsset.index}`,
        );
      }
      if (pvMeta) {
        pvHighlightMeshRef.current.visible = true;
        pvHighlightMeshRef.current.position.set(
          pvMeta.worldPos[0],
          pvMeta.worldPos[1] + 0.14,
          pvMeta.worldPos[2],
        );
        pvHighlightMeshRef.current.rotation.order = 'YXZ';
        pvHighlightMeshRef.current.rotation.set(SOLAR_TILT_RAD, pvMeta.worldYawRad, 0);
        pvHighlightMeshRef.current.scale.set(pvMeta.width + 0.5, 0.18, pvMeta.depth + 0.5);

        COLOR_TEMP.copy(COLOR_HIGHLIGHT_CYAN).lerp(COLOR_HIGHLIGHT_GOLD, slowPulse);
        pvHighlightMatRef.current.color.copy(COLOR_TEMP);
        pvHighlightMatRef.current.emissive.copy(COLOR_TEMP);
        pvHighlightMatRef.current.emissiveIntensity = 1.45 + slowPulse * 1.15;
        pvHighlightMatRef.current.opacity = 0.44 + slowPulse * 0.32;
      } else {
        pvHighlightMeshRef.current.visible = false;
      }
    }

    // 4. 23 台实体逆变器实例颜色更新 + 高亮光环 + 活跃告警高频红闪脉冲
    const bodyInst = invBodyInstRef.current;
    const ledInst = invLedInstRef.current;
    let highlightedInvMeta: InverterInstanceMeta | null = null;
    const alarmingMetas: InverterInstanceMeta[] = [];

    for (const bTel of telemetry.buildings) {
      for (const invTel of bTel.inverters) {
        const flatIdx = batchedData.invIndexLookup.get(`${bTel.id}:${invTel.index}`);
        if (flatIdx === undefined) continue;
        const meta = batchedData.invMetas[flatIdx];

        const isInvHighlighted =
          highlightedAsset !== null &&
          'buildingId' in highlightedAsset &&
          highlightedAsset.buildingId === bTel.id &&
          highlightedAsset.kind === 'inverter' &&
          highlightedAsset.index === invTel.index;

        const hasActiveAlarm =
          invTel.status === 'warning' ||
          activeAlarms.some(
            (a) =>
              a.status === 'active' &&
              a.assetTarget !== null &&
              'buildingId' in a.assetTarget &&
              a.assetTarget.buildingId === bTel.id &&
              a.assetTarget.kind === 'inverter' &&
              a.assetTarget.index === invTel.index,
          );
        const isIsolated = invTel.status === 'isolated';

        if (isInvHighlighted) highlightedInvMeta = meta;
        if (hasActiveAlarm && alarmingMetas.length < MAX_ALARM_OVERLAYS) {
          alarmingMetas.push(meta);
        }

        if (bodyInst) {
          if (hasActiveAlarm) {
            COLOR_TEMP.copy(COLOR_BODY_NORMAL).lerp(COLOR_ALARM_FLASH, 0.35 + fastFlash * 0.6);
            bodyInst.setColorAt(flatIdx, COLOR_TEMP);
          } else if (isInvHighlighted) {
            COLOR_TEMP.copy(COLOR_BODY_NORMAL).lerp(COLOR_HIGHLIGHT_CYAN, 0.45 + slowPulse * 0.3);
            bodyInst.setColorAt(flatIdx, COLOR_TEMP);
          } else {
            bodyInst.setColorAt(flatIdx, COLOR_BODY_NORMAL);
          }
        }

        if (ledInst) {
          if (hasActiveAlarm) {
            COLOR_TEMP.copy(COLOR_ALARM_RED).lerp(COLOR_ALARM_FLASH, fastFlash);
            ledInst.setColorAt(flatIdx, COLOR_TEMP);
          } else if (isIsolated) {
            ledInst.setColorAt(flatIdx, COLOR_LED_ISOLATED);
          } else if (isInvHighlighted) {
            ledInst.setColorAt(flatIdx, COLOR_HIGHLIGHT_CYAN);
          } else {
            ledInst.setColorAt(flatIdx, COLOR_LED_ONLINE);
          }
        }
      }
    }

    if (bodyInst?.instanceColor) bodyInst.instanceColor.needsUpdate = true;
    if (ledInst?.instanceColor) ledInst.instanceColor.needsUpdate = true;

    // 逆变器悬停/选中青蓝脉冲光环与外罩
    if (
      invHighlightRingRef.current &&
      invHighlightRingMatRef.current &&
      invHighlightBoxRef.current &&
      invHighlightBoxMatRef.current
    ) {
      if (highlightedInvMeta) {
        const [ix, iy, iz] = highlightedInvMeta.worldPos;
        const sc = 1.05 + slowPulse * 0.38;
        invHighlightRingRef.current.visible = true;
        invHighlightRingRef.current.position.set(ix, iy - 0.34, iz);
        invHighlightRingRef.current.scale.set(sc, 1, sc);
        invHighlightRingMatRef.current.opacity = 0.5 + slowPulse * 0.42;

        invHighlightBoxRef.current.visible = true;
        invHighlightBoxRef.current.position.set(ix, iy, iz);
        invHighlightBoxRef.current.rotation.set(0, highlightedInvMeta.worldYawRad, 0);
        invHighlightBoxMatRef.current.opacity = 0.3 + slowPulse * 0.32;
        invHighlightBoxMatRef.current.emissiveIntensity = 1.3 + slowPulse * 1.0;
      } else {
        invHighlightRingRef.current.visible = false;
        invHighlightBoxRef.current.visible = false;
      }
    }

    // 逆变器故障高频红闪脉冲光环与外罩
    for (let s = 0; s < MAX_ALARM_OVERLAYS; s += 1) {
      const rMesh = alarmRingRefs.current[s];
      const rMat = alarmRingMatRefs.current[s];
      const bMesh = alarmBoxRefs.current[s];
      const bMat = alarmBoxMatRefs.current[s];
      const meta = alarmingMetas[s];

      if (meta && rMesh && rMat && bMesh && bMat) {
        const [ax, ay, az] = meta.worldPos;
        const sc = 1.15 + fastFlash * 0.65;
        rMesh.visible = true;
        rMesh.position.set(ax, ay - 0.32, az);
        rMesh.scale.set(sc, 1, sc);
        rMat.opacity = 0.45 + fastFlash * 0.52;

        bMesh.visible = true;
        bMesh.position.set(ax, ay, az);
        bMesh.rotation.set(0, meta.worldYawRad, 0);
        bMat.opacity = 0.28 + fastFlash * 0.5;
        bMat.emissiveIntensity = 1.4 + fastFlash * 2.2;
      } else {
        if (rMesh) rMesh.visible = false;
        if (bMesh) bMesh.visible = false;
      }
    }
  });

  const handlePvFrameClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta <= 5 && e.instanceId !== undefined) {
      const meta = batchedData.pvMetas[e.instanceId];
      if (meta) {
        focusAsset({
          buildingId: meta.buildingId,
          kind: 'pv_array',
          index: meta.arrayIndex,
        });
      }
    }
  };

  const handleInverterClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta <= 5 && e.instanceId !== undefined) {
      const meta = batchedData.invMetas[e.instanceId];
      if (meta) {
        focusAsset({
          buildingId: meta.buildingId,
          kind: 'inverter',
          index: meta.inverterIndex,
        });
      }
    }
  };

  return (
    <group name="park-buildings">
      {BUILDING_CONFIGS.map((config) => (
        <SingleBuilding
          key={config.id}
          config={config}
          facadeMaterialsRef={facadeMaterialsRef}
          animRegistryRef={animRegistryRef}
        />
      ))}

      {/* 1. 全园 27 块屋顶 690Wp 单晶硅光伏大面片（按真实米制 UV 合并为 1 Draw Call） */}
      <mesh geometry={batchedData.mergedPvGeom} castShadow receiveShadow>
        <meshStandardMaterial
          map={solarBaseTex.map}
          roughnessMap={solarBaseTex.roughnessMap}
          color="#f0f6ff"
          roughness={0.42}
          metalness={0.35}
        />
      </mesh>

      {/* 2. 全园 27 个屋顶光伏铝合金托盘框（InstancedMesh · 1 Draw Call，支持精准点击单块组件区） */}
      <instancedMesh
        ref={pvFrameInstRef}
        args={[undefined, undefined, batchedData.pvMetas.length]}
        castShadow
        onClick={handlePvFrameClick}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'auto';
        }}
      >
        <boxGeometry args={[1, 0.09, 1]} />
        <meshStandardMaterial color="#8c99a8" roughness={0.45} metalness={0.62} />
      </instancedMesh>

      {/* 3. 合批 108 根屋顶光伏镀锌钢支架立柱（1 Draw Call） */}
      <instancedMesh
        ref={pvPostInstRef}
        args={[undefined, undefined, batchedData.pvPosts.length]}
      >
        <boxGeometry args={[0.14, 1, 0.14]} />
        <meshStandardMaterial color="#64748b" roughness={0.5} metalness={0.65} />
      </instancedMesh>

      {/* 4. 合批 23 台屋顶实体组串式逆变器机身（1 Draw Call，支持精准点击与告警变色） */}
      <instancedMesh
        ref={invBodyInstRef}
        args={[INV_BODY_GEOM, undefined, batchedData.invMetas.length]}
        castShadow
        onClick={handleInverterClick}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'auto';
        }}
      >
        <meshStandardMaterial color="#ffffff" roughness={0.44} metalness={0.32} />
      </instancedMesh>

      {/* 5. 合批 23 台实体逆变器顶部状态 LED 指示灯条（1 Draw Call） */}
      <instancedMesh
        ref={invLedInstRef}
        args={[INV_LED_GEOM, undefined, batchedData.invMetas.length]}
      >
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </instancedMesh>

      {/* 6. 合批 23 台实体逆变器深灰散热背板（1 Draw Call） */}
      <instancedMesh
        ref={invHeatsinkInstRef}
        args={[undefined, undefined, batchedData.invHeatsinks.length]}
      >
        <boxGeometry args={[1.14, 0.72, 0.16]} />
        <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.55} />
      </instancedMesh>

      {/* 7. 合批 27 条屋顶光伏组件区→逆变器细金属汇流导管（1 Draw Call） */}
      <instancedMesh
        ref={conduitInstRef}
        args={[undefined, undefined, batchedData.conduits.length]}
      >
        <boxGeometry args={[0.12, 0.08, 1]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.48} metalness={0.55} />
      </instancedMesh>

      {/* 8. 动态覆层：「指哪亮哪」光伏组件区青金脉冲高亮框（平时隐藏，0 Draw Call） */}
      <mesh ref={pvHighlightMeshRef} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          ref={pvHighlightMatRef}
          color="#fbbf24"
          emissive="#fbbf24"
          emissiveIntensity={1.6}
          transparent
          opacity={0}
          depthWrite={false}
        />
      </mesh>

      {/* 9. 动态覆层：逆变器悬停/选中青蓝脉冲光环与发光罩（平时隐藏，0 Draw Call） */}
      <mesh ref={invHighlightRingRef} geometry={INV_RING_GEOM} visible={false}>
        <meshBasicMaterial
          ref={invHighlightRingMatRef}
          color="#38bdf8"
          transparent
          opacity={0}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh ref={invHighlightBoxRef} visible={false}>
        <boxGeometry args={[1.48, 1.06, 0.78]} />
        <meshStandardMaterial
          ref={invHighlightBoxMatRef}
          color="#38bdf8"
          emissive="#38bdf8"
          emissiveIntensity={1.6}
          transparent
          opacity={0}
          depthWrite={false}
        />
      </mesh>

      {/* 10. 动态覆层：逆变器故障高频红闪光环与发光罩池（平时隐藏，0 Draw Call） */}
      {Array.from({ length: MAX_ALARM_OVERLAYS }).map((_, idx) => (
        <group key={`inv-alarm-overlay-${idx}`}>
          <mesh
            ref={(el) => {
              alarmRingRefs.current[idx] = el;
            }}
            geometry={INV_RING_GEOM}
            visible={false}
          >
            <meshBasicMaterial
              ref={(el) => {
                alarmRingMatRefs.current[idx] = el;
              }}
              color="#ef4444"
              transparent
              opacity={0}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <mesh
            ref={(el) => {
              alarmBoxRefs.current[idx] = el;
            }}
            visible={false}
          >
            <boxGeometry args={[1.5, 1.08, 0.8]} />
            <meshStandardMaterial
              ref={(el) => {
                alarmBoxMatRefs.current[idx] = el;
              }}
              color="#ef4444"
              emissive="#ef4444"
              emissiveIntensity={2.0}
              transparent
              opacity={0}
              depthWrite={false}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export default ParkBuildings;
