import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PARK_LOCATION } from '../config/parkConfig';
import { calculateSolarPosition, createDateAtParkHour } from '../services/weatherService';
import { useParkStore } from '../store/useParkStore';
import type { WeatherCondition } from '../types/vpp';
import { getMoonHaloTexture, getMoonSurfaceTexture } from './fxTextures';

const SKY_RADIUS = 580;
const STAR_RADIUS = 540;
const MOON_RADIUS = 492;
const CLOUD_PUFF_COUNT = 165;
const RAIN_DROP_COUNT = 3200;
const SNOW_FLAKE_COUNT = 2600;

interface WeatherPresetVisual {
  cloudCover: number;
  cloudThickness: number;
  cloudOpacity: number;
  sunAttenuation: number;
  moonVisibilityFactor: number;
  fogDensity: number;
  hazeStrength: number;
  skyDesat: number;
  skyBrightness: number;
  rainDensity: number;
  rainSpeed: number;
  rainLength: number;
  snowDensity: number;
  windFactor: number;
  shadowRadius: number;
  cloudTopTint: THREE.Color;
  cloudBottomTint: THREE.Color;
  fogTintOverride: THREE.Color | null;
  fogTintMix: number;
}

const WEATHER_VISUAL_PRESETS: Record<WeatherCondition, WeatherPresetVisual> = {
  sunny: {
    cloudCover: 0.22,
    cloudThickness: 0.85,
    cloudOpacity: 0.78,
    sunAttenuation: 1.0,
    moonVisibilityFactor: 1.0,
    fogDensity: 0.00105,
    hazeStrength: 0.24,
    skyDesat: 0.0,
    skyBrightness: 1.0,
    rainDensity: 0.0,
    rainSpeed: 38.0,
    rainLength: 1.6,
    snowDensity: 0.0,
    windFactor: 0.35,
    shadowRadius: 2.2,
    cloudTopTint: new THREE.Color('#ffffff'),
    cloudBottomTint: new THREE.Color('#c8ddf2'),
    fogTintOverride: null,
    fogTintMix: 0.0,
  },
  partly_cloudy: {
    cloudCover: 0.48,
    cloudThickness: 1.0,
    cloudOpacity: 0.84,
    sunAttenuation: 0.82,
    moonVisibilityFactor: 0.76,
    fogDensity: 0.00145,
    hazeStrength: 0.32,
    skyDesat: 0.14,
    skyBrightness: 0.96,
    rainDensity: 0.0,
    rainSpeed: 40.0,
    rainLength: 1.7,
    snowDensity: 0.0,
    windFactor: 0.5,
    shadowRadius: 3.0,
    cloudTopTint: new THREE.Color('#f8fbff'),
    cloudBottomTint: new THREE.Color('#b6cae0'),
    fogTintOverride: null,
    fogTintMix: 0.0,
  },
  cloudy: {
    cloudCover: 0.84,
    cloudThickness: 1.18,
    cloudOpacity: 0.9,
    sunAttenuation: 0.44,
    moonVisibilityFactor: 0.34,
    fogDensity: 0.0024,
    hazeStrength: 0.48,
    skyDesat: 0.58,
    skyBrightness: 0.82,
    rainDensity: 0.0,
    rainSpeed: 42.0,
    rainLength: 1.8,
    snowDensity: 0.0,
    windFactor: 0.65,
    shadowRadius: 4.5,
    cloudTopTint: new THREE.Color('#dce4ee'),
    cloudBottomTint: new THREE.Color('#8e9fb3'),
    fogTintOverride: new THREE.Color('#c4d0dd'),
    fogTintMix: 0.45,
  },
  fog: {
    cloudCover: 0.78,
    cloudThickness: 1.05,
    cloudOpacity: 0.72,
    sunAttenuation: 0.28,
    moonVisibilityFactor: 0.12,
    fogDensity: 0.0062,
    hazeStrength: 0.86,
    skyDesat: 0.78,
    skyBrightness: 0.84,
    rainDensity: 0.0,
    rainSpeed: 36.0,
    rainLength: 1.4,
    snowDensity: 0.0,
    windFactor: 0.18,
    shadowRadius: 5.5,
    cloudTopTint: new THREE.Color('#e2e8ef'),
    cloudBottomTint: new THREE.Color('#b2beca'),
    fogTintOverride: new THREE.Color('#d2dce6'),
    fogTintMix: 0.78,
  },
  light_rain: {
    cloudCover: 0.92,
    cloudThickness: 1.28,
    cloudOpacity: 0.92,
    sunAttenuation: 0.26,
    moonVisibilityFactor: 0.14,
    fogDensity: 0.0038,
    hazeStrength: 0.62,
    skyDesat: 0.72,
    skyBrightness: 0.68,
    rainDensity: 0.42,
    rainSpeed: 44.0,
    rainLength: 1.9,
    snowDensity: 0.0,
    windFactor: 0.82,
    shadowRadius: 5.2,
    cloudTopTint: new THREE.Color('#b7c4d3'),
    cloudBottomTint: new THREE.Color('#6f7f92'),
    fogTintOverride: new THREE.Color('#a6b6c7'),
    fogTintMix: 0.58,
  },
  heavy_rain: {
    cloudCover: 0.98,
    cloudThickness: 1.42,
    cloudOpacity: 0.95,
    sunAttenuation: 0.15,
    moonVisibilityFactor: 0.04,
    fogDensity: 0.0052,
    hazeStrength: 0.74,
    skyDesat: 0.82,
    skyBrightness: 0.52,
    rainDensity: 0.86,
    rainSpeed: 58.0,
    rainLength: 2.8,
    snowDensity: 0.0,
    windFactor: 1.35,
    shadowRadius: 6.0,
    cloudTopTint: new THREE.Color('#8e9cad'),
    cloudBottomTint: new THREE.Color('#4f5d6e'),
    fogTintOverride: new THREE.Color('#8495a8'),
    fogTintMix: 0.72,
  },
  thunderstorm: {
    cloudCover: 1.0,
    cloudThickness: 1.52,
    cloudOpacity: 0.97,
    sunAttenuation: 0.1,
    moonVisibilityFactor: 0.02,
    fogDensity: 0.0058,
    hazeStrength: 0.78,
    skyDesat: 0.86,
    skyBrightness: 0.4,
    rainDensity: 1.0,
    rainSpeed: 68.0,
    rainLength: 3.3,
    snowDensity: 0.0,
    windFactor: 1.85,
    shadowRadius: 6.5,
    cloudTopTint: new THREE.Color('#68758a'),
    cloudBottomTint: new THREE.Color('#303a4b'),
    fogTintOverride: new THREE.Color('#647285'),
    fogTintMix: 0.8,
  },
  snow: {
    cloudCover: 0.94,
    cloudThickness: 1.24,
    cloudOpacity: 0.91,
    sunAttenuation: 0.34,
    moonVisibilityFactor: 0.11,
    fogDensity: 0.0044,
    hazeStrength: 0.68,
    skyDesat: 0.68,
    skyBrightness: 0.88,
    rainDensity: 0.0,
    rainSpeed: 36.0,
    rainLength: 1.5,
    snowDensity: 1.0,
    windFactor: 0.75,
    shadowRadius: 5.0,
    cloudTopTint: new THREE.Color('#eef4fa'),
    cloudBottomTint: new THREE.Color('#b0bfd0'),
    fogTintOverride: new THREE.Color('#dce6f0'),
    fogTintMix: 0.72,
  },
};

