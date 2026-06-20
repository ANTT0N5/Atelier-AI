import { NextRequest, NextResponse } from "next/server";
import { getZai } from "@/lib/zai";
import {
  HAIRSTYLES,
  CLOTHING_COLORS,
  CLOTHING_TYPES,
  ACCESSORIES,
  type RecommendRequest,
  type RecommendResponse,
  type Recommendation,
} from "@/lib/stylist";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/recommend
 * Body: RecommendRequest  ({ colorimetry, person })
 * Returns: RecommendResponse  with 3 full style recommendations.
 *
 * The LLM chooses 3 distinct combinations of hairstyle + clothing color +
 * clothing type + accessory, based on the user's colorimetry season and
 * facial features.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as RecommendRequest;

    if (!body?.colorimetry || !body?.person) {
      return NextResponse.json(
        { error: "Se requiere colorimetry y person" },
        { status: 400 }
      );
    }

    const zai = await getZai();

    const hairstylesList = HAIRSTYLES.filter((h) => h.id !== "original")
      .map((h) => `${h.id} (${h.label})`)
      .join(", ");
    const colorsList = CLOTHING_COLORS.map((c) => `${c.id} (${c.label})`).join(
      ", "
    );
    const clothingTypesList = CLOTHING_TYPES.map(
      (c) => `${c.id} (${c.label})`
    ).join(", ");
    const accessoriesList = ACCESSORIES.filter((a) => a.id !== "none")
      .map((a) => `${a.id} (${a.label})`)
      .join(", ");

    const systemPrompt = `Eres un estilista personal experto. Recibes el análisis de colorimetría y los rasgos faciales de una persona, y debes proponer 3 combinaciones completas de estilo (peinado + color de prenda + tipo de prenda + accesorio) que le favorezcan especialmente.

Devuelves EXCLUSIVAMENTE un JSON válido (sin markdown, sin texto adicional) con esta forma exacta:

{
  "recommendations": [
    {
      "title": "string — nombre corto evocador (máx 4 palabras), ej. 'Elegancia atemporal'",
      "reason": "string — 1-2 frases explicando por qué encaja con la colorimetría y facciones",
      "style": {
        "hairStyleId": "string — uno de los IDs listados",
        "clothingColorId": "string",
        "clothingTypeId": "string",
        "accessoryId": "string — usar 'none' si no conviene accesorio"
      }
    }
  ]
}

Reglas:
- Devuelve EXACTAMENTE 3 recomendaciones, todas distintas entre sí.
- Los IDs deben coincidir exactamente con los listados.
- Cada recomendación debe estar justificada por la estación cromática o por las facciones (forma de la cara, etc.).
- No añadas texto fuera del JSON.`;

    const userPrompt = `Análisis:
- Estación cromática: ${body.colorimetry.season}
- Justificación: ${body.colorimetry.rationale}
- Tono de piel: ${body.colorimetry.skinToneHex}
- Color de pelo: ${body.colorimetry.hairColorHex}
- Color de ojos: ${body.colorimetry.eyeColorHex}
- Colores recomendados: ${body.colorimetry.recommendedColors
      .map((c) => `${c.name} (${c.hex})`)
      .join(", ")}

Rasgos faciales y atributos:
${JSON.stringify(body.person.attributes, null, 2)}

Opciones disponibles (usa solo estos IDs):
- Peinados: ${hairstylesList}
- Colores de ropa: ${colorsList}
- Tipos de prenda: ${clothingTypesList}
- Accesorios: ${accessoriesList}, none (sin accesorio)

Propón las 3 mejores combinaciones completas en formato JSON según las reglas.`;

    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      thinking: { type: "disabled" },
    });

    const content: string = completion.choices?.[0]?.message?.content ?? "";
    const parsed = safeParseJson<RecommendResponse>(content);

    if (!parsed || !Array.isArray(parsed.recommendations)) {
      return NextResponse.json(
        { error: "El modelo no devolvió JSON válido", raw: content.slice(0, 1500) },
        { status: 502 }
      );
    }

    const recommendations = parsed.recommendations
      .slice(0, 3)
      .map((r, i): Recommendation => ({
        title: String(r?.title ?? `Combinación ${i + 1}`),
        reason: String(r?.reason ?? ""),
        style: {
          hairStyleId: String(r?.style?.hairStyleId ?? "original"),
          clothingColorId: String(r?.style?.clothingColorId ?? "black"),
          clothingTypeId: String(r?.style?.clothingTypeId ?? "tshirt"),
          accessoryId: String(r?.style?.accessoryId ?? "none"),
        },
      }));

    return NextResponse.json({ recommendations });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[/api/recommend] error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

function safeParseJson<T>(text: string): T | null {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  try {
    return JSON.parse(candidate.trim()) as T;
  } catch {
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
