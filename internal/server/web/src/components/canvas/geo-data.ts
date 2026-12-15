import { resolveNodeGeo, type GeoCoord } from "../../lib/geo.ts";

export { resolveNodeGeo, type GeoCoord };

interface WorldDot {
  lat: number;
  lon: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Compact continental latitude-band longitude intervals (degrees, 4° grid).
 * Zero external fetches — covers North/South America, Greenland, Europe, UK,
 * Africa, Eurasia, Japan, Taiwan, SE Asia, Australia, and New Zealand.
 */
const LAND_BANDS: ReadonlyArray<readonly [number, ReadonlyArray<readonly [number, number]>]> = [
  [
    74,
    [
      [-98, -78],
      [-54, -20],
      [82, 114],
    ],
  ],
  [
    70,
    [
      [-162, -130],
      [-118, -72],
      [-56, -20],
      [18, 32],
      [54, 176],
    ],
  ],
  [
    66,
    [
      [-166, -124],
      [-116, -64],
      [-52, -24],
      [12, 176],
    ],
  ],
  [
    62,
    [
      [-164, -126],
      [-118, -62],
      [-48, -42],
      [-22, -14],
      [5, 168],
    ],
  ],
  [
    58,
    [
      [-156, -132],
      [-126, -60],
      [-6, 0],
      [6, 162],
    ],
  ],
  [
    54,
    [
      [-132, -56],
      [-8, 1],
      [6, 142],
      [156, 162],
    ],
  ],
  [
    50,
    [
      [-126, -54],
      [-5, 142],
    ],
  ],
  [
    46,
    [
      [-124, -60],
      [-4, 140],
      [141, 146],
    ],
  ],
  [
    42,
    [
      [-124, -68],
      [-9, 132],
      [139, 144],
    ],
  ],
  [
    38,
    [
      [-123, -74],
      [-9, 44],
      [52, 128],
      [136, 142],
    ],
  ],
  [
    34,
    [
      [-120, -76],
      [-8, 10],
      [24, 122],
      [130, 140],
    ],
  ],
  [
    30,
    [
      [-116, -80],
      [-10, 34],
      [44, 122],
    ],
  ],
  [
    26,
    [
      [-112, -96],
      [-82, -79],
      [-16, 56],
      [66, 120],
      [120, 122],
    ],
  ],
  [
    22,
    [
      [-106, -96],
      [-84, -74],
      [-17, 38],
      [40, 60],
      [68, 116],
      [120, 122],
    ],
  ],
  [
    18,
    [
      [-104, -88],
      [-74, -68],
      [-16, 40],
      [42, 54],
      [72, 109],
      [120, 123],
    ],
  ],
  [
    14,
    [
      [-92, -82],
      [-17, 49],
      [74, 80],
      [98, 109],
      [120, 124],
    ],
  ],
  [
    10,
    [
      [-85, -60],
      [-16, 51],
      [76, 81],
      [98, 105],
      [122, 126],
    ],
  ],
  [
    6,
    [
      [-78, -52],
      [-12, 48],
      [80, 82],
      [100, 104],
      [114, 119],
    ],
  ],
  [
    2,
    [
      [-80, -48],
      [9, 45],
      [99, 105],
      [109, 118],
    ],
  ],
  [
    -2,
    [
      [-81, -44],
      [9, 41],
      [100, 106],
      [110, 118],
      [119, 122],
      [132, 146],
    ],
  ],
  [
    -6,
    [
      [-81, -35],
      [12, 40],
      [105, 116],
      [134, 150],
    ],
  ],
  [
    -10,
    [
      [-78, -36],
      [13, 41],
      [142, 150],
    ],
  ],
  [
    -14,
    [
      [-76, -38],
      [12, 41],
      [126, 136],
      [141, 146],
    ],
  ],
  [
    -18,
    [
      [-72, -39],
      [12, 38],
      [44, 50],
      [122, 147],
    ],
  ],
  [
    -22,
    [
      [-70, -41],
      [14, 36],
      [44, 48],
      [114, 151],
    ],
  ],
  [
    -26,
    [
      [-71, -48],
      [15, 34],
      [113, 153],
    ],
  ],
  [
    -30,
    [
      [-72, -50],
      [17, 32],
      [115, 153],
    ],
  ],
  [
    -34,
    [
      [-72, -53],
      [18, 28],
      [115, 124],
      [136, 151],
    ],
  ],
  [
    -38,
    [
      [-74, -58],
      [140, 149],
      [173, 178],
    ],
  ],
  [
    -42,
    [
      [-74, -64],
      [145, 148],
      [170, 174],
    ],
  ],
  [
    -46,
    [
      [-75, -66],
      [167, 171],
    ],
  ],
  [-50, [[-75, -68]]],
  [-54, [[-72, -66]]],
];

const DEG2RAD = Math.PI / 180;

let cachedWorldDots: WorldDot[] | null = null;

/**
 * Generates an equal-area spherical landmass dot matrix (~720–850 dots).
 */
export function getWorldLandDots(): readonly WorldDot[] {
  if (cachedWorldDots) return cachedWorldDots;
  const dots: WorldDot[] = [];
  const baseStepDeg = 4.2;

  for (const [lat, spans] of LAND_BANDS) {
    const phi = lat * DEG2RAD;
    const cosLat = Math.cos(phi);
    const sinLat = Math.sin(phi);
    const lonStep = baseStepDeg / Math.max(0.32, cosLat);

    for (const [lonStart, lonEnd] of spans) {
      for (let lon = lonStart; lon <= lonEnd + 0.01; lon += lonStep) {
        const clampedLon = Math.min(lon, lonEnd);
        const lam = clampedLon * DEG2RAD;
        dots.push({
          lat,
          lon: clampedLon,
          x: cosLat * Math.sin(lam),
          y: sinLat,
          z: cosLat * Math.cos(lam),
        });
        if (lon + lonStep > lonEnd && lonEnd - lon > lonStep * 0.45) {
          const endLam = lonEnd * DEG2RAD;
          dots.push({
            lat,
            lon: lonEnd,
            x: cosLat * Math.sin(endLam),
            y: sinLat,
            z: cosLat * Math.cos(endLam),
          });
        }
      }
    }
  }

  cachedWorldDots = dots;
  return dots;
}

export function latLonToVec3(lat: number, lon: number): [number, number, number] {
  const phi = lat * DEG2RAD;
  const lam = lon * DEG2RAD;
  const cosLat = Math.cos(phi);
  return [cosLat * Math.sin(lam), Math.sin(phi), cosLat * Math.cos(lam)];
}