// ===== Reference Colors for Time-of-Day Interpolation =====
const DAY_ZENITH = new THREE.Color('#2773d8');
const DAY_MID = new THREE.Color('#73b4f0');
const DAY_HORIZON = new THREE.Color('#dcedfb');
const DAY_GROUND = new THREE.Color('#b8cadb');

const TWILIGHT_ZENITH = new THREE.Color('#2a3f78');
const TWILIGHT_MID = new THREE.Color('#8e6e94');
const TWILIGHT_HORIZON = new THREE.Color('#f6b078');
const TWILIGHT_GROUND = new THREE.Color('#6e5c6b');

const NIGHT_ZENITH = new THREE.Color('#071024');
const NIGHT_MID = new THREE.Color('#12203f');
const NIGHT_HORIZON = new THREE.Color('#1d2e4f');
const NIGHT_GROUND = new THREE.Color('#0d1629');

const DAWN_GLOW = new THREE.Color('#ffad7a');
const DUSK_GLOW = new THREE.Color('#ff844b');

const DAY_SUN_COLOR = new THREE.Color('#fff7e8');
const GOLDEN_SUN_COLOR = new THREE.Color('#ffaa5c');
const MOON_LIGHT_COLOR = new THREE.Color('#a8c8ff');
const MOON_DISC_CLEAR = new THREE.Color('#f4f8ff');
const MOON_DISC_HAZY = new THREE.Color('#bfd2ea');

const DAY_HEMI_SKY = new THREE.Color('#b9dcff');
const DAY_HEMI_GROUND = new THREE.Color('#7e8c94');
const TWILIGHT_HEMI_SKY = new THREE.Color('#e6a98a');
const TWILIGHT_HEMI_GROUND = new THREE.Color('#4a4654');
const NIGHT_HEMI_SKY = new THREE.Color('#345086');
const NIGHT_HEMI_GROUND = new THREE.Color('#162033');

const LIGHTNING_COLOR = new THREE.Color('#dcecff');
const NIGHT_CLOUD_TOP = new THREE.Color('#2c3c5c');
const NIGHT_CLOUD_BOTTOM = new THREE.Color('#162036');
const NIGHT_FOG_COLOR = new THREE.Color('#142038');
const SNOW_RAIN_DAY = new THREE.Color('#d8e8f8');
const SNOW_RAIN_NIGHT = new THREE.Color('#7e9cc4');

// ===== Reusable Scratch Objects (Zero Per-Frame Allocations) =====
const tmpSunDir = new THREE.Vector3(0.4, 0.75, 0.5);
const tmpMoonDir = new THREE.Vector3(-0.4, 0.65, -0.5);
const tmpTargetZenith = new THREE.Color();
const tmpTargetMid = new THREE.Color();
const tmpTargetHorizon = new THREE.Color();
const tmpTargetGround = new THREE.Color();
const tmpTargetTwilight = new THREE.Color();
const tmpTargetSunColor = new THREE.Color();
const tmpTargetHemiSky = new THREE.Color();
const tmpTargetHemiGround = new THREE.Color();
const tmpTargetFogColor = new THREE.Color();
const tmpTargetCloudTop = new THREE.Color();
const tmpTargetCloudBottom = new THREE.Color();
const tmpTargetRainColor = new THREE.Color();
const tmpTargetSnowColor = new THREE.Color();
const tmpGray = new THREE.Color();
const tmpFlashColor = new THREE.Color();
const ORIGIN_VEC = new THREE.Vector3(0, 0, 0);

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function desaturateColor(color: THREE.Color, amount: number, brightness: number): void {
  const luma = color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
  tmpGray.setRGB(luma, luma * 1.02, luma * 1.06);
  color.lerp(tmpGray, amount);
  color.multiplyScalar(brightness);
}

// ===== Shaders =====

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uZenithColor;
uniform vec3 uMidColor;
uniform vec3 uHorizonColor;
uniform vec3 uGroundColor;
uniform vec3 uTwilightColor;
uniform vec3 uSunDir;
uniform float uSunVisibility;
uniform float uTwilightStrength;
uniform float uLightning;
uniform float uHazeStrength;
varying vec3 vWorldDir;

void main() {
  vec3 dir = normalize(vWorldDir);
  float y = dir.y;

  float upperT = clamp(y, 0.0, 1.0);
  vec3 skyCol = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.26, upperT));
  skyCol = mix(skyCol, uZenithColor, smoothstep(0.20, 0.86, upperT));

  float lowerT = smoothstep(0.0, -0.16, y);
  skyCol = mix(skyCol, uGroundColor, lowerT);

  float horizonBand = exp(-abs(y) * 8.5);
  skyCol = mix(skyCol, uHorizonColor, horizonBand * uHazeStrength);

  vec3 sunDir = normalize(uSunDir);
  float sunDot = max(dot(dir, sunDir), 0.0);
  vec2 horizDir = normalize(dir.xz + vec2(1e-5));
  vec2 sunHoriz = normalize(sunDir.xz + vec2(1e-5));
  float azAlign = pow(max(dot(horizDir, sunHoriz), 0.0), 2.0);
  float twilightBand = exp(-max(y, 0.0) * 6.0) * (0.32 + 0.68 * azAlign) * uTwilightStrength;
  skyCol = mix(skyCol, uTwilightColor, clamp(twilightBand, 0.0, 0.84));

  if (uSunVisibility > 0.001) {
    float aboveH = smoothstep(-0.025, 0.04, y);
    float wideHalo = pow(sunDot, 9.0) * 0.24;
    float tightHalo = pow(sunDot, 110.0) * 0.68;
    float sunDisc = smoothstep(0.9991, 0.99968, sunDot) * 2.25;
    vec3 sunTint = mix(vec3(1.0, 0.97, 0.90), vec3(1.0, 0.72, 0.40), uTwilightStrength * 0.85);
    skyCol += sunTint * (wideHalo + tightHalo + sunDisc) * uSunVisibility * aboveH;
  }

  float flashMask = smoothstep(-0.04, 0.55, y);
  skyCol += vec3(0.58, 0.72, 0.96) * uLightning * (0.4 + 0.6 * flashMask);

  gl_FragColor = vec4(skyCol, 1.0);
}
`;

const STAR_VERTEX_SHADER = /* glsl */ `
attribute vec3 aStarColor;
attribute vec3 aStarParams; // x: size, y: phase, z: speed
uniform float uTime;
uniform float uOpacity;
varying vec3 vColor;
varying float vTwinkle;

void main() {
  vColor = aStarColor;
  vTwinkle = 0.62 + 0.38 * sin(uTime * aStarParams.z + aStarParams.y);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
  gl_PointSize = aStarParams.x * (uOpacity > 0.005 ? 1.0 : 0.0);
}
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
uniform float uOpacity;
varying vec3 vColor;
varying float vTwinkle;

void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  float alpha = smoothstep(0.5, 0.08, d) * uOpacity * vTwinkle;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(vColor, alpha);
}
`;

const CLOUD_VERTEX_SHADER = /* glsl */ `
attribute vec3 aBasePos;
attribute vec3 aScale;
attribute float aThreshold;
attribute float aShade;

uniform vec2 uDrift;
uniform float uCloudCover;
uniform float uThickness;

