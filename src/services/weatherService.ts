import { PARK_LOCATION, WEATHER_LABELS } from '../config/parkConfig';
import type {
  HourlyWeatherPoint,
  SolarPosition,
  WeatherCondition,
  WeatherState,
} from '../types/vpp';

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const DAY_MS = 1000 * 60 * 60 * 24;
const J1970 = 2440588;
const J2000 = 2451545;
const EARTH_OBLIQUITY = RAD * 23.4397;

const OPEN_METEO_URL = `https://api.open-meteo.com/v1/forecast?latitude=${PARK_LOCATION.lat}&longitude=${PARK_LOCATION.lon}&current=temperature_2m,relative_humidity_2m,weather_code,cloud_cover,wind_speed_10m,shortwave_radiation&hourly=temperature_2m,relative_humidity_2m,cloud_cover,wind_speed_10m,shortwave_radiation,weather_code&daily=sunrise,sunset&timezone=Asia%2FShanghai&forecast_days=2`;

interface WeatherModifier {
  cloudCover: number;
  transmittance: number;
  humidity: number;
  windSpeed: number;
  tempDelta: number;
  wmoCode: number;
}

export const WEATHER_MODIFIERS: Record<WeatherCondition, WeatherModifier> = {
  sunny: {
    cloudCover: 8,
    transmittance: 1.0,
    humidity: 50,
    windSpeed: 2.4,
    tempDelta: 2.2,
    wmoCode: 0,
  },
  partly_cloudy: {
    cloudCover: 42,
    transmittance: 0.76,
    humidity: 62,
    windSpeed: 3.3,
    tempDelta: 0.4,
    wmoCode: 2,
  },
  cloudy: {
    cloudCover: 84,
    transmittance: 0.42,
    humidity: 74,
    windSpeed: 3.9,
    tempDelta: -1.6,
    wmoCode: 3,
  },
  fog: {
    cloudCover: 78,
    transmittance: 0.34,
    humidity: 93,
    windSpeed: 1.1,
    tempDelta: -2.2,
    wmoCode: 45,
  },
  light_rain: {
    cloudCover: 90,
    transmittance: 0.25,
    humidity: 88,
    windSpeed: 4.8,
    tempDelta: -3.0,
    wmoCode: 61,
  },
  heavy_rain: {
    cloudCover: 97,
    transmittance: 0.14,
    humidity: 95,
    windSpeed: 8.2,
    tempDelta: -4.2,
    wmoCode: 65,
  },
  thunderstorm: {
    cloudCover: 100,
    transmittance: 0.1,
    humidity: 96,
    windSpeed: 12.6,
    tempDelta: -4.8,
    wmoCode: 95,
  },
  snow: {
    cloudCover: 94,
    transmittance: 0.22,
    humidity: 84,
    windSpeed: 5.4,
    tempDelta: -16.5,
    wmoCode: 73,
  },
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** 获取当前本地（Asia/Shanghai, UTC+8）十进制小时 (0..24) */
export function getCurrentParkHour(now: Date = new Date()): number {
  const utcMs = now.getTime();
  const shanghaiMs = utcMs + PARK_LOCATION.utcOffsetHours * 3600 * 1000;
  const d = new Date(shanghaiMs);
  return d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
}

/** 构造对应园区当天指定十进制小时的精确 UTC Date 对象 */
export function createDateAtParkHour(decimalHour: number, baseDate: Date = new Date()): Date {
  const offsetMs = PARK_LOCATION.utcOffsetHours * 3600 * 1000;
  const shanghaiNow = new Date(baseDate.getTime() + offsetMs);
  const year = shanghaiNow.getUTCFullYear();
  const month = shanghaiNow.getUTCMonth();
  const day = shanghaiNow.getUTCDate();

  const normalizedHour = ((decimalHour % 24) + 24) % 24;
  const hours = Math.floor(normalizedHour);
  const remMin = (normalizedHour - hours) * 60;
  const minutes = Math.floor(remMin);
  const seconds = Math.floor((remMin - minutes) * 60);

  const utcTimestamp = Date.UTC(year, month, day, hours, minutes, seconds) - offsetMs;
  return new Date(utcTimestamp);
}

/** 格式化十进制小时为 HH:mm:ss */
export function formatDecimalHour(decimalHour: number): string {
  const normalized = ((decimalHour % 24) + 24) % 24;
  const h = Math.floor(normalized);
  const remMin = (normalized - h) * 60;
  const m = Math.floor(remMin);
  const s = Math.floor((remMin - m) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * 基于 SunCalc / Meeus 天文算法计算太阳高度角、方位角与 3D 场景太阳单位方向向量
 * 场景坐标约定：+Y 向上，+X 偏东，+Z 偏南（早晨太阳自 +X 升起，正午在 +Z 高空，傍晚落向 -X）
 */
export function calculateSolarPosition(
  lat: number = PARK_LOCATION.lat,
  lon: number = PARK_LOCATION.lon,
  date: Date = new Date()
): SolarPosition {
  const lw = RAD * -lon;
  const phi = RAD * lat;
  const d = date.valueOf() / DAY_MS - 0.5 + J1970 - J2000;

  const meanAnomaly = RAD * (357.5291 + 0.98560028 * d);
  const equationOfCenter =
    RAD *
    (1.9148 * Math.sin(meanAnomaly) +
      0.02 * Math.sin(2 * meanAnomaly) +
      0.0003 * Math.sin(3 * meanAnomaly));
  const perihelion = RAD * 102.9372;
  const eclipticLon = meanAnomaly + equationOfCenter + perihelion + Math.PI;

  const declination = Math.asin(Math.sin(EARTH_OBLIQUITY) * Math.sin(eclipticLon));
  const rightAscension = Math.atan2(
    Math.sin(eclipticLon) * Math.cos(EARTH_OBLIQUITY),
    Math.cos(eclipticLon)
  );

  const siderealTime = RAD * (280.16 + 360.9856235 * d) - lw;
  const hourAngle = siderealTime - rightAscension;

  const azimuthRad = Math.atan2(
    Math.sin(hourAngle),
    Math.cos(hourAngle) * Math.sin(phi) - Math.tan(declination) * Math.cos(phi)
  );
  const altitudeRad = Math.asin(
    clamp(
      Math.sin(phi) * Math.sin(declination) +
        Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle),
      -1,
      1
    )
  );

  const cosAlt = Math.cos(altitudeRad);
  const x = -cosAlt * Math.sin(azimuthRad);
  const y = Math.sin(altitudeRad);
  const z = cosAlt * Math.cos(azimuthRad);

  return {
    altitudeRad,
    azimuthRad,
    altitudeDeg: round1(altitudeRad * DEG),
    azimuthDeg: round1(azimuthRad * DEG),
    sunVector: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))],
    isDaytime: altitudeRad > -0.02,
  };
}

