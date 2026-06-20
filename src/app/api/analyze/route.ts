import { NextRequest, NextResponse } from "next/server";
import { getZai } from "@/lib/zai";
import type { AnalysisResponse, ColorimetryResult, PersonDescription } from "@/lib/stylist";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/analyze
 * Body: { imageBase64: string }  (data URL or raw base64)
 * Returns: AnalysisResponse
 *
 * Uses the ZAI vision model to analyze skin tone, hair, eyes, body type,
 * and produce a season classification (Primavera/Verano/Otoño/Invierno)
 * plus a structured description that downstream /api/generate can use.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const raw: string | undefined = body?.imageBase64;
    const imageUrl: string | undefined = body?.imageUrl;
    const presetDescription: string | undefined = body?.presetDescription;

    if ((!raw || typeof raw !== "string") && (!imageUrl || typeof imageUrl !== "string")) {
      return NextResponse.json(
        { error: "Se requiere imageBase64 o imageUrl" },
        { status: 400 }
      );
    }

    // Normalize to a data URL if base64-only was sent (URLs pass through)
    const dataUrl = raw
      ? raw.startsWith("data:")
        ? raw
        : `data:image/jpeg;base64,${raw}`
      : imageUrl!;

    const zai = await getZai();

    const systemPrompt = `Eres un estilista personal experto en colorimetría analítica. Analizas retratos fotográficos y devuelves EXCLUSIVAMENTE un JSON válido (sin texto adicional, sin markdown) con la siguiente forma exacta:

{
  "colorimetry": {
    "season": "string — una de: Primavera Cálida, Primavera Suave, Verano Fresco, Verano Suave, Otoño Cálido, Otoño Profundo, Invierno Frío, Invierno Profundo",
    "rationale": "string — 2-3 frases explicando por qué se asigna esta estación (tono de piel, contraste, subtono)",
    "skinToneHex": "#rrggbb — tono de piel promedio",
    "hairColorHex": "#rrggbb — color de cabello actual",
    "eyeColorHex": "#rrggbb — color de iris",
    "recommendedColors": [
      { "name": "string", "hex": "#rrggbb", "reason": "string corta" }
    ],
    "avoidColors": [
      { "name": "string", "hex": "#rrggbb" }
    ]
  },
  "person": {
    "description": "string — descripción visual concisa y fotorealista en español, en tercera persona, lista para usar como prompt de generación de imagen (describir: género aparente, rango de edad, etnia, color y textura de cabello, color de ojos, tono de piel, forma de la cara, complexión corporal, vestimenta simple). NO mencionar el fondo.",
    "attributes": {
      "apparentGender": "string",
      "apparentAgeRange": "string",
      "ethnicity": "string",
      "hairStyle": "string",
      "hairColor": "string",
      "eyeColor": "string",
      "skinTone": "string",
      "faceShape": "string",
      "bodyType": "string"
    }
  }
}

Reglas:
- Devuelve SIEMPRE entre 5 y 6 colores recomendados.
- Devuelve SIEMPRE 3 colores a evitar.
- Todos los hex deben ser válidos (#rrggbb).
- description debe tener entre 50 y 90 palabras.
- No añadas comentarios ni texto fuera del JSON.`;

    const completion = await zai.chat.completions.createVision({
      messages: [
        { role: "assistant", content: systemPrompt },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Analiza esta foto de retrato y devuelve el JSON según las instrucciones.",
            },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
      thinking: { type: "disabled" },
    });

    const content: string = completion.choices?.[0]?.message?.content ?? "";

    const parsed = safeParseJson<AnalysisResponse>(content);

    if (!parsed) {
      return NextResponse.json(
        {
          error: "El modelo no devolvió un JSON válido.",
          raw: content.slice(0, 2000),
        },
        { status: 502 }
      );
    }

    // Defensive normalization
    const normalized = normalize(parsed);

    // If caller provided a preset description, override the VLM description
    // so downstream generation is deterministic for preset models.
    if (presetDescription && typeof presetDescription === "string") {
      normalized.person.description = presetDescription;
    }

    return NextResponse.json(normalized);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[/api/analyze] error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/* -------------------------------------------------------------------------- */

function safeParseJson<T>(text: string): T | null {
  if (!text) return null;
  // Strip code fences if present
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  try {
    return JSON.parse(candidate.trim()) as T;
  } catch {
    // Try to locate the first { ... } block
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalize(input: AnalysisResponse): AnalysisResponse {
  const colorimetry: ColorimetryResult = {
    season: input?.colorimetry?.season ?? "Indeterminada",
    rationale: input?.colorimetry?.rationale ?? "",
    skinToneHex: sanitizeHex(input?.colorimetry?.skinToneHex) ?? "#E0B894",
    hairColorHex: sanitizeHex(input?.colorimetry?.hairColorHex) ?? "#3A2820",
    eyeColorHex: sanitizeHex(input?.colorimetry?.eyeColorHex) ?? "#5B3A1E",
    recommendedColors: Array.isArray(input?.colorimetry?.recommendedColors)
      ? input.colorimetry.recommendedColors.slice(0, 6).map((c) => ({
          name: String(c?.name ?? "Color"),
          hex: sanitizeHex(c?.hex) ?? "#888888",
          reason: String(c?.reason ?? ""),
        }))
      : [],
    avoidColors: Array.isArray(input?.colorimetry?.avoidColors)
      ? input.colorimetry.avoidColors.slice(0, 4).map((c) => ({
          name: String(c?.name ?? "Color"),
          hex: sanitizeHex(c?.hex) ?? "#888888",
        }))
      : [],
  };

  const person: PersonDescription = {
    description:
      input?.person?.description ??
      "A person with neutral features, simple plain clothing, studio portrait.",
    attributes: {
      apparentGender: input?.person?.attributes?.apparentGender ?? "—",
      apparentAgeRange: input?.person?.attributes?.apparentAgeRange ?? "—",
      ethnicity: input?.person?.attributes?.ethnicity ?? "—",
      hairStyle: input?.person?.attributes?.hairStyle ?? "—",
      hairColor: input?.person?.attributes?.hairColor ?? "—",
      eyeColor: input?.person?.attributes?.eyeColor ?? "—",
      skinTone: input?.person?.attributes?.skinTone ?? "—",
      faceShape: input?.person?.attributes?.faceShape ?? "—",
      bodyType: input?.person?.attributes?.bodyType ?? "—",
    },
  };

  return { colorimetry, person };
}

function sanitizeHex(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const m = s.match(/#?[0-9a-fA-F]{6}\b/);
  if (!m) return null;
  return m[0].startsWith("#") ? m[0] : `#${m[0]}`;
}