varying vec3 vNormalDir;
varying float vShade;
varying float vEdgeFade;
varying float vDist;

void main() {
  float vis = smoothstep(aThreshold - 0.16, aThreshold + 0.16, uCloudCover);
  vec2 wrappedXZ = mod(aBasePos.xz + uDrift + 280.0, 560.0) - 280.0;

  float edgeX = smoothstep(280.0, 225.0, abs(wrappedXZ.x));
  float edgeZ = smoothstep(280.0, 225.0, abs(wrappedXZ.y));
  float borderFade = edgeX * edgeZ;
  float finalScale = vis * borderFade;

  vec3 puffScale = vec3(
    aScale.x * (0.85 + 0.25 * uCloudCover),
    aScale.y * uThickness,
    aScale.z * (0.85 + 0.25 * uCloudCover)
  ) * finalScale;

  vec3 worldPos = vec3(wrappedXZ.x, aBasePos.y, wrappedXZ.y) + position * puffScale;
  vNormalDir = normalize(normal);
  vShade = aShade;
  vEdgeFade = borderFade;

  vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
  vDist = length(mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uCloudTopColor;
uniform vec3 uCloudBottomColor;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uCloudOpacity;
uniform float uTwilightStrength;
uniform float uLightning;

varying vec3 vNormalDir;
varying float vShade;
varying float vEdgeFade;
varying float vDist;

void main() {
  vec3 n = normalize(vNormalDir);
  float upLight = clamp(n.y * 0.55 + 0.45, 0.0, 1.0);
  float sunLight = max(dot(n, normalize(uSunDir)), 0.0) * 0.38;
  float lit = clamp(upLight + sunLight + (vShade - 0.5) * 0.12, 0.0, 1.0);

  vec3 col = mix(uCloudBottomColor, uCloudTopColor, lit);

  vec3 warmRim = vec3(1.0, 0.66, 0.38);
  col = mix(col, warmRim, uTwilightStrength * pow(max(sunLight, 0.0), 1.4) * 0.55);

  col += vec3(0.55, 0.72, 0.98) * uLightning * (0.45 + 0.55 * (1.0 - upLight));

  float distFade = smoothstep(140.0, 460.0, vDist);
  col = mix(col, uFogColor, distFade * 0.72);

  float alpha = uCloudOpacity * vEdgeFade * (1.0 - distFade * 0.45);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const RAIN_VERTEX_SHADER = /* glsl */ `
attribute vec2 aCorner;
attribute vec3 aSeedPos;
attribute vec4 aParams; // x: id, y: speedScale, z: lenScale, w: alphaScale

uniform float uTime;
uniform float uRainDensity;
uniform float uFallSpeed;
uniform float uStreakLength;
uniform vec2 uWindVec;
uniform vec3 uCameraPos;

varying vec2 vCorner;
varying float vAlpha;

void main() {
  vCorner = aCorner;
  if (aParams.x > uRainDensity || uRainDensity < 0.005) {
    vAlpha = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float boxXZ = 210.0;
  float halfXZ = 105.0;
  float boxY = 110.0;

  float fallT = uTime * uFallSpeed * aParams.y;
  vec2 driftXZ = uWindVec * fallT * 0.28;
  vec2 relXZ = mod(aSeedPos.xz + driftXZ - uCameraPos.xz + halfXZ, boxXZ) - halfXZ;
  float worldY = mod(aSeedPos.y - fallT, boxY);

  vec3 center = vec3(uCameraPos.x + relXZ.x, worldY, uCameraPos.z + relXZ.y);
  vec3 fallDir = normalize(vec3(uWindVec.x * 0.34, -1.0, uWindVec.y * 0.34));

  vec3 toCam = cameraPosition - center;
  float dist = length(toCam);
  vec3 viewDir = toCam / max(dist, 0.001);
  vec3 side = normalize(cross(fallDir, viewDir));

  float halfLen = uStreakLength * aParams.z;
  float halfWid = 0.062 + uRainDensity * 0.036;
  vec3 worldPos = center + side * (aCorner.x * halfWid) - fallDir * (aCorner.y * halfLen);

  float nearFade = smoothstep(3.5, 11.0, dist);
  float farFade = smoothstep(125.0, 48.0, dist);
  float groundFade = smoothstep(0.0, 2.0, worldY);
  float densityBoost = smoothstep(aParams.x - 0.05, aParams.x + 0.08, uRainDensity);
  vAlpha = aParams.w * nearFade * farFade * groundFade * densityBoost;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const RAIN_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uRainColor;
uniform float uLightning;

varying vec2 vCorner;
varying float vAlpha;

void main() {
  float radial = 1.0 - abs(vCorner.x);
  float lengthwise = smoothstep(-1.0, -0.15, vCorner.y) * smoothstep(1.0, 0.05, vCorner.y);
  float alpha = radial * lengthwise * vAlpha * 0.82;
  if (alpha < 0.015) discard;
  vec3 col = uRainColor * 1.15 + vec3(0.32, 0.42, 0.58) * uLightning;
  gl_FragColor = vec4(col, alpha);
}
`;

const SNOW_VERTEX_SHADER = /* glsl */ `
attribute vec3 aSeedPos;
attribute vec4 aParams; // x: id, y: speedScale, z: size, w: phase

uniform float uTime;
uniform float uSnowDensity;
uniform vec2 uWindVec;
uniform vec3 uCameraPos;

varying float vAlpha;

void main() {
  if (aParams.x > uSnowDensity || uSnowDensity < 0.005) {
    vAlpha = 0.0;
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float boxXZ = 200.0;
  float halfXZ = 100.0;
  float boxY = 95.0;

  float fallSpeed = 3.0 + aParams.y * 2.5;
  float worldY = mod(aSeedPos.y - uTime * fallSpeed, boxY);

  float flutterX = sin(uTime * (0.9 + aParams.y * 0.6) + aParams.w) * 2.2
                 + cos(uTime * 0.45 + aParams.w * 1.7) * 1.1;
  float flutterZ = cos(uTime * (0.85 + aParams.y * 0.5) + aParams.w * 1.3) * 2.0;

  vec2 windDrift = uWindVec * uTime * 1.65;
  vec2 rawXZ = aSeedPos.xz + windDrift + vec2(flutterX, flutterZ);
  vec2 relXZ = mod(rawXZ - uCameraPos.xz + halfXZ, boxXZ) - halfXZ;

  vec3 worldPos = vec3(uCameraPos.x + relXZ.x, worldY, uCameraPos.z + relXZ.y);
  vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
  float dist = max(1.0, -mvPos.z);

  float nearFade = smoothstep(3.0, 9.0, dist);
  float farFade = smoothstep(120.0, 42.0, dist);
  float groundFade = smoothstep(0.0, 2.5, worldY);
  float densityFade = smoothstep(aParams.x - 0.05, aParams.x + 0.12, uSnowDensity);
  vAlpha = nearFade * farFade * groundFade * densityFade * 0.88;

  gl_PointSize = clamp(aParams.z * (260.0 / dist), 1.6, 10.5);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SNOW_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSnowColor;
varying float vAlpha;

void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  float soft = smoothstep(0.5, 0.12, d);
  float alpha = soft * vAlpha;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(uSnowColor, alpha);
}
`;

// ===== Procedural Geometry Builders =====

function createStarfieldGeometry(): THREE.BufferGeometry {
  const rand = seededRandom(245308);
  const count = 460;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const params = new Float32Array(count * 3);

  const palette = [
    new THREE.Color('#ffffff'),
    new THREE.Color('#dbeafe'),
    new THREE.Color('#fef3c7'),
    new THREE.Color('#c7d2fe'),
  ];

  for (let i = 0; i < count; i += 1) {
    const theta = rand() * Math.PI * 2;
    const sinPhi = 0.07 + rand() * 0.92;
    const cosPhi = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));

    positions[i * 3] = STAR_RADIUS * cosPhi * Math.cos(theta);
    positions[i * 3 + 1] = STAR_RADIUS * sinPhi;
    positions[i * 3 + 2] = STAR_RADIUS * cosPhi * Math.sin(theta);

    const c = palette[Math.floor(rand() * palette.length)];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;

    params[i * 3] = 1.6 + rand() * 2.6;
    params[i * 3 + 1] = rand() * Math.PI * 2;
    params[i * 3 + 2] = 0.8 + rand() * 2.2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aStarColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aStarParams', new THREE.BufferAttribute(params, 3));
  return geo;
}

function createInstancedCloudGeometry(): THREE.InstancedBufferGeometry {
  const baseSphere = new THREE.IcosahedronGeometry(1, 2);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseSphere.index;
  instGeo.attributes.position = baseSphere.attributes.position;
  instGeo.attributes.normal = baseSphere.attributes.normal;
  instGeo.instanceCount = CLOUD_PUFF_COUNT;

  const rand = seededRandom(1113019);
  const basePos = new Float32Array(CLOUD_PUFF_COUNT * 3);
  const scales = new Float32Array(CLOUD_PUFF_COUNT * 3);
  const thresholds = new Float32Array(CLOUD_PUFF_COUNT);
  const shades = new Float32Array(CLOUD_PUFF_COUNT);

  const clusterCount = 33;
  let idx = 0;

  for (let c = 0; c < clusterCount && idx < CLOUD_PUFF_COUNT; c += 1) {
    const cx = (rand() - 0.5) * 520;
    const cy = 96 + rand() * 38;
    const cz = (rand() - 0.5) * 520;
    const clusterThreshold = (c / clusterCount) * 0.86 + 0.04;
    const puffsInCluster = 5;

    for (let p = 0; p < puffsInCluster && idx < CLOUD_PUFF_COUNT; p += 1) {
      const isCore = p === 0;
      const angle = (p / puffsInCluster) * Math.PI * 2 + rand() * 0.9;
      const dist = isCore ? 0 : 9 + rand() * 14;

      basePos[idx * 3] = cx + Math.cos(angle) * dist;
      basePos[idx * 3 + 1] = cy + (isCore ? 2.4 : (rand() - 0.5) * 3.8);
      basePos[idx * 3 + 2] = cz + Math.sin(angle) * dist;

      scales[idx * 3] = isCore ? 18 + rand() * 12 : 11 + rand() * 11;
      scales[idx * 3 + 1] = isCore ? 6.5 + rand() * 3.5 : 4.2 + rand() * 3.2;
      scales[idx * 3 + 2] = isCore ? 15 + rand() * 10 : 10 + rand() * 10;

      thresholds[idx] = clamp(clusterThreshold + (isCore ? -0.02 : rand() * 0.09), 0.02, 0.96);
      shades[idx] = rand();
      idx += 1;
    }
  }

  instGeo.setAttribute('aBasePos', new THREE.InstancedBufferAttribute(basePos, 3));
  instGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 3));
  instGeo.setAttribute('aThreshold', new THREE.InstancedBufferAttribute(thresholds, 1));
  instGeo.setAttribute('aShade', new THREE.InstancedBufferAttribute(shades, 1));
  instGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 115, 0), 480);

  return instGeo;
}