/** WMO 标准天气编码转园区统一天气枚举 */
export function mapWmoCodeToCondition(code: number): WeatherCondition {
  if (code === 0 || code === 1) return 'sunny';
  if (code === 2) return 'partly_cloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ([51, 53, 55, 56, 57, 61, 80].includes(code)) return 'light_rain';
  if ([63, 65, 66, 67, 81, 82].includes(code)) return 'heavy_rain';
  if ([95, 96, 99].includes(code)) return 'thunderstorm';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  return 'partly_cloudy';
}

/** 根据园区太阳高度角估算晴空短波辐射 (W/m²) */
export function estimateClearSkyRadiation(hour: number, baseDate: Date = new Date()): number {
  const date = createDateAtParkHour(hour, baseDate);
  const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, date);
  if (solar.altitudeRad <= 0) return 0;
  const sinAlt = Math.sin(solar.altitudeRad);
  // 简化 Ineichen/Kasten 晴空辐照近似，夏季峰值可达 ~950 W/m²，冬季 ~720 W/m²
  const clearSky = 1040 * Math.pow(sinAlt, 1.15);
  return round1(clamp(clearSky, 0, 1020));
}

function parseIsoHour(isoStr: string | undefined, fallbackHour: number): number {
  if (!isoStr) return fallbackHour;
  const match = isoStr.match(/T(\d{2}):(\d{2})/);
  if (!match) return fallbackHour;
  return Number(match[1]) + Number(match[2]) / 60;
}

