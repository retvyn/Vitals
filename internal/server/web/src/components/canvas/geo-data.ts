import { resolveNodeGeo, type GeoCoord } from "../../lib/geo.ts";

export { resolveNodeGeo, type GeoCoord };

interface WorldDot {
  lat: number;
  lon: number;
  x: number;
  y: number;
  z: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// Compact 240x96 (1.5° lon x 1.46° lat) world landmass bitmask covering lon [-180, 180], lat [-58, 82].
// Zero external fetches — accurately encodes continental coastlines, Mediterranean, Black & Caspian Seas,
// Red Sea, Persian Gulf, Hudson Bay, UK/Ireland, Italy, Scandinavia, Japan, Taiwan, SE Asia, Australia, NZ.
const MASK_COLS = 240;
const MASK_ROWS = 96;
const MASK_LAT_MIN = -58;
const MASK_LAT_MAX = 82;
const LAND_MASK_B64 =
  "AAAAAAAAAAD4j////x8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/5////x8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMD//////w8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAID//////w8AAAAAAAAOAAD8AAAAAAAAAAAAAAAAAAAAwP///w8AAAAAAMADAOD/AwAAAAAAAAAAAOABAAAAAPz//wcAAAAAAHAAAP7//wEAAAAAAAAAAOD9AwD/APj//wcAAAAAABzg//////8HAAAAAMAHAAD8DwD/B/j//wMAAAADAAD8////////PwAAAPj////4DwD/D/D//wEAAPB/AID//////////38AAP7//////wH8H/D/fwAAAPz/A/////////////8HAP///////w/wP/D/BwAAAP7/5/////////////8/AP///////wfAP/B/AH8AgP//+f////////////9/APz//////wMAH+A/AD4AwJ////////////////8/APz//////wMgAOAfAAAA8M////////////////8/AP7//////wPwAcAPAAAA+M////////////////8HAPAH/P///wPwJwAAAAAA8A/+/////////////38AAOAB4P///w/wfwAAAAAgAA////////////8/AA4AAPAAwP///z/w/wAAAABwYMf///////////8PAA8AABAAAP/////x/wEAAABoYOD///////////8HAA8AAAAAAPz////z/wMAAADu8P////////////8fAAcAAAAAAPj////3/wcAAADm/f////////////+/AAMAAAAAAPD//////wcAAADA//////////////+/AAAAAAAAAOD/////Dw8AAADA////////////////AAAAAAAAAOD/////Dx4AAADA///////////////fAAAAAAAAAOD/////fwAAAACA//////j///////8PAAAAAAAAAOD/////PwAAAACA//1H/vj////////HAAAAAAAAAOD/////AwAAAAD4j/kH+PD////////DAQAAAAAAAOD/////AwAAAAD8A/Pn//D//////3/AAAAAAAAAAOD///9/AAAAAAD8Ye79//H//////38gAAAAAAAAAMD///8/AAAAAAD+AMz+//H/////fzpgAAAAAAAAAMD///8/AAAAAAB8AEL8//H//////zF4AAAAAAAAAID///8/AAAAAAAQfwAA/////////zE+AAAAAAAAAAD///8fAAAAAAD4/wAA/////////wAfAAAAAAAAAAD+//8HAAAAAAD4/wCA/////////8ECAAAAAAAAAAD8//8DAAAAAAD8///H/////////4EAAAAAAAAAAADo//8DAAAAAAD+/////////////wEAAAAAAAAAAADQ/wEHAAAAAAD///+//////////wEAAAAAAAAAAADQfwAGAAAAAID///////n//////wEAAAAAAAAAAACAfwAGAAAAAMD///9//8P//////wAAAAAAAAAAAAAAfwAAAAAAAMD//////j/g////fwMAAAAAAAAAAAAAfgACAAAAAOD//////v/A////PwEAAAAAAAAAAAAAfiAeAAAAAOD//////X8A//f/BwAAAAAAAAAAAAAA/DgwAAAAAOD//////T8A/8F/AgAAAAAAAAAAAAAA+D+AAwAAAOD/////+x8A/8B/AgEAAAAAAAAAAAAA4D8AAAAAAOD/////+w8A/oD/AAMAAAAAAAAAAAAAAP4AAAAAAPD/////8wcAfgD+AAMAAAAAAAAAAAAAAPgAAAAAAPD/////9wEAPgD+AQcAAAAAAAAAAAAAAMAAAAAAAOD/////PwAAPAD+AQAAAAAAAAAAAAAAAMCBAwAAAMD//////wMAPADmAAAAAAAAAAAAAAAAAIDjfwAAAMD//////wMAGABmAAAAAAAAAAAAAAAAAAD+/wAAAID//////wEAIAAEABwAAAAAAAAAAAAAAADw/wMAAAD+/////wEAIAAMABwAAAAAAAAAAAAAAADw/w8AAAD8+f///wAAAAAIYAgAAAAAAAAAAAAAAADw/x8AAAAA4P//fwAAAAAb+AAAAAAAAAAAAAAAAAD4/z8AAAAAwP//fwAAAAAXfgAAAAAAAAAAAAAAAAD4/38AAAAAwP//PwAAAAAe/wcAAAAAAAAAAAAAAAD8//8AAAAAwP//DwAAAAA8/wcAAAAAAAAAAAAAAAD8//8DAAAAwP//DwAAAAA4vocfAAAAAAAAAAAAAAD8//8/AAAAgP//BwAAAAAwvAN/AAAAAAAAAAAAAAD8////AAAAAP//BwAAAABggAP+AQAAAAAAAAAAAAD8////AQAAAP//BwAAAADgAQD8AwAAAAAAAAAAAAD4////AQAAAP//BwAAAACADwDwBwAAAAAAAAAAAAD4////AAAAAP//BwAAAAAAAAAADwAAAAAAAAAAAADw////AAAAAP7/BwAAAAAAAAAACAAAAAAAAAAAAADw//9/AAAAAP7/BwAAAAAAAACHAAAAAAAAAAAAAADg//9/AAAAAP//BwEAAAAAAIDHAAAAAAAAAAAAAADA//8/AAAAAP//hwMAAAAAAODHAQAAAAAAAAAAAACA//8/AAAAAP//wwMAAAAAAPjfAwAAAAAAAAAAAAAA//8/AAAAAP//4QEAAAAAAP7/AwAAAAAAAAAAAAAA/v8fAAAAAP//4AEAAAAAgP//BwAAAAAAAAAAAAAA/v8fAAAAAP7/4AEAAAAA4P//DwAAAAAAAAAAAAAA/v8fAAAAAP7/4AAAAAAA8P//DwAAAAAAAAAAAAAA/v8DAAAAAP7/4AAAAAAA8P//HwAAAAAAAAAAAAAA/v8BAAAAAPx/QAAAAAAA+P//PwAAAAAAAAAAAAAA//8AAAAAAPw/AAAAAAAA8P//fwAAAAAAAAAAAAAA/38AAAAAAPgfAAAAAAAA8P//fwAAAAAAAAAAAAAA/38AAAAAAPgfAAAAAAAA8P//fwAAAAAAAAAAAAAA/z8AAAAAAPAPAAAAAAAA4P//PwAAAAAAAAAAAAAA/x8AAAAAAPAHAAAAAAAA4A//PwAAAAAAAAAAAAAA/w8AAAAAAPABAAAAAAAA4AP+HwAAAAAAAAAAAAAA/wMAAAAAAAAAAAAAAAAAAAD4HwAAAAAAAAAAAACA/wMAAAAAAAAAAAAAAAAAAADwDwAQAAAAAAAAAACA/wEAAAAAAAAAAAAAAAAAAADABwBwAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAAAAAAAAwAAAAAAAAAACAHwAAAAAAAAAAAAAAAAAAAAAABwAcAAAAAAAAAADAHwAAAAAAAAAAAAAAAAAAAAAABgAOAAAAAAAAAADADwAAAAAAAAAAAAAAAAAAAAAAAAAHAAAAAAAAAADADwAAAAAAAAAAAAAAAAAAAAAAAIABAAAAAAAAAADABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

let cachedMaskBytes: Uint8Array | null = null;
let cachedWorldDots3D: WorldDot[] | null = null;
let cachedWorldDots2D: WorldDot[] | null = null;

function decodeBase64(b64: string): Uint8Array {
  if (typeof atob === "function") {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lut = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i += 1) lut[alphabet.charCodeAt(i)] = i;
  const clean = b64.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lut[clean.charCodeAt(i)] ?? 0;
    const b = lut[clean.charCodeAt(i + 1)] ?? 0;
    const c = i + 2 < clean.length ? (lut[clean.charCodeAt(i + 2)] ?? 0) : 0;
    const d = i + 3 < clean.length ? (lut[clean.charCodeAt(i + 3)] ?? 0) : 0;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    out[p++] = (n >> 16) & 0xff;
    if (i + 2 < clean.length) out[p++] = (n >> 8) & 0xff;
    if (i + 3 < clean.length) out[p++] = n & 0xff;
  }
  return out;
}