function createRainGeometry(): THREE.BufferGeometry {
  const rand = seededRandom(88421);
  const vertCount = RAIN_DROP_COUNT * 4;
  const indexCount = RAIN_DROP_COUNT * 6;

  const positions = new Float32Array(vertCount * 3);
  const corners = new Float32Array(vertCount * 2);
  const seedPos = new Float32Array(vertCount * 3);
  const params = new Float32Array(vertCount * 4);
  const indices = new Uint32Array(indexCount);

  const cornerCoords = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  for (let i = 0; i < RAIN_DROP_COUNT; i += 1) {
    const sx = rand() * 210;
    const sy = rand() * 110;
    const sz = rand() * 210;

    const dropId = i / RAIN_DROP_COUNT;
    const speedScale = 0.8 + rand() * 0.45;
    const lenScale = 0.75 + rand() * 0.55;
    const alphaScale = 0.52 + rand() * 0.48;

    const vBase = i * 4;
    for (let c = 0; c < 4; c += 1) {
      const vi = vBase + c;
      positions[vi * 3] = 0;
      positions[vi * 3 + 1] = 0;
      positions[vi * 3 + 2] = 0;

      corners[vi * 2] = cornerCoords[c][0];
      corners[vi * 2 + 1] = cornerCoords[c][1];

      seedPos[vi * 3] = sx;
      seedPos[vi * 3 + 1] = sy;
      seedPos[vi * 3 + 2] = sz;

      params[vi * 4] = dropId;
      params[vi * 4 + 1] = speedScale;
      params[vi * 4 + 2] = lenScale;
      params[vi * 4 + 3] = alphaScale;
    }

    const iBase = i * 6;
    indices[iBase] = vBase;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase;
    indices[iBase + 4] = vBase + 2;
    indices[iBase + 5] = vBase + 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  geo.setAttribute('aSeedPos', new THREE.BufferAttribute(seedPos, 3));
  geo.setAttribute('aParams', new THREE.BufferAttribute(params, 4));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 45, 0), 400);
  return geo;
}