/** 优雅本地兜底气象数据（亚热带典型昼夜特征） */
export function createFallbackWeatherState(referenceHour?: number): WeatherState {
  const now = new Date();
  const hourNow = referenceHour ?? getCurrentParkHour(now);
  const month = now.getMonth() + 1;
  // 四季基准气温（亚热带季风气候）
  const seasonalBaseTemp =
    month >= 6 && month <= 8
      ? 29.5
      : month >= 4 && month <= 5
        ? 24.5
        : month >= 9 && month <= 10
          ? 25.0
          : month === 11 || month === 3
            ? 19.5
            : 14.5;

  const sunriseHour = month >= 5 && month <= 8 ? 5.95 : month >= 11 || month <= 2 ? 7.05 : 6.45;
  const sunsetHour = month >= 5 && month <= 8 ? 19.35 : month >= 11 || month <= 2 ? 17.85 : 18.55;

  const hourlyForecast: HourlyWeatherPoint[] = [];
  const todayStr = now.toISOString().slice(0, 10);

  for (let h = 0; h < 24; h += 1) {
    const diurnalWave = Math.sin(((h - 8.5) / 24) * Math.PI * 2);
    const temp = round1(seasonalBaseTemp + diurnalWave * 4.4);
    const cloud = clamp(Math.round(22 + Math.sin((h - 4) * 0.45) * 14), 6, 48);
    const cond: WeatherCondition = cloud <= 20 ? 'sunny' : 'partly_cloudy';
    const transmittance = 1 - (cloud / 100) * 0.45;
    const rad = round1(estimateClearSkyRadiation(h + 0.5, now) * transmittance);
    const humidity = Math.round(clamp(72 - diurnalWave * 16, 44, 88));
    const windSpeed = round1(clamp(2.6 + Math.sin((h - 11) * 0.3) * 1.1, 1.2, 4.8));

    hourlyForecast.push({
      hour: h,
      isoTime: `${todayStr}T${String(h).padStart(2, '0')}:00`,
      condition: cond,
      temperature: temp,
      humidity,
      cloudCover: cloud,
      windSpeed,
      shortwaveRadiation: rad,
      weatherCode: cond === 'sunny' ? 1 : 2,
    });
  }

  const currentIdx = ((Math.floor(hourNow) % 24) + 24) % 24;
  const cur = hourlyForecast[currentIdx];

  return {
    condition: cur.condition,
    conditionLabel: WEATHER_LABELS[cur.condition],
    temperature: cur.temperature,
    humidity: cur.humidity,
    cloudCover: cur.cloudCover,
    windSpeed: cur.windSpeed,
    shortwaveRadiation: cur.shortwaveRadiation,
    sunriseHour: round1(sunriseHour),
    sunsetHour: round1(sunsetHour),
    isLiveSync: false,
    lastUpdated: formatDecimalHour(getCurrentParkHour(now)),
    sourceLabel: '本地气候基准模型（离线兜底）',
    hourlyForecast,
  };
}

interface OpenMeteoResponse {
  current_units?: {
    wind_speed_10m?: string;
  };
  current?: {
    temperature_2m?: number;
    relative_humidity_2m?: number;
    weather_code?: number;
    cloud_cover?: number;
    wind_speed_10m?: number;
    shortwave_radiation?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    relative_humidity_2m?: number[];
    cloud_cover?: number[];
    wind_speed_10m?: number[];
    shortwave_radiation?: number[];
    weather_code?: number[];
  };
  daily?: {
    sunrise?: string[];
    sunset?: string[];
  };
}

