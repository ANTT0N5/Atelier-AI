import { NextRequest, NextResponse } from "next/server";
import { getZai } from "@/lib/zai";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/edit
 * Body: {
 *   imageBase64: string,          // data URL of the user's original photo
 *   prompt: string,               // single-axis edit instruction
 *   size?: string,                // optional, default "864x1152"
 * }
 * Returns: { imageBase64: string }
 *
 * Uses zai.images.generations.edit so the original face, pose, background
 * and clothing are preserved as much as possible — only the requested
 * attribute changes.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const imageBase64: string | undefined = body?.imageBase64;
    const prompt: string | undefined = body?.prompt;
    const size: string = body?.size ?? "864x1152";

    if (!imageBase64 || typeof imageBase64 !== "string") {
      return NextResponse.json(
        { error: "Falta imageBase64" },
        { status: 400 }
      );
    }
    if (!prompt || typeof prompt !== "string" || prompt.trim().length === 0) {
      return NextResponse.json(
        { error: "Falta prompt" },
        { status: 400 }
      );
    }

    const dataUrl = imageBase64.startsWith("data:")
      ? imageBase64
      : `data:image/png;base64,${imageBase64}`;

    const zai = await getZai();

    // Wrap the user prompt with a hard instruction to preserve identity and
    // background. This significantly reduces face drift on most inputs.
    const fullPrompt = `${prompt.trim()}. CRITICAL: keep the person's face, eyes, nose, mouth, skin tone, expression, pose, body shape, and the original background EXACTLY the same. Do NOT generate a new person. Only change the attribute explicitly requested above.`;

    const resp = await zai.images.generations.edit({
      prompt: fullPrompt,
      images: [{ url: dataUrl }],
      size,
    });

    const outBase64: string | undefined = resp?.data?.[0]?.base64;
    if (!outBase64) {
      return NextResponse.json(
        { error: "La API no devolvió una imagen." },
        { status: 502 }
      );
    }

    return NextResponse.json({ imageBase64: outBase64 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[/api/edit] error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
