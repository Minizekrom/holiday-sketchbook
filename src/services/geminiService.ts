import type {
  AppSettings,
  SketchbookDay,
  SketchPhoto,
} from '../types/sketchbook';
import { formatDistance, formatDuration, formatTimeRange, TRANSPORT_META } from '../utils/transportMeta';

async function blobToResizedBase64Jpeg(blob: Blob, maxDim = 768): Promise<string | null> {
  try {
    const imgUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imgUrl;
      });
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      return dataUrl.split(',')[1] ?? null;
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  } catch {
    return null;
  }
}

interface GeminiCandidateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

export interface GeneratedDayJournal {
  title: string;
  summary: string;
  stopNotes: Record<string, string>;
}

export async function generateDayJournal(
  day: SketchbookDay,
  photos: Record<string, SketchPhoto>,
  getBlob: (photoId: string) => Promise<Blob | undefined>,
  settings: AppSettings
): Promise<GeneratedDayJournal> {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Add your Gemini API key in Settings to generate AI sketchbook entries.');
  }

  const itineraryLines: string[] = [];
  for (const entry of day.entries) {
    if (entry.kind === 'stop') {
      const s = entry.stop;
      itineraryLines.push(
        `- STOP [id=${s.id}]: ${s.name} (${formatTimeRange(s.startTime, s.endTime)}, ${formatDuration(
          s.durationMinutes
        )})${s.address ? ` — ${s.address}` : ''}${s.note ? ` | Existing note: ${s.note}` : ''}`
      );
    } else {
      const r = entry.route;
      const meta = TRANSPORT_META[r.mode];
      const line = r.transitLine ? ` via ${r.transitLine}` : '';
      const stops =
        r.transitStops && r.transitStops.length > 0
          ? ` (stops: ${r.transitStops.map((ts) => ts.name).join(' -> ')})`
          : '';
      itineraryLines.push(
        `- ROUTE: ${meta.label}${line}, ${formatDistance(r.distanceMeters, settings.distanceUnit)}, ${formatDuration(
          r.durationMinutes
        )}${stops}`
      );
    }
  }

  // Gather up to 4 real photo blobs from this day to give Gemini visual context
  const dayPhotoIds: string[] = [];
  for (const entry of day.entries) {
    if (entry.kind === 'stop') dayPhotoIds.push(...entry.stop.photoIds);
  }
  dayPhotoIds.push(...day.unmatchedPhotoIds);

  const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
  for (const pid of dayPhotoIds.slice(0, 4)) {
    const p = photos[pid];
    if (!p || p.source === 'demo') continue;
    const blob = await getBlob(pid);
    if (!blob) continue;
    const b64 = await blobToResizedBase64Jpeg(blob, 768);
    if (b64) {
      imageParts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
    }
  }

  const prompt = `You are writing a warm, vivid, first-person holiday travel sketchbook entry for Day ${day.dayNumber} (${day.date}).
Based strictly on the real itinerary and photos below, write:
1. A short evocative sketchbook chapter title (3-7 words, no "Day X:" prefix).
2. A concise, warm 2-3 sentence journal summary mentioning the highlights and how I got around (trains, buses, walking, etc.).
3. A short 1-sentence handwritten-style margin note for each stop ID.

Itinerary:
${itineraryLines.join('\n') || '(No recorded timeline stops yet)'}

Respond ONLY with valid JSON matching this exact shape:
{
  "title": "string",
  "summary": "string",
  "stopNotes": { "<stopId>": "string" }
}`;

  const model = settings.geminiModel || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [{ text: prompt }, ...imageParts],
        },
      ],
      generationConfig: {
        temperature: 0.7,
        responseMimeType: 'application/json',
      },
    }),
  });

  const data = (await res.json()) as GeminiCandidateResponse;
  if (!res.ok) {
    throw new Error(data.error?.message || `Gemini API returned ${res.status}.`);
  }

  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned) as Partial<GeneratedDayJournal>;

  return {
    title: parsed.title?.trim() || day.title,
    summary: parsed.summary?.trim() || day.summary,
    stopNotes: parsed.stopNotes && typeof parsed.stopNotes === 'object' ? parsed.stopNotes : {},
  };
}

export async function generatePhotoCaption(
  photo: SketchPhoto,
  blob: Blob | undefined,
  placeContext: string | undefined,
  settings: AppSettings
): Promise<string> {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('Add your Gemini API key in Settings to generate photo captions.');
  }

  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
    {
      text: `Write a short, warm, handwritten Polaroid caption (6 to 14 words, no hashtags, no quotes) for this holiday travel photo.${
        placeContext ? ` Location context: ${placeContext}.` : ''
      }${photo.takenAt ? ` Taken at: ${photo.takenAt}.` : ''}`,
    },
  ];

  if (blob) {
    const b64 = await blobToResizedBase64Jpeg(blob, 768);
    if (b64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
    }
  }

  const model = settings.geminiModel || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { temperature: 0.7 },
    }),
  });

  const data = (await res.json()) as GeminiCandidateResponse;
  if (!res.ok) {
    throw new Error(data.error?.message || `Gemini API returned ${res.status}.`);
  }

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
  return text.replace(/^["']|["']$/g, '');
}