function getLandMaskBytes(): Uint8Array {
  if (!cachedMaskBytes) {
    cachedMaskBytes = decodeBase64(LAND_MASK_B64);
  }
  return cachedMaskBytes;
}

function isWorldLand(lat: number, lon: number): boolean {
  if (lat < MASK_LAT_MIN || lat > MASK_LAT_MAX) return false;
  const bytes = getLandMaskBytes();
  const r = Math.min(
    MASK_ROWS - 1,
    Math.max(0, Math.floor(((MASK_LAT_MAX - lat) / (MASK_LAT_MAX - MASK_LAT_MIN)) * MASK_ROWS))
  );
  const normLon = (((lon + 180) % 360) + 360) % 360;
  const c = Math.min(MASK_COLS - 1, Math.max(0, Math.floor((normLon / 360) * MASK_COLS)));
  const bitIdx = r * MASK_COLS + c;
  return (bytes[bitIdx >> 3] & (1 << (bitIdx & 7))) !== 0;
}

/**
 * Generates an equal-area Golden-Angle Fibonacci sphere landmass dot matrix (~1,910 dots)
 * for 3D orthographic rendering — eliminates latitudinal striation and polar clumping.
 */
export function getWorldLandDots(): readonly WorldDot[] {
  if (cachedWorldDots3D) return cachedWorldDots3D;
  const dots: WorldDot[] = [];
  const totalSamples = 7000;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < totalSamples; i += 1) {
    const y = 1 - ((i + 0.5) * 2) / totalSamples;
    const lat = Math.asin(y) * RAD2DEG;
    if (lat < MASK_LAT_MIN || lat > MASK_LAT_MAX) continue;
    const theta = (goldenAngle * i) % (Math.PI * 2);
    const lon = theta * RAD2DEG - 180;
    if (!isWorldLand(lat, lon)) continue;
    const lam = lon * DEG2RAD;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    dots.push({
      lat,
      lon,
      x: r * Math.sin(lam),
      y,
      z: r * Math.cos(lam),
    });
  }

  cachedWorldDots3D = dots;
  return dots;
}

