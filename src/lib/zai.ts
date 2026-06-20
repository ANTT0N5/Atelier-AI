import crypto from "crypto";

/**
 * ZAI client wrapper for the PUBLIC BigModel / Z.ai API.
 *
 * WHY THIS EXISTS:
 * The `z-ai-web-dev-sdk` package was designed for an internal Z.ai endpoint
 * that is not publicly accessible. When called against the public API
 * (open.bigmodel.cn / api.z.ai), it returns 404 because the routes differ:
 *
 *   SDK calls:        POST /chat/completions/vision          ← 404
 *   Public API wants: POST /chat/completions  (with model)   ← 200
 *
 * This wrapper exposes the SAME interface as the SDK
 * (zai.chat.completions.create / createVision / zai.images.generations.edit)
 * but under the hood calls the public BigModel REST API directly with fetch.
 *
 * ENVIRONMENT VARIABLES (server-only, never exposed to client):
 *   ZAI_BASE_URL  → e.g. https://open.bigmodel.cn/api/paas/v4
 *   ZAI_API_KEY   → API key in format "id.secret"
 *
 * LOCAL DEVELOPMENT:
 * If env vars are missing, falls back to the SDK's default loader
 * (reads .z-ai-config from disk) — keeps local dev unchanged.
 */

interface ZaiConfig {
  baseUrl: string;
  apiKey: string;
}

interface ChatMessage {
  role: string;
  content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
}

interface ChatCompletionBody {
  messages: ChatMessage[];
  thinking?: { type: string };
  model?: string;
  temperature?: number;
  max_tokens?: number;
}

interface ChatCompletionResponse {
  choices: Array<{ message: { content: string }; finish_reason: string }>;
}

interface ImageEditBody {
  prompt: string;
  images: Array<{ url: string }>;
  size?: string;
}

interface ImageEditResponse {
  data: Array<{ base64: string }>;
}

class ZaiClient {
  constructor(private config: ZaiConfig) {}

  private makeJwt(): string {
    const [id, secret] = this.config.apiKey.split(".");
    if (!id || !secret) {
      throw new Error(
        "ZAI_API_KEY must be in 'id.secret' format (BigModel/Zhipu API key). Got: malformed key."
      );
    }
    const now = Math.floor(Date.now() / 1000);
    const payload = { api_key: id, exp: now + 3600, timestamp: now };
    const header = { alg: "HS256", sign_type: "SIGN" };
    const b64url = (o: unknown) =>
      Buffer.from(JSON.stringify(o)).toString("base64url");
    const data = `${b64url(header)}.${b64url(payload)}`;
    const signature = crypto
      .createHmac("sha256", secret)
      .update(data)
      .digest("base64url");
    return `${data}.${signature}`;
  }

  private async callApi(path: string, body: unknown): Promise<unknown> {
    const url = `${this.config.baseUrl}${path}`;
    const token = this.makeJwt();

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(
        `API request failed with status ${res.status}: ${text}`
      );
    }

    return await res.json();
  }

  /* ----- Chat completions (text) ----- */
  chat = {
    completions: {
      create: async (body: ChatCompletionBody): Promise<ChatCompletionResponse> => {
        const payload = {
          model: body.model ?? "glm-4-flash",
          messages: body.messages,
          ...(body.thinking ? { thinking: body.thinking } : {}),
          ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
          ...(body.max_tokens !== undefined ? { max_tokens: body.max_tokens } : {}),
        };
        return (await this.callApi("/chat/completions", payload)) as ChatCompletionResponse;
      },

      createVision: async (body: ChatCompletionBody): Promise<ChatCompletionResponse> => {
        // Vision uses the SAME endpoint, just with the glm-4v model
        const payload = {
          model: body.model ?? "glm-4v",
          messages: body.messages,
          ...(body.thinking ? { thinking: body.thinking } : {}),
        };
        return (await this.callApi("/chat/completions", payload)) as ChatCompletionResponse;
      },
    },
  };

  /* ----- Image generation / edit ----- */
  images = {
    generations: {
      edit: async (body: ImageEditBody): Promise<ImageEditResponse> => {
        // BigModel's cogview-4 supports image editing via the `image` field
        // (single image, base64 data URL or http URL).
        const imageUrl = body.images?.[0]?.url;
        if (!imageUrl) {
          throw new Error("images[0].url is required for image edit");
        }
        const payload = {
          model: "cogview-4",
          prompt: body.prompt,
          image: imageUrl,
          size: body.size ?? "1024x1024",
        };
        const resp = (await this.callApi("/images/generations", payload)) as {
          data: Array<{ url?: string; b64_json?: string; base64?: string }>;
        };

        // Normalize response to match SDK shape ({ data: [{ base64 }] })
        const base64 = resp.data?.[0]?.b64_json ?? resp.data?.[0]?.base64 ?? "";
        return { data: [{ base64 }] };
      },
    },
  };
}

let cached: ZaiClient | null = null;

export async function getZai(): Promise<ZaiClient> {
  if (cached) return cached;

  const baseUrl = process.env.ZAI_BASE_URL;
  const apiKey = process.env.ZAI_API_KEY;

  if (baseUrl && apiKey) {
    cached = new ZaiClient({ baseUrl, apiKey });
    return cached;
  }

  // Fallback for local dev (when env vars are not set, read .z-ai-config via SDK)
  // — only used in local sandbox, not in Vercel production.
  const ZAISdk = (await import("z-ai-web-dev-sdk")).default;
  return (await ZAISdk.create()) as unknown as ZaiClient;
}
