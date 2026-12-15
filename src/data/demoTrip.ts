import type { HolidayTrip, SketchPhoto, SketchbookDay } from '../types/sketchbook';
import { recomputeDayStats } from '../services/tripAssembler';

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

function makePostcardSvg(
  title: string,
  subtitle: string,
  skyTop: string,
  skyBottom: string,
  accent: string,
  sceneMarkup: string
): string {
  return svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 440">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${skyTop}" />
      <stop offset="100%" stop-color="${skyBottom}" />
    </linearGradient>
  </defs>
  <rect width="600" height="440" fill="url(#sky)" />
  ${sceneMarkup}
  <rect x="16" y="16" width="568" height="408" fill="none" stroke="#2B2623" stroke-opacity="0.22" stroke-width="2" stroke-dasharray="6 4" rx="6" />
  <rect x="26" y="348" width="290" height="62" rx="6" fill="#FAF6EE" fill-opacity="0.9" stroke="#2B2623" stroke-opacity="0.2" />
  <text x="42" y="376" font-family="Georgia, serif" font-size="20" font-weight="bold" fill="#2B2623">${title}</text>
  <text x="42" y="398" font-family="Georgia, serif" font-size="13" fill="${accent}">${subtitle}</text>
</svg>`);
}

const DEMO_IMAGES = {
  harukaTrain: makePostcardSvg(
    'Haruka Express',
    'Kansai Airport → Kyoto Station',
    '#E7DFCE',
    '#C7D7E2',
    '#2D6A4F',
    `
    <circle cx="490" cy="95" r="38" fill="#E89A5D" fill-opacity="0.7" />
    <path d="M0 290 Q150 230 320 265 T600 250 L600 440 L0 440 Z" fill="#89A894" />
    <path d="M0 325 L600 295 L600 340 L0 365 Z" fill="#4A5568" opacity="0.4" />
    <rect x="90" y="245" width="380" height="62" rx="22" fill="#FAF6EE" stroke="#2B2623" stroke-width="3" />
    <rect x="90" y="274" width="380" height="10" fill="#2563A6" />
    <rect x="130" y="256" width="46" height="14" rx="3" fill="#2B2623" opacity="0.7" />
    <rect x="190" y="256" width="46" height="14" rx="3" fill="#2B2623" opacity="0.7" />
    <rect x="250" y="256" width="46" height="14" rx="3" fill="#2B2623" opacity="0.7" />
    <rect x="310" y="256" width="46" height="14" rx="3" fill="#2B2623" opacity="0.7" />
    <rect x="370" y="256" width="60" height="14" rx="3" fill="#2B2623" opacity="0.7" />
    `
  ),
  nishikiMarket: makePostcardSvg(
    'Nishiki Market',
    'Matcha skewers & pickled stalls',
    '#F5E4C8',
    '#E8C69B',
    '#C85A32',
    `
    <rect x="40" y="60" width="520" height="270" fill="#F2E7D3" stroke="#2B2623" stroke-width="2" />
    <path d="M40 120 L560 120" stroke="#C85A32" stroke-width="6" />
    <rect x="85" y="120" width="65" height="90" rx="18" fill="#C85A32" stroke="#2B2623" stroke-width="2.5" />
    <rect x="200" y="120" width="65" height="90" rx="18" fill="#D98A3C" stroke="#2B2623" stroke-width="2.5" />
    <rect x="315" y="120" width="65" height="90" rx="18" fill="#2D6A4F" stroke="#2B2623" stroke-width="2.5" />
    <rect x="430" y="120" width="65" height="90" rx="18" fill="#C85A32" stroke="#2B2623" stroke-width="2.5" />
    <path d="M95 280 L505 280" stroke="#2B2623" stroke-width="4" stroke-dasharray="12 8" />
    `
  ),
  gionLanterns: makePostcardSvg(
    'Gion at Dusk',
    'Hanamikoji timber teahouses',
    '#2F3B52',
    '#6B546B',
    '#C85A32',
    `
    <circle cx="480" cy="90" r="32" fill="#F7E3AF" opacity="0.9" />
    <rect x="40" y="170" width="160" height="200" fill="#3E322C" stroke="#2B2623" stroke-width="2.5" />
    <rect x="210" y="150" width="175" height="220" fill="#4B3B33" stroke="#2B2623" stroke-width="2.5" />
    <rect x="395" y="180" width="165" height="190" fill="#3A2F2A" stroke="#2B2623" stroke-width="2.5" />
    <polygon points="30,170 210,170 190,130 50,130" fill="#2B2623" />
    <polygon points="198,150 395,150 375,112 218,112" fill="#2B2623" />
    <ellipse cx="120" cy="220" rx="18" ry="26" fill="#F4A261" stroke="#2B2623" stroke-width="2" />
    <ellipse cx="295" cy="210" rx="20" ry="28" fill="#E76F51" stroke="#2B2623" stroke-width="2" />
    <ellipse cx="475" cy="230" rx="18" ry="26" fill="#F4A261" stroke="#2B2623" stroke-width="2" />
    `
  ),
  bambooGrove: makePostcardSvg(
    'Arashiyama Bamboo',
    'Morning hush through tall green stalks',
    '#E8F0E0',
    '#B8D4B0',
    '#2D6A4F',
    `
    <rect x="70" y="0" width="22" height="440" fill="#2D6A4F" />
    <rect x="135" y="0" width="16" height="440" fill="#40916C" />
    <rect x="195" y="0" width="26" height="440" fill="#1B4332" />
    <rect x="380" y="0" width="24" height="440" fill="#2D6A4F" />
    <rect x="445" y="0" width="18" height="440" fill="#52B788" />
    <rect x="505" y="0" width="28" height="440" fill="#1B4332" />
    <path d="M235 440 L285 180 L315 180 L365 440 Z" fill="#D9C7A7" stroke="#2B2623" stroke-width="2" />
    <circle cx="300" cy="110" r="46" fill="#FFF8DC" opacity="0.55" />
    `
  ),
  randenTram: makePostcardSvg(
    'Randen Purple Tram',
    'Clattering along Arashiyama tracks',
    '#F5EBD6',
    '#DFC8E8',
    '#8A3B6B',
    `
    <path d="M0 320 L600 320 L600 440 L0 440 Z" fill="#C9BBA5" />
    <rect x="130" y="150" width="340" height="150" rx="18" fill="#6D3B7A" stroke="#2B2623" stroke-width="3" />
    <rect x="155" y="175" width="75" height="60" rx="6" fill="#FAF6EE" stroke="#2B2623" stroke-width="2" />
    <rect x="255" y="175" width="90" height="60" rx="6" fill="#FAF6EE" stroke="#2B2623" stroke-width="2" />
    <rect x="370" y="175" width="75" height="60" rx="6" fill="#FAF6EE" stroke="#2B2623" stroke-width="2" />
    <rect x="130" y="250" width="340" height="12" fill="#E9C46A" />
    <path d="M260 150 L300 95 L340 150" fill="none" stroke="#2B2623" stroke-width="3" />
    <line x1="0" y1="95" x2="600" y2="95" stroke="#2B2623" stroke-width="2" />
    `
  ),
  kinkakuji: makePostcardSvg(
    'Kinkaku-ji Pavilion',
    'Gold leaf shimmering on Mirror Pond',
    '#D6E6F2',
    '#F4E3C1',
    '#C98A1B',
    `
    <rect x="0" y="275" width="600" height="165" fill="#7EA8BE" />
    <path d="M0 275 Q140 215 260 265 T600 245 L600 275 Z" fill="#3B6E52" />
    <polygon points="185,205 415,205 385,175 215,175" fill="#9E6B18" stroke="#2B2623" stroke-width="2" />
    <rect x="220" y="205" width="160" height="62" fill="#E9B949" stroke="#2B2623" stroke-width="2.5" />
    <polygon points="215,175 385,175 360,145 240,145" fill="#9E6B18" stroke="#2B2623" stroke-width="2" />
    <rect x="248" y="145" width="104" height="30" fill="#F2C94C" stroke="#2B2623" stroke-width="2" />
    <polygon points="235,145 365,145 300,108" fill="#9E6B18" stroke="#2B2623" stroke-width="2" />
    <rect x="228" y="288" width="144" height="34" fill="#E9B949" opacity="0.4" />
    `
  ),
  fushimiInari: makePostcardSvg(
    'Fushimi Inari Gates',
    'A thousand vermilion torii up Mt. Inari',
    '#F7E5D4',
    '#E8B89A',
    '#C85A32',
    `
    <rect x="0" y="310" width="600" height="130" fill="#B59E88" />
    <g stroke="#2B2623" stroke-width="2.5">
      <rect x="120" y="110" width="26" height="220" fill="#D94E28" />
      <rect x="454" y="110" width="26" height="220" fill="#D94E28" />
      <rect x="92" y="96" width="416" height="24" rx="6" fill="#C83E1B" />
      <rect x="118" y="138" width="364" height="16" fill="#D94E28" />
      <rect x="195" y="155" width="18" height="165" fill="#E0623E" />
      <rect x="387" y="155" width="18" height="165" fill="#E0623E" />
      <rect x="175" y="146" width="250" height="16" rx="4" fill="#D94E28" />
      <rect x="248" y="190" width="12" height="122" fill="#E87A5A" />
      <rect x="340" y="190" width="12" height="122" fill="#E87A5A" />
      <rect x="235" y="182" width="130" height="12" fill="#E0623E" />
    </g>
    `
  ),
  dotonbori: makePostcardSvg(
    'Dotonbori Canal',
    'Neon reflections & sizzling takoyaki',
    '#1F2937',
    '#3B2F4A',
    '#C85A32',
    `
    <rect x="0" y="265" width="600" height="175" fill="#1C3144" />
    <rect x="65" y="85" width="110" height="150" rx="6" fill="#E76F51" stroke="#FAF6EE" stroke-width="3" />
    <rect x="200" y="65" width="145" height="170" rx="6" fill="#2A9D8F" stroke="#FAF6EE" stroke-width="3" />
    <rect x="370" y="95" width="150" height="140" rx="6" fill="#E9C46A" stroke="#FAF6EE" stroke-width="3" />
    <rect x="80" y="285" width="80" height="14" rx="4" fill="#E76F51" opacity="0.55" />
    <rect x="220" y="295" width="110" height="16" rx="4" fill="#2A9D8F" opacity="0.55" />
    <rect x="395" y="282" width="95" height="14" rx="4" fill="#E9C46A" opacity="0.55" />
    `
  ),
  osakaFerry: makePostcardSvg(
    'Osaka Bay Ferry',
    'Golden hour breeze across the harbor',
    '#F4C095',
    '#7EBDC2',
    '#1F7A8C',
    `
    <circle cx="300" cy="195" r="54" fill="#F29E4C" />
    <rect x="0" y="220" width="600" height="220" fill="#2A6F82" />
    <path d="M0 260 Q120 245 240 260 T480 260 T600 260" fill="none" stroke="#FAF6EE" stroke-width="3" opacity="0.5" />
    <path d="M165 255 L435 255 L405 295 L195 295 Z" fill="#FAF6EE" stroke="#2B2623" stroke-width="3" />
    <rect x="235" y="210" width="130" height="45" rx="6" fill="#C85A32" stroke="#2B2623" stroke-width="2.5" />
    <line x1="285" y1="150" x2="285" y2="210" stroke="#2B2623" stroke-width="3" />
    `
  ),
};

export function createDemoTrip(): HolidayTrip {
  const photos: Record<string, SketchPhoto> = {
    'demo-p1': {
      id: 'demo-p1',
      fileName: 'haruka-express.svg',
      takenAt: '2025-10-14T09:50:00+09:00',
      coords: { lat: 34.432, lng: 135.2304 },
      caption: 'Boarding the JR Haruka Express straight from Kansai Airport',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.harukaTrain,
      tiltDeg: -1.8,
      assignedDayDate: '2025-10-14',
      assignedStopId: 'demo-d1-s1',
    },
    'demo-p2': {
      id: 'demo-p2',
      fileName: 'nishiki-market.svg',
      takenAt: '2025-10-14T13:10:00+09:00',
      coords: { lat: 35.005, lng: 135.7649 },
      caption: 'Warm sesame mochi & matcha lattes under the Nishiki arcade',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.nishikiMarket,
      tiltDeg: 1.9,
      assignedDayDate: '2025-10-14',
      assignedStopId: 'demo-d1-s3',
    },
    'demo-p3': {
      id: 'demo-p3',
      fileName: 'gion-lanterns.svg',
      takenAt: '2025-10-14T18:15:00+09:00',
      coords: { lat: 35.0037, lng: 135.7751 },
      caption: 'Paper lanterns flickering to life along Hanamikoji Street',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.gionLanterns,
      tiltDeg: -1.2,
      assignedDayDate: '2025-10-14',
      assignedStopId: 'demo-d1-s4',
    },
    'demo-p4': {
      id: 'demo-p4',
      fileName: 'arashiyama-bamboo.svg',
      takenAt: '2025-10-15T09:15:00+09:00',
      coords: { lat: 35.0168, lng: 135.6713 },
      caption: 'Early morning wind rustling through the Arashiyama bamboo grove',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.bambooGrove,
      tiltDeg: 2.1,
      assignedDayDate: '2025-10-15',
      assignedStopId: 'demo-d2-s1',
    },
    'demo-p5': {
      id: 'demo-p5',
      fileName: 'randen-tram.svg',
      takenAt: '2025-10-15T11:40:00+09:00',
      coords: { lat: 35.0154, lng: 135.678 },
      caption: 'Caught the single-car purple Randen streetcar through quiet suburbs',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.randenTram,
      tiltDeg: -2.2,
      assignedDayDate: '2025-10-15',
      assignedStopId: 'demo-d2-s2',
    },
    'demo-p6': {
      id: 'demo-p6',
      fileName: 'kinkakuji.svg',
      takenAt: '2025-10-15T14:05:00+09:00',
      coords: { lat: 35.0394, lng: 135.7292 },
      caption: 'Golden Pavilion reflected like a painting on Kyoko-chi Pond',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.kinkakuji,
      tiltDeg: 1.4,
      assignedDayDate: '2025-10-15',
      assignedStopId: 'demo-d2-s3',
    },
    'demo-p7': {
      id: 'demo-p7',
      fileName: 'fushimi-inari.svg',
      takenAt: '2025-10-16T08:45:00+09:00',
      coords: { lat: 34.9671, lng: 135.7727 },
      caption: 'Climbing beneath endless vermilion torii gates on Mount Inari',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.fushimiInari,
      tiltDeg: -1.6,
      assignedDayDate: '2025-10-16',
      assignedStopId: 'demo-d3-s1',
    },
    'demo-p8': {
      id: 'demo-p8',
      fileName: 'dotonbori.svg',
      takenAt: '2025-10-16T14:20:00+09:00',
      coords: { lat: 34.6687, lng: 135.5013 },
      caption: 'Takoyaki & neon reflections by the Dotonbori canal in Osaka',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.dotonbori,
      tiltDeg: 2.0,
      assignedDayDate: '2025-10-16',
      assignedStopId: 'demo-d3-s2',
    },
    'demo-p9': {
      id: 'demo-p9',
      fileName: 'osaka-bay-ferry.svg',
      takenAt: '2025-10-16T17:15:00+09:00',
      coords: { lat: 34.6545, lng: 135.429 },
      caption: 'Sunset harbour loop on the Osaka Bay ferry to close the trip',
      source: 'demo',
      mimeType: 'image/svg+xml',
      demoDataUrl: DEMO_IMAGES.osakaFerry,
      tiltDeg: -1.5,
      assignedDayDate: '2025-10-16',
      assignedStopId: 'demo-d3-s3',
    },
  };

  const day1: SketchbookDay = {
    date: '2025-10-14',
    dayNumber: 1,
    title: 'Haruka Express & Lanterns in Gion',
    summary:
      'Touched down at Kansai Airport and rode the JR Haruka Express straight into Kyoto Station. After a quick subway hop on the Karasuma Line, we grazed our way through Nishiki Market and wandered into Gion just as the wooden teahouse lanterns lit up.',
    weatherSticker: 'partly-cloudy',
    unmatchedPhotoIds: [],
    rawPathPoints: [],
    entries: [
      {
        kind: 'stop',
        stop: {
          id: 'demo-d1-s1',
          name: 'Kansai International Airport',
          address: 'Senshukukokita, Izumisano, Osaka',
          coords: { lat: 34.432, lng: 135.2304 },
          startTime: '2025-10-14T09:00:00+09:00',
          endTime: '2025-10-14T10:05:00+09:00',
          durationMinutes: 65,
          note: 'Picked up ICOCA transit cards and grabbed hot canned coffee from the platform vending machine.',
          photoIds: ['demo-p1'],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d1-r1',
          mode: 'TRAIN',
          rawActivityType: 'IN_TRAIN',
          startTime: '2025-10-14T10:14:00+09:00',
          endTime: '2025-10-14T11:34:00+09:00',
          durationMinutes: 80,
          distanceMeters: 98400,
          startCoords: { lat: 34.432, lng: 135.2304 },
          endCoords: { lat: 34.9858, lng: 135.7588 },
          transitLine: 'JR Haruka Limited Express',
          transitColor: '#2D6A4F',
          fromPlaceName: 'Kansai International Airport',
          toPlaceName: 'Kyoto Station',
          transitStops: [
            { name: 'Kansai Airport', coords: { lat: 34.432, lng: 135.2304 } },
            { name: 'Tennoji', coords: { lat: 34.6475, lng: 135.5133 } },
            { name: 'Shin-Osaka', coords: { lat: 34.7335, lng: 135.5003 } },
            { name: 'Kyoto Station', coords: { lat: 34.9858, lng: 135.7588 } },
          ],
          path: [
            { lat: 34.432, lng: 135.2304 },
            { lat: 34.492, lng: 135.388 },
            { lat: 34.6475, lng: 135.5133 },
            { lat: 34.7335, lng: 135.5003 },
            { lat: 34.855, lng: 135.619 },
            { lat: 34.9858, lng: 135.7588 },
          ],
        },
      },
      {
        kind: 'stop',
        stop: {
          id: 'demo-d1-s2',
          name: 'Kyoto Station',
          address: 'Higashishiokojicho, Shimogyo Ward, Kyoto',
          coords: { lat: 34.9858, lng: 135.7588 },
          startTime: '2025-10-14T11:34:00+09:00',
          endTime: '2025-10-14T12:05:00+09:00',
          durationMinutes: 31,
          note: 'Stashed backpacks in a coin locker and marvelled at the giant glass atrium.',
          photoIds: [],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d1-r2',
          mode: 'SUBWAY',
          rawActivityType: 'IN_SUBWAY',
          startTime: '2025-10-14T12:08:00+09:00',
          endTime: '2025-10-14T12:14:00+09:00',
          durationMinutes: 6,
          distanceMeters: 2100,
          startCoords: { lat: 34.9858, lng: 135.7588 },
          endCoords: { lat: 35.0037, lng: 135.7594 },
          transitLine: 'Karasuma Subway Line (K11 → K09)',
          transitColor: '#2563A6',
          fromPlaceName: 'Kyoto Station',
          toPlaceName: 'Nishiki Market',
          transitStops: [
            { name: 'Kyoto (K11)', coords: { lat: 34.9858, lng: 135.7588 } },
            { name: 'Gojo (K10)', coords: { lat: 34.9956, lng: 135.7596 } },
            { name: 'Shijo (K09)', coords: { lat: 35.0037, lng: 135.7594 } },
          ],
          path: [
            { lat: 34.9858, lng: 135.7588 },
            { lat: 34.9956, lng: 135.7596 },
            { lat: 35.0037, lng: 135.7594 },
            { lat: 35.005, lng: 135.7649 },
          ],
        },
      },
      {
        kind: 'stop',
        stop: {
          id: 'demo-d1-s3',
          name: 'Nishiki Market',
          address: 'Nishikikoji-dori, Nakagyo Ward, Kyoto',
          coords: { lat: 35.005, lng: 135.7649 },
          startTime: '2025-10-14T12:20:00+09:00',
          endTime: '2025-10-14T14:10:00+09:00',
          durationMinutes: 110,
          note: 'Tried yuba sashimi, grilled scallops, and freshly roasted hojicha tea.',
          photoIds: ['demo-p2'],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d1-r3',
          mode: 'WALKING',
          rawActivityType: 'WALKING',
          startTime: '2025-10-14T14:15:00+09:00',
          endTime: '2025-10-14T14:45:00+09:00',
          durationMinutes: 30,
          distanceMeters: 1650,
          startCoords: { lat: 35.005, lng: 135.7649 },
          endCoords: { lat: 35.0037, lng: 135.7751 },
          fromPlaceName: 'Nishiki Market',
          toPlaceName: 'Hanamikoji Street, Gion',
          path: [
            { lat: 35.005, lng: 135.7649 },
            { lat: 35.0046, lng: 135.7689 },
            { lat: 35.0038, lng: 135.7717 },
            { lat: 35.0037, lng: 135.7751 },
          ],
        },
      },
      {
        kind: 'stop',
        stop: {
          id: 'demo-d1-s4',
          name: 'Hanamikoji Street, Gion',
          address: 'Gionmachi Minamigawa, Higashiyama Ward, Kyoto',
          coords: { lat: 35.0037, lng: 135.7751 },
          startTime: '2025-10-14T14:45:00+09:00',
          endTime: '2025-10-14T19:00:00+09:00',
          durationMinutes: 255,
          note: 'Strolled across the Kamo River and stayed until twilight when the amber lanterns glowed.',
          photoIds: ['demo-p3'],
        },
      },
    ],
    stats: {
      totalDistanceMeters: 0,
      walkingMeters: 0,
      transitMeters: 0,
      drivingMeters: 0,
      flightMeters: 0,
      cyclingMeters: 0,
      stopCount: 0,
      photoCount: 0,
      modesUsed: [],
      distanceByMode: {},
    },
  };
  day1.stats = recomputeDayStats(day1, photos);

  const day2: SketchbookDay = {
    date: '2025-10-15',
    dayNumber: 2,
    title: 'Bamboo Groves, Purple Trams & Gold Leaf',
    summary:
      'Beat the crowds to Arashiyama via the JR Sagano Line, then linked up two classic Kyoto rides: the nostalgic single-car Randen Tram and City Bus 205 straight to the shimmering Golden Pavilion.',
    weatherSticker: 'sunny',
    unmatchedPhotoIds: [],
    rawPathPoints: [],
    entries: [
      {
        kind: 'stop',
        stop: {
          id: 'demo-d2-s1',
          name: 'Arashiyama Bamboo Grove',
          address: 'Sagaogurayama Tabuchiyamacho, Ukyo Ward, Kyoto',
          coords: { lat: 35.0168, lng: 135.6713 },
          startTime: '2025-10-15T08:30:00+09:00',
          endTime: '2025-10-15T10:45:00+09:00',
          durationMinutes: 135,
          note: 'Arrived right after sunrise—the sunlight slicing between green stalks felt surreal.',
          photoIds: ['demo-p4'],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d2-r1',
          mode: 'WALKING',
          rawActivityType: 'WALKING',
          startTime: '2025-10-15T10:45:00+09:00',
          endTime: '2025-10-15T11:10:00+09:00',
          durationMinutes: 25,
          distanceMeters: 1150,
          startCoords: { lat: 35.0168, lng: 135.6713 },
          endCoords: { lat: 35.0154, lng: 135.678 },
          fromPlaceName: 'Arashiyama Bamboo Grove',
          toPlaceName: 'Randen Arashiyama Station',
          path: [
            { lat: 35.0168, lng: 135.6713 },
            { lat: 35.0149, lng: 135.6742 },
            { lat: 35.0154, lng: 135.678 },
          ],
        },
      },
      {
        kind: 'stop',
        stop: {
          id: 'demo-d2-s2',
          name: 'Randen Arashiyama Station',
          address: 'Sagatenryuji Tsukurimichicho, Ukyo Ward, Kyoto',
          coords: { lat: 35.0154, lng: 135.678 },
          startTime: '2025-10-15T11:10:00+09:00',
          endTime: '2025-10-15T11:45:00+09:00',
          durationMinutes: 35,
          note: 'Soaked our feet at the station footbath while waiting for the next purple tram.',
          photoIds: ['demo-p5'],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d2-r2',
          mode: 'TRAM',
          rawActivityType: 'IN_TRAM',
          startTime: '2025-10-15T11:48:00+09:00',
          endTime: '2025-10-15T12:12:00+09:00',
          durationMinutes: 24,
          distanceMeters: 5200,
          startCoords: { lat: 35.0154, lng: 135.678 },
          endCoords: { lat: 35.0273, lng: 135.7313 },
          transitLine: 'Randen Kitano Line',
          transitColor: '#C98A1B',
          fromPlaceName: 'Randen Arashiyama Station',
          toPlaceName: 'Kinkaku-ji (Golden Pavilion)',
          transitStops: [
            { name: 'Arashiyama', coords: { lat: 35.0154, lng: 135.678 } },
            { name: 'Katabiranotsuji', coords: { lat: 35.0124, lng: 135.7024 } },
            { name: 'Myoshinji', coords: { lat: 35.0218, lng: 135.7165 } },
            { name: 'Kitano-Hakubaicho', coords: { lat: 35.0273, lng: 135.7313 } },
          ],
          path: [
            { lat: 35.0154, lng: 135.678 },
            { lat: 35.0124, lng: 135.7024 },
            { lat: 35.0218, lng: 135.7165 },
            { lat: 35.0273, lng: 135.7313 },
          ],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d2-r3',
          mode: 'BUS',
          rawActivityType: 'IN_BUS',
          startTime: '2025-10-15T12:18:00+09:00',
          endTime: '2025-10-15T12:28:00+09:00',
          durationMinutes: 10,
          distanceMeters: 1600,
          startCoords: { lat: 35.0273, lng: 135.7313 },
          endCoords: { lat: 35.0394, lng: 135.7292 },
          transitLine: 'Kyoto City Bus 205',
          transitColor: '#8A3B6B',
          fromPlaceName: 'Kitano-Hakubaicho',
          toPlaceName: 'Kinkaku-ji (Golden Pavilion)',
          transitStops: [
            { name: 'Kitano-Hakubaicho', coords: { lat: 35.0273, lng: 135.7313 } },
            { name: 'Waratenjin-mae', coords: { lat: 35.0332, lng: 135.7302 } },
            { name: 'Kinkakujimichi', coords: { lat: 35.0394, lng: 135.7292 } },
          ],
          path: [
            { lat: 35.0273, lng: 135.7313 },
            { lat: 35.0332, lng: 135.7302 },
            { lat: 35.0394, lng: 135.7292 },
          ],
        },
      },
      {
        kind: 'stop',
        stop: {
          id: 'demo-d2-s3',
          name: 'Kinkaku-ji (Golden Pavilion)',
          address: '1 Kinkakujicho, Kita Ward, Kyoto',
          coords: { lat: 35.0394, lng: 135.7292 },
          startTime: '2025-10-15T12:30:00+09:00',
          endTime: '2025-10-15T15:00:00+09:00',
          durationMinutes: 150,
          note: 'Sat at the wooden tea garden at the exit with whisked matcha and wagashi sweets.',
          photoIds: ['demo-p6'],
        },
      },
    ],
    stats: {
      totalDistanceMeters: 0,
      walkingMeters: 0,
      transitMeters: 0,
      drivingMeters: 0,
      flightMeters: 0,
      cyclingMeters: 0,
      stopCount: 0,
      photoCount: 0,
      modesUsed: [],
      distanceByMode: {},
    },
  };
  day2.stats = recomputeDayStats(day2, photos);

  const day3: SketchbookDay = {
    date: '2025-10-16',
    dayNumber: 3,
    title: 'Vermilion Torii & Osaka Bay Sunset',
    summary:
      'Hiked the winding torii trails of Fushimi Inari before taking the Keihan Main Line south to Osaka. Wrapped up the holiday with sizzling takoyaki in Dotonbori and a golden-hour ferry loop across Osaka Bay.',
    weatherSticker: 'breezy',
    unmatchedPhotoIds: [],
    rawPathPoints: [],
    entries: [
      {
        kind: 'stop',
        stop: {
          id: 'demo-d3-s1',
          name: 'Fushimi Inari Taisha',
          address: '68 Fukakusa Yabunouchicho, Fushimi Ward, Kyoto',
          coords: { lat: 34.9671, lng: 135.7727 },
          startTime: '2025-10-16T08:00:00+09:00',
          endTime: '2025-10-16T10:30:00+09:00',
          durationMinutes: 150,
          note: 'Hiked all the way to the Yotsutsuji viewpoint overlooking southern Kyoto.',
          photoIds: ['demo-p7'],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d3-r1',
          mode: 'TRAIN',
          rawActivityType: 'IN_TRAIN',
          startTime: '2025-10-16T10:45:00+09:00',
          endTime: '2025-10-16T11:40:00+09:00',
          durationMinutes: 55,
          distanceMeters: 44800,
          startCoords: { lat: 34.9671, lng: 135.7727 },
          endCoords: { lat: 34.6924, lng: 135.5011 },
          transitLine: 'Keihan Main Line Limited Express',
          transitColor: '#2D6A4F',
          fromPlaceName: 'Fushimi Inari Taisha',
          toPlaceName: 'Dotonbori Canal, Osaka',
          transitStops: [
            { name: 'Fushimi-Inari', coords: { lat: 34.9671, lng: 135.7727 } },
            { name: 'Tambabashi', coords: { lat: 34.9383, lng: 135.7654 } },
            { name: 'Hirakatashi', coords: { lat: 34.8164, lng: 135.6494 } },
            { name: 'Yodoyabashi', coords: { lat: 34.6924, lng: 135.5011 } },
          ],
          path: [
            { lat: 34.9671, lng: 135.7727 },
            { lat: 34.9383, lng: 135.7654 },
            { lat: 34.8164, lng: 135.6494 },
            { lat: 34.6924, lng: 135.5011 },
          ],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d3-r2',
          mode: 'SUBWAY',
          rawActivityType: 'IN_SUBWAY',
          startTime: '2025-10-16T11:46:00+09:00',
          endTime: '2025-10-16T11:55:00+09:00',
          durationMinutes: 9,
          distanceMeters: 2900,
          startCoords: { lat: 34.6924, lng: 135.5011 },
          endCoords: { lat: 34.6687, lng: 135.5013 },
          transitLine: 'Osaka Metro Midosuji Line',
          transitColor: '#2563A6',
          fromPlaceName: 'Yodoyabashi',
          toPlaceName: 'Dotonbori Canal, Osaka',
          transitStops: [
            { name: 'Yodoyabashi', coords: { lat: 34.6924, lng: 135.5011 } },
            { name: 'Shinsaibashi', coords: { lat: 34.6751, lng: 135.5004 } },
            { name: 'Namba', coords: { lat: 34.6687, lng: 135.5013 } },
          ],
          path: [
            { lat: 34.6924, lng: 135.5011 },
            { lat: 34.6751, lng: 135.5004 },
            { lat: 34.6687, lng: 135.5013 },
          ],
        },
      },
      {
        kind: 'stop',
        stop: {
          id: 'demo-d3-s2',
          name: 'Dotonbori Canal, Osaka',
          address: 'Dotonbori, Chuo Ward, Osaka',
          coords: { lat: 34.6687, lng: 135.5013 },
          startTime: '2025-10-16T12:00:00+09:00',
          endTime: '2025-10-16T15:30:00+09:00',
          durationMinutes: 210,
          note: 'Best crispy-outside takoyaki and okonomiyaki right off the Ebisu Bridge.',
          photoIds: ['demo-p8'],
        },
      },
      {
        kind: 'route',
        route: {
          id: 'demo-d3-r3',
          mode: 'FERRY',
          rawActivityType: 'IN_FERRY',
          startTime: '2025-10-16T16:40:00+09:00',
          endTime: '2025-10-16T17:30:00+09:00',
          durationMinutes: 50,
          distanceMeters: 9400,
          startCoords: { lat: 34.6545, lng: 135.429 },
          endCoords: { lat: 34.6545, lng: 135.429 },
          transitLine: 'Santa Maria Osaka Bay Cruise',
          transitColor: '#1F7A8C',
          fromPlaceName: 'Tempozan Harbor Village',
          toPlaceName: 'Tempozan Harbor Village',
          path: [
            { lat: 34.6545, lng: 135.429 },
            { lat: 34.648, lng: 135.411 },
            { lat: 34.636, lng: 135.402 },
            { lat: 34.641, lng: 135.421 },
            { lat: 34.6545, lng: 135.429 },
          ],
        },
      },
      {
        kind: 'stop',
        stop: {
          id: 'demo-d3-s3',
          name: 'Tempozan Harbor Village',
          address: 'Kaigandori, Minato Ward, Osaka',
          coords: { lat: 34.6545, lng: 135.429 },
          startTime: '2025-10-16T17:30:00+09:00',
          endTime: '2025-10-16T18:30:00+09:00',
          durationMinutes: 60,
          note: 'Watched the harbor bridge light up as the sun dipped behind the bay.',
          photoIds: ['demo-p9'],
        },
      },
    ],
    stats: {
      totalDistanceMeters: 0,
      walkingMeters: 0,
      transitMeters: 0,
      drivingMeters: 0,
      flightMeters: 0,
      cyclingMeters: 0,
      stopCount: 0,
      photoCount: 0,
      modesUsed: [],
      distanceByMode: {},
    },
  };
  day3.stats = recomputeDayStats(day3, photos);

  const now = new Date().toISOString();
  return {
    id: 'demo-kansai-autumn',
    title: 'Autumn in Kansai',
    subtitle: 'Kyoto & Osaka · Sample Holiday Sketchbook',
    dateStart: '2025-10-14',
    dateEnd: '2025-10-16',
    createdAt: now,
    updatedAt: now,
    isDemo: true,
    days: [day1, day2, day3],
    photos,
  };
}
