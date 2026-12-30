import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BUILDING_CONFIGS,
  CHARGING_STATION_CONFIG,
  PARK_LAYOUT,
  STORAGE_STATION_CONFIG,
} from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { BuildingConfig, BuildingId, ParkTelemetrySnapshot } from '../types/vpp';

type FlowKind =
  | 'pv_self'
  | 'pv_to_storage'
  | 'pv_to_charging'
  | 'pv_canopy_self'
  | 'pv_export'
  | 'storage_to_building'
  | 'storage_to_charging'
  | 'grid_to_building'
  | 'grid_to_charging'
  | 'grid_to_storage'
  | 'dr_storage'
  | 'dr_charging'
  | 'dr_building';

interface FlowPalette {
  core: THREE.Color;
  pulse: THREE.Color;
}

const PALETTES = {
  pv: {
    core: new THREE.Color('#f59e0b'),
    pulse: new THREE.Color('#fde047'),
  },
  storage: {
    core: new THREE.Color('#10b981'),
    pulse: new THREE.Color('#6ee7b7'),
  },
  grid: {
    core: new THREE.Color('#3b82f6'),
    pulse: new THREE.Color('#7dd3fc'),
  },
  dr: {
    core: new THREE.Color('#f97316'),
    pulse: new THREE.Color('#fed7aa'),
  },
} as const satisfies Record<string, FlowPalette>;

interface FlowRouteDef {
  id: string;
  kind: FlowKind;
  palette: FlowPalette;
  buildingId?: BuildingId;
  radius: number;
  repeat: number;
  maxRefKw: number;
  baseSpeed: number;
  points: [number, number, number][];
}

interface FlowRuntimeItem {
  def: FlowRouteDef;
  geometry: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  phase: number;
  smoothedOpacity: number;
  smoothedIntensity: number;
  smoothedSpeed: number;
}

const FLOW_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalDir;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vNormalDir = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const FLOW_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColorCore;
uniform vec3 uColorPulse;
uniform float uPhase;
uniform float uRepeat;
uniform float uOpacity;
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vNormalDir;
varying vec3 vViewDir;