function createSnowGeometry(): THREE.BufferGeometry {
  const rand = seededRandom(55917);
  const positions = new Float32Array(SNOW_FLAKE_COUNT * 3);
  const seedPos = new Float32Array(SNOW_FLAKE_COUNT * 3);
  const params = new Float32Array(SNOW_FLAKE_COUNT * 4);

  for (let i = 0; i < SNOW_FLAKE_COUNT; i += 1) {
    const sx = rand() * 200;
    const sy = rand() * 95;
    const sz = rand() * 200;

    positions[i * 3] = 0;
    positions[i * 3 + 1] = 0;
    positions[i * 3 + 2] = 0;

    seedPos[i * 3] = sx;
    seedPos[i * 3 + 1] = sy;
    seedPos[i * 3 + 2] = sz;

    params[i * 4] = i / SNOW_FLAKE_COUNT;
    params[i * 4 + 1] = rand();
    params[i * 4 + 2] = 1.6 + rand() * 2.8;
    params[i * 4 + 3] = rand() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeedPos', new THREE.BufferAttribute(seedPos, 3));
  geo.setAttribute('aParams', new THREE.BufferAttribute(params, 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 45, 0), 400);
  return geo;
}

export function WeatherSkySystem() {
  const { scene, camera } = useThree();
  const qualityMode = useParkStore((s) => s.qualityMode);

  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const fillLightRef = useRef<THREE.DirectionalLight>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight>(null);
  const ambientLightRef = useRef<THREE.AmbientLight>(null);
  const cloudMeshRef = useRef<THREE.Mesh>(null);
  const starPointsRef = useRef<THREE.Points>(null);
  const moonGroupRef = useRef<THREE.Group>(null);
  const moonDiscMeshRef = useRef<THREE.Mesh>(null);
  const moonHaloMeshRef = useRef<THREE.Mesh>(null);
  const rainMeshRef = useRef<THREE.Mesh>(null);
  const snowPointsRef = useRef<THREE.Points>(null);

  // Smooth interpolated state machine stored entirely in refs (zero React re-renders)
  const simRef = useRef({
    initialized: false,
    elapsed: 0,
    driftX: 0,
    driftZ: 0,
    sunDir: new THREE.Vector3(0.45, 0.72, 0.52),
    moonDir: new THREE.Vector3(-0.42, 0.58, -0.52),
    sunLightDir: new THREE.Vector3(0.45, 0.72, 0.52),
    cloudCover: 0.35,
    cloudThickness: 0.95,
    cloudOpacity: 0.8,
    sunVisibility: 0.85,
    moonVisibility: 0.0,
    twilightStrength: 0.0,
    hazeStrength: 0.28,
    fogDensity: 0.0014,
    rainDensity: 0.0,
    rainSpeed: 42.0,
    rainLength: 1.8,
    snowDensity: 0.0,
    starOpacity: 0.0,
    dirIntensity: 2.2,
    fillIntensity: 0.32,
    hemiIntensity: 0.88,
    ambientIntensity: 0.24,
    shadowRadius: 2.8,
    windX: 1.6,
    windZ: 0.8,
    // Dual-pulse thunderstorm lightning state
    lightningCooldown: 4.5,
    lightningActive: false,
    lightningElapsed: 0,
    lightningValue: 0,
  });

  // Geometries & ShaderMaterials (created once & cleanly disposed on unmount)
  const skyGeo = useMemo(() => new THREE.SphereGeometry(SKY_RADIUS, 32, 20), []);
  const starGeo = useMemo(() => createStarfieldGeometry(), []);
  const moonGeo = useMemo(() => new THREE.SphereGeometry(15.2, 32, 24), []);
  const moonHaloGeo = useMemo(() => new THREE.PlaneGeometry(88, 88), []);
  const cloudGeo = useMemo(() => createInstancedCloudGeometry(), []);
  const rainGeo = useMemo(() => createRainGeometry(), []);
  const snowGeo = useMemo(() => createSnowGeometry(), []);

  const moonMat = useMemo(() => {
    const surfaceTex = getMoonSurfaceTexture();
    return new THREE.MeshBasicMaterial({
      map: surfaceTex,
      color: MOON_DISC_CLEAR.clone(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
  }, []);

  const moonHaloMat = useMemo(() => {
    const haloTex = getMoonHaloTexture();
    return new THREE.MeshBasicMaterial({
      map: haloTex,
      color: '#dbeafe',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
  }, []);

  const skyMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERTEX_SHADER,
        fragmentShader: SKY_FRAGMENT_SHADER,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uZenithColor: { value: DAY_ZENITH.clone() },
          uMidColor: { value: DAY_MID.clone() },
          uHorizonColor: { value: DAY_HORIZON.clone() },
          uGroundColor: { value: DAY_GROUND.clone() },
          uTwilightColor: { value: DUSK_GLOW.clone() },
          uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52) },
          uSunVisibility: { value: 0.9 },
          uTwilightStrength: { value: 0.0 },
          uLightning: { value: 0.0 },
          uHazeStrength: { value: 0.28 },
        },
      }),
    []
  );

  const starMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: STAR_VERTEX_SHADER,
        fragmentShader: STAR_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
        },
      }),
    []
  );

  const cloudMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CLOUD_VERTEX_SHADER,
        fragmentShader: CLOUD_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: true,
        fog: false,
        uniforms: {
          uDrift: { value: new THREE.Vector2(0, 0) },
          uCloudCover: { value: 0.35 },
          uThickness: { value: 0.95 },
          uCloudTopColor: { value: new THREE.Color('#ffffff') },
          uCloudBottomColor: { value: new THREE.Color('#c4d8ee') },
          uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52) },
          uFogColor: { value: DAY_HORIZON.clone() },
          uCloudOpacity: { value: 0.8 },
          uTwilightStrength: { value: 0.0 },
          uLightning: { value: 0.0 },
        },
      }),
    []
  );

  const rainMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: RAIN_VERTEX_SHADER,
        fragmentShader: RAIN_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uRainDensity: { value: 0 },
          uFallSpeed: { value: 44 },
          uStreakLength: { value: 2.0 },
          uWindVec: { value: new THREE.Vector2(1.5, 0.8) },
          uCameraPos: { value: new THREE.Vector3() },
          uRainColor: { value: SNOW_RAIN_DAY.clone() },
          uLightning: { value: 0 },
        },
      }),
    []
  );

  const snowMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SNOW_VERTEX_SHADER,
        fragmentShader: SNOW_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uSnowDensity: { value: 0 },
          uWindVec: { value: new THREE.Vector2(1.2, 0.6) },
          uCameraPos: { value: new THREE.Vector3() },
          uSnowColor: { value: new THREE.Color('#f4f8ff') },
        },
      }),
    []
  );

  const fogInstance = useMemo(() => new THREE.FogExp2('#d5e6f7', 0.0014), []);

  useEffect(() => {
    scene.fog = fogInstance;
    return () => {
      if (scene.fog === fogInstance) {
        scene.fog = null;
      }
      skyGeo.dispose();
      starGeo.dispose();
      moonGeo.dispose();
      moonHaloGeo.dispose();
      cloudGeo.dispose();
      rainGeo.dispose();
      snowGeo.dispose();
      skyMat.dispose();
      starMat.dispose();
      moonMat.dispose();
      moonHaloMat.dispose();
      cloudMat.dispose();
      rainMat.dispose();
      snowMat.dispose();
    };
  }, [
    scene,
    fogInstance,
    skyGeo,
    starGeo,
    moonGeo,
    moonHaloGeo,
    cloudGeo,
    rainGeo,
    snowGeo,
    skyMat,
    starMat,
    moonMat,
    moonHaloMat,
    cloudMat,
    rainMat,
    snowMat,
  ]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.08);
    const st = simRef.current;
    st.elapsed += dt;

    const store = useParkStore.getState();
    const { simulatedHour, telemetry } = store;
    const weather = telemetry.weather;
    const condition = weather.condition;
    const preset = WEATHER_VISUAL_PRESETS[condition] ?? WEATHER_VISUAL_PRESETS.partly_cloudy;

    // 1. Astronomical solar & complementary lunar trajectory
    const simDate = createDateAtParkHour(simulatedHour);
    const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, simDate);
    tmpSunDir.set(solar.sunVector[0], solar.sunVector[1], solar.sunVector[2]).normalize();

    // 互补天文月轨：日落后从东偏北升起，午夜高悬中天，清晨西落（略偏北西以便俯瞰与园区漫游赏月）
    const moonAltRad = clamp(-solar.altitudeRad * 0.9 + 0.08, -0.78, 1.08);
    const moonAzRad = solar.azimuthRad + Math.PI + 0.58;
    const cosMoonAlt = Math.cos(moonAltRad);
    tmpMoonDir
      .set(
        -cosMoonAlt * Math.sin(moonAzRad),
        Math.sin(moonAltRad),
        cosMoonAlt * Math.cos(moonAzRad)
      )
      .normalize();

    const altDeg = solar.altitudeDeg;
    const dayFactor = smoothstep(-5.5, 11.5, altDeg);
    const nightFactor = 1.0 - smoothstep(-8.5, 2.5, altDeg);
    const rawTwilight = Math.exp(-Math.pow((altDeg - 2.0) / 7.5, 2));
    const twilightFactor = rawTwilight * (1.0 - preset.skyDesat * 0.72);
    const isAfternoon = simulatedHour >= 12;

    // 2. Compose target sky gradient (Night -> Twilight -> Day -> Weather modulation)
    tmpTargetZenith.copy(NIGHT_ZENITH).lerp(DAY_ZENITH, dayFactor);
    tmpTargetMid.copy(NIGHT_MID).lerp(DAY_MID, dayFactor);
    tmpTargetHorizon.copy(NIGHT_HORIZON).lerp(DAY_HORIZON, dayFactor);
    tmpTargetGround.copy(NIGHT_GROUND).lerp(DAY_GROUND, dayFactor);

    tmpTargetZenith.lerp(TWILIGHT_ZENITH, twilightFactor * 0.55);
    tmpTargetMid.lerp(TWILIGHT_MID, twilightFactor * 0.65);
    tmpTargetHorizon.lerp(TWILIGHT_HORIZON, twilightFactor * 0.85);
    tmpTargetGround.lerp(TWILIGHT_GROUND, twilightFactor * 0.5);

    const weatherBrightDay = 1.0 - (1.0 - preset.skyBrightness) * (0.35 + 0.65 * dayFactor);
    desaturateColor(tmpTargetZenith, preset.skyDesat * (0.4 + 0.6 * dayFactor), weatherBrightDay);
    desaturateColor(tmpTargetMid, preset.skyDesat * (0.45 + 0.55 * dayFactor), weatherBrightDay);
    desaturateColor(tmpTargetHorizon, preset.skyDesat * (0.5 + 0.5 * dayFactor), weatherBrightDay);
    desaturateColor(tmpTargetGround, preset.skyDesat * 0.6, weatherBrightDay);

    tmpTargetTwilight.copy(isAfternoon ? DUSK_GLOW : DAWN_GLOW);

    // 3. Target fog color & density
    tmpTargetFogColor.copy(tmpTargetHorizon);
    if (preset.fogTintOverride) {
      tmpTargetFogColor.lerp(preset.fogTintOverride, preset.fogTintMix * (0.35 + 0.65 * dayFactor));
    }
    tmpTargetFogColor.lerp(NIGHT_FOG_COLOR, nightFactor * 0.72);
    const targetFogDensity = preset.fogDensity * (1.0 + nightFactor * 0.18);

    // 4. Target cloud look (sync with live cloudCover + preset floor)
    const liveCloudRatio = clamp(weather.cloudCover / 100, 0, 1);
    const targetCloudCover = clamp(preset.cloudCover * 0.72 + liveCloudRatio * 0.28, 0.08, 1.0);
    tmpTargetCloudTop.copy(preset.cloudTopTint);
    tmpTargetCloudBottom.copy(preset.cloudBottomTint);
    if (twilightFactor > 0.05) {
      tmpTargetCloudTop.lerp(tmpTargetTwilight, twilightFactor * 0.48);
      tmpTargetCloudBottom.lerp(TWILIGHT_MID, twilightFactor * 0.35);
    }
    tmpTargetCloudTop.lerp(NIGHT_CLOUD_TOP, nightFactor * 0.88);
    tmpTargetCloudBottom.lerp(NIGHT_CLOUD_BOTTOM, nightFactor * 0.9);

    // 5. Target lighting (Sun during day, realistic clear-to-hazy moonlight at night)
    const sunAbove = smoothstep(-2.0, 8.0, altDeg);
    const targetSunVis = sunAbove * preset.sunAttenuation;

    // 明月可见度：地平线以上 × 暮夜显隐 × 实时云量/天气衰减
    const moonAbove = smoothstep(-0.02, 0.14, tmpMoonDir.y);
    const moonDuskFade = smoothstep(5.5, -5.5, altDeg);
    const cloudTransmittance = clamp(1.0 - liveCloudRatio * 0.78, 0.14, 1.0);
    const targetMoonVis =
      moonAbove *
      moonDuskFade *
      clamp(preset.moonVisibilityFactor * (0.58 + 0.42 * cloudTransmittance), 0, 1);

    tmpTargetSunColor.copy(DAY_SUN_COLOR).lerp(GOLDEN_SUN_COLOR, twilightFactor * 0.85);
    tmpTargetSunColor.lerp(MOON_LIGHT_COLOR, nightFactor);

    const dayDirPower = (0.55 + 2.35 * smoothstep(0.0, 42.0, altDeg)) * preset.sunAttenuation;
    // 清冷月光主光源：晴夜给予柔和立体高光与轻影，阴雨夜柔和收敛
    const nightMoonPower = 0.2 + 0.28 * targetMoonVis;
    const targetDirIntensity = dayDirPower * dayFactor + nightMoonPower * nightFactor;

    const targetFillIntensity =
      (0.34 * dayFactor + (0.14 + 0.1 * targetMoonVis) * nightFactor) *
      (0.65 + 0.35 * preset.sunAttenuation);
    const targetHemiIntensity =
      (0.74 + (1.0 - preset.sunAttenuation) * 0.28) * dayFactor +
      (0.32 + 0.1 * targetMoonVis) * nightFactor;
    const targetAmbientIntensity =
      (0.22 + (1.0 - preset.sunAttenuation) * 0.16) * dayFactor +
      (0.17 + 0.05 * targetMoonVis) * nightFactor;

    tmpTargetHemiSky.copy(NIGHT_HEMI_SKY).lerp(DAY_HEMI_SKY, dayFactor);
    tmpTargetHemiSky.lerp(TWILIGHT_HEMI_SKY, twilightFactor * 0.65);
    desaturateColor(tmpTargetHemiSky, preset.skyDesat * 0.55, 0.78 + 0.22 * preset.skyBrightness);

    tmpTargetHemiGround.copy(NIGHT_HEMI_GROUND).lerp(DAY_HEMI_GROUND, dayFactor);
    tmpTargetHemiGround.lerp(TWILIGHT_HEMI_GROUND, twilightFactor * 0.5);

    const targetStarOpacity =
      nightFactor * clamp(1.0 - targetCloudCover * 1.05, 0.0, 1.0) * (condition === 'fog' ? 0.15 : 0.92);

    const windSpeed = Math.max(1.0, weather.windSpeed || 2.5);
    const targetWindX = (0.8 + windSpeed * 0.26) * preset.windFactor;
    const targetWindZ = (0.4 + windSpeed * 0.14) * preset.windFactor;

    tmpTargetRainColor.copy(SNOW_RAIN_DAY).lerp(SNOW_RAIN_NIGHT, nightFactor * 0.78);
    tmpTargetSnowColor.set('#f4f9ff').lerp(SNOW_RAIN_NIGHT, nightFactor * 0.48);

    // 6. Smooth exponential interpolation (~1.6s settling time, instant on very first frame)
    const lerpAlpha = st.initialized ? 1 - Math.exp(-dt * 1.9) : 1.0;
    const fastLerp = st.initialized ? 1 - Math.exp(-dt * 3.8) : 1.0;
    st.initialized = true;

    st.sunDir.lerp(tmpSunDir, fastLerp).normalize();
    st.moonDir.lerp(tmpMoonDir, fastLerp).normalize();

    // Directional light smoothly switches from sun trajectory to elevated moon trajectory after sunset
    const useMoonLight = nightFactor > 0.55 && st.moonDir.y > 0.12;
    const lightTargetX = useMoonLight ? st.moonDir.x : nightFactor > 0.55 ? -0.42 : st.sunDir.x;
    const lightTargetY = useMoonLight
      ? Math.max(0.28, st.moonDir.y)
      : nightFactor > 0.55
        ? 0.72
        : Math.max(0.16, st.sunDir.y);
    const lightTargetZ = useMoonLight ? st.moonDir.z : nightFactor > 0.55 ? -0.46 : st.sunDir.z;
    st.sunLightDir.x += (lightTargetX - st.sunLightDir.x) * lerpAlpha;
    st.sunLightDir.y += (lightTargetY - st.sunLightDir.y) * lerpAlpha;
    st.sunLightDir.z += (lightTargetZ - st.sunLightDir.z) * lerpAlpha;
    st.sunLightDir.normalize();

    st.cloudCover += (targetCloudCover - st.cloudCover) * lerpAlpha;
    st.cloudThickness += (preset.cloudThickness - st.cloudThickness) * lerpAlpha;
    st.cloudOpacity += (preset.cloudOpacity - st.cloudOpacity) * lerpAlpha;
    st.sunVisibility += (targetSunVis - st.sunVisibility) * lerpAlpha;
    st.moonVisibility += (targetMoonVis - st.moonVisibility) * lerpAlpha;
    st.twilightStrength += (twilightFactor - st.twilightStrength) * lerpAlpha;
    st.hazeStrength += (preset.hazeStrength - st.hazeStrength) * lerpAlpha;
    st.fogDensity += (targetFogDensity - st.fogDensity) * lerpAlpha;
    st.rainDensity += (preset.rainDensity - st.rainDensity) * lerpAlpha;
    st.rainSpeed += (preset.rainSpeed - st.rainSpeed) * lerpAlpha;
    st.rainLength += (preset.rainLength - st.rainLength) * lerpAlpha;
    st.snowDensity += (preset.snowDensity - st.snowDensity) * lerpAlpha;
    st.starOpacity += (targetStarOpacity - st.starOpacity) * lerpAlpha;
    st.dirIntensity += (targetDirIntensity - st.dirIntensity) * lerpAlpha;
    st.fillIntensity += (targetFillIntensity - st.fillIntensity) * lerpAlpha;
    st.hemiIntensity += (targetHemiIntensity - st.hemiIntensity) * lerpAlpha;
    st.ambientIntensity += (targetAmbientIntensity - st.ambientIntensity) * lerpAlpha;
    st.shadowRadius += (preset.shadowRadius - st.shadowRadius) * lerpAlpha;
    st.windX += (targetWindX - st.windX) * lerpAlpha;
    st.windZ += (targetWindZ - st.windZ) * lerpAlpha;

    // 7. Dual-pulse thunderstorm lightning controller (4..9s random intervals)
    if (condition === 'thunderstorm') {
      if (!st.lightningActive) {
        st.lightningCooldown -= dt;
        if (st.lightningCooldown <= 0) {
          st.lightningActive = true;
          st.lightningElapsed = 0;
          st.lightningCooldown = 4.0 + Math.random() * 5.0;
        }
        st.lightningValue *= Math.exp(-dt * 12);
      } else {
        st.lightningElapsed += dt;
        const t = st.lightningElapsed;
        if (t < 0.04) {
          st.lightningValue = t / 0.04;
        } else if (t < 0.16) {
          st.lightningValue = 1.0 - ((t - 0.04) / 0.12) * 0.85;
        } else if (t < 0.21) {
          st.lightningValue = 0.15 + ((t - 0.16) / 0.05) * 1.15;
        } else if (t < 0.54) {
          st.lightningValue = 1.3 * Math.exp(-(t - 0.21) * 9.5);
        } else {
          st.lightningActive = false;
          st.lightningValue = 0;
        }
      }
    } else {
      st.lightningActive = false;
      st.lightningValue *= Math.exp(-dt * 10);
      if (st.lightningValue < 0.001) st.lightningValue = 0;
    }

    const flash = st.lightningValue;

    // 8. Push uniforms directly to GPU shaders (zero React state updates)
    skyMat.uniforms.uZenithColor.value.lerp(tmpTargetZenith, lerpAlpha);
    skyMat.uniforms.uMidColor.value.lerp(tmpTargetMid, lerpAlpha);
    skyMat.uniforms.uHorizonColor.value.lerp(tmpTargetHorizon, lerpAlpha);
    skyMat.uniforms.uGroundColor.value.lerp(tmpTargetGround, lerpAlpha);
    skyMat.uniforms.uTwilightColor.value.lerp(tmpTargetTwilight, lerpAlpha);
    skyMat.uniforms.uSunDir.value.copy(st.sunDir);
    skyMat.uniforms.uSunVisibility.value = st.sunVisibility;
    skyMat.uniforms.uTwilightStrength.value = st.twilightStrength;
    skyMat.uniforms.uHazeStrength.value = st.hazeStrength;
    skyMat.uniforms.uLightning.value = flash;

    // Update scene FogExp2
    fogInstance.color.lerp(tmpTargetFogColor, lerpAlpha);
    if (flash > 0.01) {
      tmpFlashColor.copy(fogInstance.color).lerp(LIGHTNING_COLOR, clamp(flash * 0.28, 0, 0.45));
      fogInstance.color.copy(tmpFlashColor);
    }
    fogInstance.density = st.fogDensity;

    // Update realistic night moon & camera-facing silver halo
    const moonVisible = st.moonVisibility > 0.012 && st.moonDir.y > -0.05;
    if (moonGroupRef.current) {
      moonGroupRef.current.visible = moonVisible;
      if (moonVisible) {
        moonGroupRef.current.position.set(
          st.moonDir.x * MOON_RADIUS,
          st.moonDir.y * MOON_RADIUS,
          st.moonDir.z * MOON_RADIUS
        );
        if (moonDiscMeshRef.current) {
          // Tidal lock: keep iconic maria hemisphere facing the park
          moonDiscMeshRef.current.lookAt(ORIGIN_VEC);
        }
        if (moonHaloMeshRef.current) {
          moonHaloMeshRef.current.quaternion.copy(camera.quaternion);
          const haloScale = 1.0 + (1.0 - preset.moonVisibilityFactor) * 0.25;
          moonHaloMeshRef.current.scale.setScalar(haloScale);
        }
        // 晴夜皎洁，多云偏朦胧略降月面锐度而留柔和银晕
        moonMat.opacity = clamp(st.moonVisibility * 0.96, 0, 0.96);
        moonMat.color.copy(MOON_DISC_HAZY).lerp(MOON_DISC_CLEAR, preset.moonVisibilityFactor);
        moonHaloMat.opacity = clamp(st.moonVisibility * (0.64 + 0.14 * (1 - st.cloudCover)), 0, 0.78);
      }
    }

    // Update drifting 3D clouds
    st.driftX += st.windX * dt * 2.1;
    st.driftZ += st.windZ * dt * 2.1;
    cloudMat.uniforms.uDrift.value.set(st.driftX, st.driftZ);
    cloudMat.uniforms.uCloudCover.value = st.cloudCover;
    cloudMat.uniforms.uThickness.value = st.cloudThickness;
    cloudMat.uniforms.uCloudOpacity.value = st.cloudOpacity;
    cloudMat.uniforms.uCloudTopColor.value.lerp(tmpTargetCloudTop, lerpAlpha);
    cloudMat.uniforms.uCloudBottomColor.value.lerp(tmpTargetCloudBottom, lerpAlpha);
    cloudMat.uniforms.uSunDir.value.copy(st.sunDir);
    cloudMat.uniforms.uFogColor.value.copy(fogInstance.color);
    cloudMat.uniforms.uTwilightStrength.value = st.twilightStrength;
    cloudMat.uniforms.uLightning.value = flash;
    if (cloudMeshRef.current) {
      cloudMeshRef.current.visible = st.cloudOpacity > 0.02 && st.cloudCover > 0.04;
    }

    // Update night stars
    starMat.uniforms.uTime.value = st.elapsed;
    starMat.uniforms.uOpacity.value = st.starOpacity;
    if (starPointsRef.current) {
      starPointsRef.current.visible = st.starOpacity > 0.01;
    }

    // Update GPU rain
    const showRain = st.rainDensity > 0.01;
    if (rainMeshRef.current) {
      rainMeshRef.current.visible = showRain;
    }
    if (showRain) {
      rainMat.uniforms.uTime.value = st.elapsed;
      rainMat.uniforms.uRainDensity.value = st.rainDensity;
      rainMat.uniforms.uFallSpeed.value = st.rainSpeed;
      rainMat.uniforms.uStreakLength.value = st.rainLength;
      rainMat.uniforms.uWindVec.value.set(st.windX, st.windZ);
      rainMat.uniforms.uCameraPos.value.copy(camera.position);
      rainMat.uniforms.uRainColor.value.lerp(tmpTargetRainColor, lerpAlpha);
      rainMat.uniforms.uLightning.value = flash;
    }

    // Update GPU snow
    const showSnow = st.snowDensity > 0.01;
    if (snowPointsRef.current) {
      snowPointsRef.current.visible = showSnow;
    }
    if (showSnow) {
      snowMat.uniforms.uTime.value = st.elapsed;
      snowMat.uniforms.uSnowDensity.value = st.snowDensity;
      snowMat.uniforms.uWindVec.value.set(st.windX * 0.6, st.windZ * 0.6);
      snowMat.uniforms.uCameraPos.value.copy(camera.position);
      snowMat.uniforms.uSnowColor.value.lerp(tmpTargetSnowColor, lerpAlpha);
    }

    // Update lights
    if (dirLightRef.current) {
      const sunDist = 175;
      dirLightRef.current.position.set(
        st.sunLightDir.x * sunDist,
        st.sunLightDir.y * sunDist,
        st.sunLightDir.z * sunDist
      );
      dirLightRef.current.color.lerp(tmpTargetSunColor, lerpAlpha);
      if (flash > 0.01) {
        dirLightRef.current.color.lerp(LIGHTNING_COLOR, clamp(flash * 0.5, 0, 0.7));
      }
      dirLightRef.current.intensity = st.dirIntensity + flash * 1.4;
      dirLightRef.current.shadow.radius = st.shadowRadius;
    }

    if (fillLightRef.current) {
      fillLightRef.current.position.set(
        -st.sunLightDir.x * 120,
        58,
        -st.sunLightDir.z * 120
      );
      fillLightRef.current.color.copy(tmpTargetHemiSky);
      fillLightRef.current.intensity = st.fillIntensity + flash * 0.55;
    }

    if (hemiLightRef.current) {
      hemiLightRef.current.color.lerp(tmpTargetHemiSky, lerpAlpha);
      hemiLightRef.current.groundColor.lerp(tmpTargetHemiGround, lerpAlpha);
      hemiLightRef.current.intensity = st.hemiIntensity + flash * 0.95;
    }

    if (ambientLightRef.current) {
      ambientLightRef.current.color.lerp(tmpTargetHemiSky, lerpAlpha);
      ambientLightRef.current.intensity = st.ambientIntensity + flash * 0.75;
    }
  });

  const shadowMapSize = qualityMode === 'smooth' ? 1024 : 2048;

  return (
    <group name="weather-sky-system">
      {/* Procedural Gradient Sky Dome */}
      <mesh geometry={skyGeo} material={skyMat} frustumCulled={false} renderOrder={-100} />

      {/* Night Starfield */}
      <points
        ref={starPointsRef}
        geometry={starGeo}
        material={starMat}
        visible={false}
        frustumCulled={false}
        renderOrder={-95}
      />

      {/* Realistic Night Moon with Lunar Maria & Camera-Facing Silver Halo */}
      <group ref={moonGroupRef} visible={false}>
        <mesh
          ref={moonHaloMeshRef}
          geometry={moonHaloGeo}
          material={moonHaloMat}
          frustumCulled={false}
          renderOrder={-92}
        />
        <mesh
          ref={moonDiscMeshRef}
          geometry={moonGeo}
          material={moonMat}
          frustumCulled={false}
          renderOrder={-91}
        />
      </group>

      {/* Lightweight Drifting Volumetric-Style Cloud Deck */}
      <mesh
        ref={cloudMeshRef}
        geometry={cloudGeo}
        material={cloudMat}
        frustumCulled={false}
        renderOrder={-10}
      />

      {/* Pure GPU Vertex-Shader Rain Streaks */}
      <mesh
        ref={rainMeshRef}
        geometry={rainGeo}
        material={rainMat}
        visible={false}
        frustumCulled={false}
        renderOrder={20}
      />

      {/* Pure GPU Vertex-Shader Snowflakes */}
      <points
        ref={snowPointsRef}
        geometry={snowGeo}
        material={snowMat}
        visible={false}
        frustumCulled={false}
        renderOrder={21}
      />

      {/* Primary Solar / Lunar Directional Light with Expanded 28° Site Shadow Frustum */}
      <directionalLight
        key={`sun-light-${qualityMode}`}
        ref={dirLightRef}
        position={[75, 118, 85]}
        intensity={2.2}
        castShadow
        shadow-mapSize-width={shadowMapSize}
        shadow-mapSize-height={shadowMapSize}
        shadow-camera-left={-152}
        shadow-camera-right={152}
        shadow-camera-top={152}
        shadow-camera-bottom={-152}
        shadow-camera-near={10}
        shadow-camera-far={420}
        shadow-bias={-0.0004}
        shadow-normalBias={0.045}
      />

      {/* Architectural Bounce Fill Light (No Shadows) */}
      <directionalLight
        ref={fillLightRef}
        position={[-65, 58, -75]}
        intensity={0.32}
        color="#c6e0ff"
      />

      {/* Atmospheric Hemisphere & Ambient Lighting */}
      <hemisphereLight ref={hemiLightRef} args={['#b9dcff', '#7e8c94', 0.88]} />
      <ambientLight ref={ambientLightRef} intensity={0.24} color="#dbeafe" />
    </group>
  );
}

export default WeatherSkySystem;