/**
 * Generates a crisp uniform equirectangular landmass dot matrix (~2,450 dots)
 * sampled from the same high-resolution coastline bitmask for 2D projection mode.
 */
export function getWorld2DLandDots(): readonly WorldDot[] {
  if (cachedWorldDots2D) return cachedWorldDots2D;
  const dots: WorldDot[] = [];
  const step = 2.5;

  for (let lat = 78; lat >= -56; lat -= step) {
    const phi = lat * DEG2RAD;
    const cosLat = Math.cos(phi);
    const sinLat = Math.sin(phi);
    for (let lon = -178.5; lon <= 178.5; lon += step) {
      if (!isWorldLand(lat, lon)) continue;
      const lam = lon * DEG2RAD;
      dots.push({
        lat,
        lon,
        x: cosLat * Math.sin(lam),
        y: sinLat,
        z: cosLat * Math.cos(lam),
      });
    }
  }

  cachedWorldDots2D = dots;
  return dots;
}

export function latLonToVec3(lat: number, lon: number): [number, number, number] {
  const phi = lat * DEG2RAD;
  const lam = lon * DEG2RAD;
  const cosLat = Math.cos(phi);
  return [cosLat * Math.sin(lam), Math.sin(phi), cosLat * Math.cos(lam)];
}