void main() {
  float endFade = smoothstep(0.0, 0.055, vUv.x) * smoothstep(1.0, 0.945, vUv.x);

  // Traveling comet-like pulse strictly along vUv.x: 0 -> 1
  float t = fract(vUv.x * uRepeat - uPhase);
  float head = smoothstep(0.76, 0.96, t) * smoothstep(1.0, 0.96, t);
  float tail = pow(smoothstep(0.16, 0.96, t), 2.7) * 0.85;
  float echo = pow(smoothstep(0.45, 0.78, fract(t + 0.5)), 4.2) * 0.25;
  float pulse = clamp(head * 1.45 + tail + echo, 0.0, 1.45);

  float fresnel = pow(1.0 - abs(dot(normalize(vNormalDir), normalize(vViewDir))), 1.4);
  float tubeShade = 0.74 + 0.26 * (1.0 - fresnel);

  vec3 col = mix(uColorCore * tubeShade, uColorPulse, clamp(pulse * 0.78, 0.0, 1.0));
  col += vec3(1.0, 0.98, 0.92) * head * 0.55 * uIntensity;

  float alpha = endFade * uOpacity * (0.26 + 0.74 * clamp(pulse, 0.0, 1.0));
  if (alpha < 0.012) discard;

  gl_FragColor = vec4(col * (0.95 + 0.35 * uIntensity), clamp(alpha, 0.0, 0.96));
}
`;

const STORAGE_HUB: [number, number, number] = [
  STORAGE_STATION_CONFIG.center[0],
  4.2,
  STORAGE_STATION_CONFIG.center[2],
];
const CHARGING_HUB: [number, number, number] = [
  CHARGING_STATION_CONFIG.center[0],
  5.0,
  CHARGING_STATION_CONFIG.center[2],
];
const GRID_HUB: [number, number, number] = [
  PARK_LAYOUT.gridTiePoint[0],
  3.6,
  PARK_LAYOUT.gridTiePoint[2],
];
const PV_SPINE_HUB: [number, number, number] = [12.4, 13.5, -16];

function getBuildingRoofAnchor(b: BuildingConfig): [number, number, number] {
  return [b.center[0], b.height + 2.2, b.center[2]];
}

function getBuildingLoadAnchor(b: BuildingConfig): [number, number, number] {
  if (b.id === 'b2') {
    return [b.center[0] - b.width * 0.5 - 0.5, b.height * 0.58, b.center[2]];
  }
  if (b.id === 'b8') {
    return [14.0, b.height * 0.52, b.center[2] + b.depth * 0.5 + 0.6];
  }
  return [b.center[0] + b.width * 0.5 + 0.6, b.height * 0.52, b.center[2]];
}

function buildRouteDefinitions(): FlowRouteDef[] {
  const routes: FlowRouteDef[] = [];

  for (const b of BUILDING_CONFIGS) {
    const roof = getBuildingRoofAnchor(b);
    const load = getBuildingLoadAnchor(b);
    const isEastBuilding = b.id === 'b2';
    const midX = isEastBuilding ? b.center[0] - b.width * 0.38 : b.center[0] + b.width * 0.42;

    // 1. Rooftop PV direct supply into building load (Gold)
    routes.push({
      id: `pv-self-${b.id}`,
      kind: 'pv_self',
      palette: PALETTES.pv,
      buildingId: b.id,
      radius: 0.24,
      repeat: 2.2,
      maxRefKw: Math.max(120, b.peakLoadKw * 0.72),
      baseSpeed: 0.55,
      points: [
        [roof[0], roof[1], roof[2]],
        [midX, roof[1] + 2.4, b.center[2]],
        [load[0] + (isEastBuilding ? -0.9 : 1.0), b.height * 0.85, load[2]],
        [load[0], load[1], load[2]],
      ],
    });

    // 2. Surplus Rooftop PV -> Ground Storage Station (Gold)
    const pvArchY = Math.max(roof[1] + 5.2, 20.5) + (Math.abs(b.center[2] - STORAGE_HUB[2]) * 0.06);
    routes.push({
      id: `pv-storage-${b.id}`,
      kind: 'pv_to_storage',
      palette: PALETTES.pv,
      buildingId: b.id,
      radius: 0.22,
      repeat: 2.8,
      maxRefKw: Math.max(110, b.pvCapacityKwp * 0.45),
      baseSpeed: 0.52,
      points: [
        [roof[0] + 1.2, roof[1] + 0.2, roof[2] - 0.8],
        [
          (roof[0] + STORAGE_HUB[0]) * 0.46,
          pvArchY,
          (roof[2] + STORAGE_HUB[2]) * 0.52 - 1.2,
        ],
        [
          STORAGE_HUB[0] - 2.6,
          11.2,
          STORAGE_HUB[2] + (b.center[2] > STORAGE_HUB[2] ? 2.4 : -2.4),
        ],
        [STORAGE_HUB[0], STORAGE_HUB[1] + 0.3, STORAGE_HUB[2]],
      ],
    });

    // 3. Ground Storage Discharge -> Building (Emerald)
    const distStorage = Math.hypot(load[0] - STORAGE_HUB[0], load[2] - STORAGE_HUB[2]);
    const stApexY = 9.8 + Math.min(10.0, distStorage * 0.11);
    const spineZMid = (STORAGE_HUB[2] + load[2]) * 0.5;
    routes.push({
      id: `storage-b-${b.id}`,
      kind: 'storage_to_building',
      palette: PALETTES.storage,
      buildingId: b.id,
      radius: 0.24,
      repeat: Math.max(2.2, distStorage * 0.055),
      maxRefKw: Math.max(95, b.peakLoadKw * 0.55),
      baseSpeed: 0.58,
      points: [
        [STORAGE_HUB[0], STORAGE_HUB[1], STORAGE_HUB[2]],
        [14.8, stApexY, spineZMid + 0.8],
        [load[0] + (isEastBuilding ? -2.2 : 2.6), Math.max(load[1] + 2.8, 10.2), load[2] + 0.8],
        [load[0], load[1] + 0.5, load[2] + 0.7],
      ],
    });

    // 4. External Grid Import -> Building (Tech Blue)
    const distGrid = Math.hypot(load[0] - GRID_HUB[0], load[2] - GRID_HUB[2]);
    const gridApexY = 12.2 + Math.min(11.5, distGrid * 0.115);
    const gridMidZ = (GRID_HUB[2] + load[2]) * 0.5;
    routes.push({
      id: `grid-b-${b.id}`,
      kind: 'grid_to_building',
      palette: PALETTES.grid,
      buildingId: b.id,
      radius: 0.22,
      repeat: Math.max(2.4, distGrid * 0.055),
      maxRefKw: Math.max(110, b.peakLoadKw * 0.65),
      baseSpeed: 0.54,
      points: [
        [GRID_HUB[0], GRID_HUB[1], GRID_HUB[2]],
        [17.6, gridApexY, gridMidZ - 1.0],
        [load[0] + (isEastBuilding ? -2.4 : 3.2), Math.max(load[1] + 4.4, 12.0), load[2] - 0.9],
        [load[0], load[1] - 0.4, load[2] - 0.8],
      ],
    });

    // 5. VPP DR Executing Building Peak-Shaving Ribbon (Orange-Red)
    routes.push({
      id: `dr-b-${b.id}`,
      kind: 'dr_building',
      palette: PALETTES.dr,
      buildingId: b.id,
      radius: 0.28,
      repeat: Math.max(2.8, distGrid * 0.065),
      maxRefKw: Math.max(40, b.maxUpRegKw),
      baseSpeed: 0.95,
      points: [
        [load[0], load[1] + 1.4, load[2]],
        [(load[0] + GRID_HUB[0]) * 0.5, gridApexY + 3.6, gridMidZ],
        [GRID_HUB[0], GRID_HUB[1] + 0.5, GRID_HUB[2]],
      ],
    });
  }

  // ===== Station-to-Station & Grid Major Trunk Ribbons =====

  // Charging Canopy PV -> Charging Bus (Gold)
  routes.push({
    id: 'pv-canopy-north',
    kind: 'pv_canopy_self',
    palette: PALETTES.pv,
    radius: 0.2,
    repeat: 1.8,
    maxRefKw: 65,
    baseSpeed: 0.6,
    points: [
      [CHARGING_STATION_CONFIG.northCanopyCenter[0], 5.4, CHARGING_STATION_CONFIG.northCanopyCenter[2]],
      [CHARGING_HUB[0], 6.8, CHARGING_HUB[2] - 3.2],
      [CHARGING_HUB[0], 2.4, CHARGING_HUB[2]],
    ],
  });
  routes.push({
    id: 'pv-canopy-south',
    kind: 'pv_canopy_self',
    palette: PALETTES.pv,
    radius: 0.2,
    repeat: 1.8,
    maxRefKw: 65,
    baseSpeed: 0.6,
    points: [
      [CHARGING_STATION_CONFIG.southCanopyCenter[0], 5.4, CHARGING_STATION_CONFIG.southCanopyCenter[2]],
      [CHARGING_HUB[0], 6.8, CHARGING_HUB[2] + 3.2],
      [CHARGING_HUB[0], 2.4, CHARGING_HUB[2]],
    ],
  });

  // Park Rooftop Surplus PV -> Charging Station (Gold)
  routes.push({
    id: 'pv-park-to-charging',
    kind: 'pv_to_charging',
    palette: PALETTES.pv,
    radius: 0.28,
    repeat: 2.6,
    maxRefKw: 260,
    baseSpeed: 0.62,
    points: [
      [11.2, 16.5, 4.0],
      [15.2, 14.5, 5.2],
      [CHARGING_HUB[0] - 1.0, CHARGING_HUB[1] + 0.2, CHARGING_HUB[2]],
    ],
  });

  // Park PV Surplus Export -> External Grid Tie (Gold)
  routes.push({
    id: 'pv-export-grid',
    kind: 'pv_export',
    palette: PALETTES.pv,
    radius: 0.34,
    repeat: 3.0,
    maxRefKw: 650,
    baseSpeed: 0.72,
    points: [
      [PV_SPINE_HUB[0], PV_SPINE_HUB[1], PV_SPINE_HUB[2]],
      [19.5, 16.2, -19.5],
      [GRID_HUB[0], GRID_HUB[1] + 0.3, GRID_HUB[2]],
    ],
  });

  // Ground Storage Discharge -> Charging Station (Emerald)
  routes.push({
    id: 'storage-to-charging',
    kind: 'storage_to_charging',
    palette: PALETTES.storage,
    radius: 0.32,
    repeat: 2.6,
    maxRefKw: 360,
    baseSpeed: 0.68,
    points: [
      [STORAGE_HUB[0], STORAGE_HUB[1], STORAGE_HUB[2]],
      [19.2, 9.6, -4.0],
      [CHARGING_HUB[0], CHARGING_HUB[1], CHARGING_HUB[2]],
    ],
  });

  // External Grid Import -> Charging Station (Tech Blue)
  routes.push({
    id: 'grid-to-charging',
    kind: 'grid_to_charging',
    palette: PALETTES.grid,
    radius: 0.3,
    repeat: 3.2,
    maxRefKw: 380,
    baseSpeed: 0.62,
    points: [
      [GRID_HUB[0], GRID_HUB[1], GRID_HUB[2]],
      [28.5, 10.8, -8.5],
      [24.5, 9.2, 2.0],
      [CHARGING_HUB[0] + 1.1, CHARGING_HUB[1], CHARGING_HUB[2]],
    ],
  });

  // External Grid Valley Charge -> Ground Storage Station (Tech Blue)
  routes.push({
    id: 'grid-to-storage',
    kind: 'grid_to_storage',
    palette: PALETTES.grid,
    radius: 0.34,
    repeat: 2.2,
    maxRefKw: 800,
    baseSpeed: 0.68,
    points: [
      [GRID_HUB[0], GRID_HUB[1], GRID_HUB[2]],
      [24.5, 8.2, -18.8],
      [STORAGE_HUB[0] + 1.0, STORAGE_HUB[1], STORAGE_HUB[2] - 0.6],
    ],
  });

  // VPP DR Executing: Ground Storage -> Grid Tie (Orange-Red)
  routes.push({
    id: 'dr-storage-grid',
    kind: 'dr_storage',
    palette: PALETTES.dr,
    radius: 0.38,
    repeat: 2.8,
    maxRefKw: 450,
    baseSpeed: 1.1,
    points: [
      [STORAGE_HUB[0], STORAGE_HUB[1] + 0.5, STORAGE_HUB[2]],
      [24.2, 11.4, -18.2],
      [GRID_HUB[0], GRID_HUB[1] + 0.6, GRID_HUB[2]],
    ],
  });

  // VPP DR Executing: Charging Curtailment -> Grid Tie (Orange-Red)
  routes.push({
    id: 'dr-charging-grid',
    kind: 'dr_charging',
    palette: PALETTES.dr,
    radius: 0.32,
    repeat: 3.4,
    maxRefKw: 180,
    baseSpeed: 1.05,
    points: [
      [CHARGING_HUB[0], CHARGING_HUB[1] + 0.5, CHARGING_HUB[2]],
      [26.2, 13.8, -8.5],
      [GRID_HUB[0], GRID_HUB[1] + 0.6, GRID_HUB[2]],
    ],
  });

  return routes;
}

function resolveRoutePowerKw(
  def: FlowRouteDef,
  snap: ParkTelemetrySnapshot,
  buildingMap: Map<BuildingId, ParkTelemetrySnapshot['buildings'][number]>
): number {
  const b = def.buildingId ? buildingMap.get(def.buildingId) : undefined;
  const drExecuting = snap.dr.stage === 'executing';

  switch (def.kind) {
    case 'pv_self':
      return b ? b.sourceMix.pvDirectKw : 0;

    case 'pv_to_storage': {
      if (!b || snap.storageChargeKw <= 2) return 0;
      const surplus = Math.max(0, b.pvPowerKw - b.sourceMix.pvDirectKw);
      if (surplus <= 2) return 0;
      const isPvCharging =
        snap.storage.mode === 'pv_surplus_charge' || snap.totalPvKw > snap.totalLoadKw * 0.55;
      return isPvCharging ? Math.min(surplus, snap.storageChargeKw * 0.5) : 0;
    }

    case 'pv_canopy_self':
      return snap.charging.canopyPvPowerKw;

    case 'pv_to_charging':
      return Math.max(0, snap.charging.sourceMix.pvDirectKw - snap.charging.canopyPvPowerKw);

    case 'pv_export':
      return snap.gridExportKw;

    case 'storage_to_building': {
      if (!b || snap.storageDischargeKw <= 2) return 0;
      return b.sourceMix.storageGreenKw + b.sourceMix.storageGridKw;
    }

    case 'storage_to_charging': {
      if (snap.storageDischargeKw <= 2) return 0;
      return snap.charging.sourceMix.storageGreenKw + snap.charging.sourceMix.storageGridKw;
    }

    case 'grid_to_building': {
      if (!b || snap.gridImportKw <= 2) return 0;
      return b.sourceMix.gridImportKw;
    }

    case 'grid_to_charging': {
      if (snap.gridImportKw <= 2) return 0;
      return snap.charging.sourceMix.gridImportKw;
    }

    case 'grid_to_storage': {
      if (snap.storageChargeKw <= 2 || snap.gridImportKw <= 2) return 0;
      if (snap.storage.mode === 'valley_charge') {
        return snap.storageChargeKw;
      }
      // Grid contributes when storage charges beyond available surplus PV
      const pvSurplusTotal = Math.max(0, snap.totalPvKw - snap.totalLoadKw);
      return Math.max(0, snap.storageChargeKw - pvSurplusTotal);
    }

    case 'dr_storage':
      return drExecuting ? Math.max(120, snap.dr.breakdown.storageKw) : 0;

    case 'dr_charging':
      return drExecuting ? Math.max(40, snap.dr.breakdown.chargingKw) : 0;

    case 'dr_building': {
      if (!drExecuting || !b) return 0;
      if (b.isPeakShaving || b.curtailedKw > 2) {
        return Math.max(25, b.curtailedKw);
      }
      return snap.dr.breakdown.buildingsKw > 10 ? b.upRegCapacityKw * 0.35 : 0;
    }

    default:
      return 0;
  }
}

export function EnergyFlowLines() {
  const groupRef = useRef<THREE.Group>(null);
  const meshRefs = useRef<(THREE.Mesh | null)[]>([]);
  const storageRingRef = useRef<THREE.Mesh>(null);
  const chargingRingRef = useRef<THREE.Mesh>(null);
  const gridRingRef = useRef<THREE.Mesh>(null);

  const globalOpacityRef = useRef(1);
  const buildingLookupRef = useRef(new Map<BuildingId, ParkTelemetrySnapshot['buildings'][number]>());

  const routes = useMemo<FlowRuntimeItem[]>(() => {
    const defs = buildRouteDefinitions();
    return defs.map((def, idx) => {
      const curve = new THREE.CatmullRomCurve3(
        def.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
        false,
        'catmullrom',
        0.45
      );
      const segments = def.points.length >= 4 ? 34 : 26;
      const geometry = new THREE.TubeGeometry(curve, segments, def.radius, 6, false);
      const material = new THREE.ShaderMaterial({
        vertexShader: FLOW_VERTEX_SHADER,
        fragmentShader: FLOW_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
        uniforms: {
          uColorCore: { value: def.palette.core.clone() },
          uColorPulse: { value: def.palette.pulse.clone() },
          uPhase: { value: (idx * 0.17) % 1.0 },
          uRepeat: { value: def.repeat },
          uOpacity: { value: 0 },
          uIntensity: { value: 0.7 },
        },
      });
      return {
        def,
        geometry,
        material,
        phase: (idx * 0.17) % 1.0,
        smoothedOpacity: 0,
        smoothedIntensity: 0.7,
        smoothedSpeed: def.baseSpeed,
      };
    });
  }, []);

  const ringGeo = useMemo(() => new THREE.RingGeometry(1.1, 1.55, 28), []);
  const storageRingMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#10b981',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    []
  );
  const chargingRingMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    []
  );
  const gridRingMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#3b82f6',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    []
  );

  useEffect(() => {
    return () => {
      routes.forEach((r) => {
        r.geometry.dispose();
        r.material.dispose();
      });
      ringGeo.dispose();
      storageRingMat.dispose();
      chargingRingMat.dispose();
      gridRingMat.dispose();
    };
  }, [routes, ringGeo, storageRingMat, chargingRingMat, gridRingMat]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.08);
    const { showEnergyFlow, telemetry } = useParkStore.getState();

    // Smooth global visibility fade when toggling showEnergyFlow
    const targetGlobal = showEnergyFlow ? 1.0 : 0.0;
    globalOpacityRef.current += (targetGlobal - globalOpacityRef.current) * (1 - Math.exp(-dt * 7.5));

    if (groupRef.current) {
      groupRef.current.visible = globalOpacityRef.current > 0.008;
    }
    if (globalOpacityRef.current <= 0.008) {
      return;
    }

    // Populate reusable building lookup map (no object allocation)
    const bMap = buildingLookupRef.current;
    bMap.clear();
    for (let i = 0; i < telemetry.buildings.length; i += 1) {
      const b = telemetry.buildings[i];
      bMap.set(b.id, b);
    }

    const smoothK = 1 - Math.exp(-dt * 4.2);

    for (let i = 0; i < routes.length; i += 1) {
      const item = routes[i];
      const powerKw = resolveRoutePowerKw(item.def, telemetry, bMap);

      // Power-proportional normalized load factor (0 when idle/zero power)
      const norm = powerKw > 2.0 ? Math.min(1.0, Math.sqrt(powerKw / item.def.maxRefKw)) : 0.0;
      const isDr = item.def.kind.startsWith('dr_');
      const targetOpacity =
        norm > 0 ? (isDr ? 0.62 + norm * 0.34 : 0.32 + norm * 0.58) * globalOpacityRef.current : 0.0;
      const targetSpeed = item.def.baseSpeed * (0.55 + norm * 1.15);
      const targetIntensity = isDr ? 1.15 : 0.68 + norm * 0.52;

      item.smoothedOpacity += (targetOpacity - item.smoothedOpacity) * smoothK;
      item.smoothedSpeed += (targetSpeed - item.smoothedSpeed) * smoothK;
      item.smoothedIntensity += (targetIntensity - item.smoothedIntensity) * smoothK;

      const mesh = meshRefs.current[i];
      const isVisible = item.smoothedOpacity > 0.015;
      if (mesh) {
        mesh.visible = isVisible;
      }

      if (isVisible) {
        item.phase = (item.phase + dt * item.smoothedSpeed) % 1.0;
        const u = item.material.uniforms;
        u.uPhase.value = item.phase;
        u.uOpacity.value = item.smoothedOpacity;
        u.uIntensity.value = item.smoothedIntensity;
      }
    }

    // Animate glowing junction rings at Storage, Charging, and Grid Tie hubs
    const t = state.clock.elapsedTime;
    const pulseScale = 1.0 + Math.sin(t * 2.8) * 0.12;
    const isDr = telemetry.dr.stage === 'executing';

    if (storageRingRef.current) {
      storageRingRef.current.scale.setScalar(pulseScale);
      const activeStorage = Math.abs(telemetry.storagePowerKw) > 2 || isDr;
      storageRingMat.opacity = (activeStorage ? 0.65 : 0.2) * globalOpacityRef.current;
      storageRingMat.color.copy(
        isDr
          ? PALETTES.dr.core
          : telemetry.storageDischargeKw > 2
            ? PALETTES.storage.core
            : telemetry.storage.mode === 'pv_surplus_charge'
              ? PALETTES.pv.core
              : PALETTES.grid.core
      );
    }

    if (chargingRingRef.current) {
      chargingRingRef.current.scale.setScalar(1.0 + Math.sin(t * 2.8 + 1.1) * 0.12);
      const activeCharge = telemetry.totalChargingKw > 2 || telemetry.canopyPvKw > 2 || isDr;
      chargingRingMat.opacity = (activeCharge ? 0.62 : 0.2) * globalOpacityRef.current;
      const dom = telemetry.charging.sourceMix.dominantSource;
      chargingRingMat.color.copy(
        isDr
          ? PALETTES.dr.core
          : dom === 'pv'
            ? PALETTES.pv.core
            : dom === 'storage'
              ? PALETTES.storage.core
              : PALETTES.grid.core
      );
    }

    if (gridRingRef.current) {
      gridRingRef.current.scale.setScalar(1.0 + Math.sin(t * 2.8 + 2.2) * 0.12);
      const activeGrid = telemetry.gridImportKw > 2 || telemetry.gridExportKw > 2 || isDr;
      gridRingMat.opacity = (activeGrid ? 0.68 : 0.22) * globalOpacityRef.current;
      gridRingMat.color.copy(
        isDr
          ? PALETTES.dr.core
          : telemetry.gridExportKw > 2
            ? PALETTES.pv.core
            : PALETTES.grid.core
      );
    }
  });

  return (
    <group ref={groupRef} name="energy-flow-lines">
      {routes.map((item, index) => (
        <mesh
          key={item.def.id}
          ref={(el) => {
            meshRefs.current[index] = el;
          }}
          geometry={item.geometry}
          material={item.material}
          visible={false}
          frustumCulled={false}
          renderOrder={12}
        />
      ))}

      {/* Glowing Terminal Halo Rings at Key Microgrid Junctions */}
      <mesh
        ref={storageRingRef}
        position={[STORAGE_HUB[0], STORAGE_HUB[1] - 0.1, STORAGE_HUB[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={ringGeo}
        material={storageRingMat}
        renderOrder={11}
      />
      <mesh
        ref={chargingRingRef}
        position={[CHARGING_HUB[0], CHARGING_HUB[1] - 0.1, CHARGING_HUB[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={ringGeo}
        material={chargingRingMat}
        renderOrder={11}
      />
      <mesh
        ref={gridRingRef}
        position={[GRID_HUB[0], GRID_HUB[1] - 0.1, GRID_HUB[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={ringGeo}
        material={gridRingMat}
        renderOrder={11}
      />
    </group>
  );
}

export default EnergyFlowLines;