/** 请求 Open-Meteo 实时气象，绝不抛出未捕获异常 */
export async function fetchParkWeather(): Promise<WeatherState> {
  const fallback = createFallbackWeatherState();
  if (typeof fetch !== 'function') {
    return fallback;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(OPEN_METEO_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return fallback;
    }

    const data = (await res.json()) as OpenMeteoResponse;
    const cur = data.current;
    const hourly = data.hourly;

    if (!cur || !hourly?.time || hourly.time.length < 24) {
      return fallback;
    }

    const isKmh = (data.current_units?.wind_speed_10m ?? 'km/h').toLowerCase().includes('km');
    const toMs = (v: number | undefined): number => {
      const raw = typeof v === 'number' && Number.isFinite(v) ? v : 10;
      return round1(isKmh ? raw / 3.6 : raw);
    };

    const hourlyForecast: HourlyWeatherPoint[] = [];
    for (let h = 0; h < 24; h += 1) {
      const wCode = hourly.weather_code?.[h] ?? 2;
      const cond = mapWmoCodeToCondition(wCode);
      hourlyForecast.push({
        hour: h,
        isoTime: hourly.time[h] ?? fallback.hourlyForecast[h].isoTime,
        condition: cond,
        temperature: round1(hourly.temperature_2m?.[h] ?? fallback.hourlyForecast[h].temperature),
        humidity: Math.round(
          clamp(hourly.relative_humidity_2m?.[h] ?? fallback.hourlyForecast[h].humidity, 10, 100)
        ),
        cloudCover: Math.round(
          clamp(hourly.cloud_cover?.[h] ?? fallback.hourlyForecast[h].cloudCover, 0, 100)
        ),
        windSpeed: toMs(hourly.wind_speed_10m?.[h]),
        shortwaveRadiation: round1(
          Math.max(0, hourly.shortwave_radiation?.[h] ?? fallback.hourlyForecast[h].shortwaveRadiation)
        ),
        weatherCode: wCode,
      });
    }

    const condition = mapWmoCodeToCondition(cur.weather_code ?? 2);
    const sunriseHour = parseIsoHour(data.daily?.sunrise?.[0], fallback.sunriseHour);
    const sunsetHour = parseIsoHour(data.daily?.sunset?.[0], fallback.sunsetHour);

    return {
      condition,
      conditionLabel: WEATHER_LABELS[condition],
      temperature: round1(cur.temperature_2m ?? fallback.temperature),
      humidity: Math.round(clamp(cur.relative_humidity_2m ?? fallback.humidity, 10, 100)),
      cloudCover: Math.round(clamp(cur.cloud_cover ?? fallback.cloudCover, 0, 100)),
      windSpeed: toMs(cur.wind_speed_10m),
      shortwaveRadiation: round1(Math.max(0, cur.shortwave_radiation ?? fallback.shortwaveRadiation)),
      sunriseHour: round1(sunriseHour),
      sunsetHour: round1(sunsetHour),
      isLiveSync: true,
      lastUpdated: formatDecimalHour(getCurrentParkHour()),
      sourceLabel: 'Open-Meteo 实时气象',
      hourlyForecast,
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** 根据仿真时刻与人工天气覆盖，生成当前生效的物理一致气象状态 */
export function resolveEffectiveWeather(
  baseWeather: WeatherState,
  override: WeatherCondition | null,
  simulatedHour: number
): WeatherState {
  const normalizedHour = ((simulatedHour % 24) + 24) % 24;
  const h0 = Math.floor(normalizedHour);
  const h1 = (h0 + 1) % 24;
  const frac = normalizedHour - h0;

  const p0 = baseWeather.hourlyForecast[h0] ?? baseWeather.hourlyForecast[0];
  const p1 = baseWeather.hourlyForecast[h1] ?? p0;

  const interpTemp = p0.temperature + (p1.temperature - p0.temperature) * frac;
  const interpHum = p0.humidity + (p1.humidity - p0.humidity) * frac;
  const interpCloud = p0.cloudCover + (p1.cloudCover - p0.cloudCover) * frac;
  const interpWind = p0.windSpeed + (p1.windSpeed - p0.windSpeed) * frac;
  const interpRad = p0.shortwaveRadiation + (p1.shortwaveRadiation - p0.shortwaveRadiation) * frac;

  if (!override) {
    // 夜间太阳高度角 <= 0 时短波辐射严格归零
    const clearNow = estimateClearSkyRadiation(normalizedHour);
    const effectiveRad = clearNow <= 1 ? 0 : round1(interpRad);
    return {
      ...baseWeather,
      condition: p0.condition,
      conditionLabel: WEATHER_LABELS[p0.condition],
      temperature: round1(interpTemp),
      humidity: Math.round(interpHum),
      cloudCover: Math.round(interpCloud),
      windSpeed: round1(interpWind),
      shortwaveRadiation: effectiveRad,
    };
  }

  const mod = WEATHER_MODIFIERS[override];
  const clearSkyNow = estimateClearSkyRadiation(normalizedHour);
  const overriddenHourly: HourlyWeatherPoint[] = baseWeather.hourlyForecast.map((pt) => {
    const clearAtH = estimateClearSkyRadiation(pt.hour + 0.5);
    return {
      ...pt,
      condition: override,
      temperature: round1(pt.temperature + mod.tempDelta),
      humidity: Math.round(clamp(mod.humidity + (pt.humidity - 65) * 0.2, 20, 100)),
      cloudCover: mod.cloudCover,
      windSpeed: round1(mod.windSpeed),
      shortwaveRadiation: round1(clearAtH * mod.transmittance),
      weatherCode: mod.wmoCode,
    };
  });

  return {
    ...baseWeather,
    condition: override,
    conditionLabel: WEATHER_LABELS[override],
    temperature: round1(interpTemp + mod.tempDelta),
    humidity: mod.humidity,
    cloudCover: mod.cloudCover,
    windSpeed: mod.windSpeed,
    shortwaveRadiation: round1(clearSkyNow * mod.transmittance),
    sourceLabel: `场景气象模拟 · ${WEATHER_LABELS[override]}`,
    hourlyForecast: overriddenHourly,
  };
}

/** 启动 10 分钟周期实况天气轮询，返回清理函数 */
export function startWeatherPolling(
  onUpdate: (weather: WeatherState) => void,
  intervalMs: number = 10 * 60 * 1000
): () => void {
  let active = true;

  const sync = async () => {
    const latest = await fetchParkWeather();
    if (active) {
      onUpdate(latest);
    }
  };

  void sync();
  const timer = setInterval(() => {
    void sync();
  }, intervalMs);

  return () => {
    active = false;
    clearInterval(timer);
  };
}
