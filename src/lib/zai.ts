import ZAI from "z-ai-web-dev-sdk";
import fs from "fs/promises";
import path from "path";

/**
 * Returns a configured ZAI client.
 *
 * Resolution order:
 *  1. If a `.z-ai-config` file already exists in the project root or home
 *     dir, the SDK picks it up — used for local development.
 *  2. Otherwise, we build the config from environment variables
 *     (ZAI_BASE_URL, ZAI_API_KEY) and write a temporary `.z-ai-config` to
 *     the current working directory so the SDK can read it — used in
 *     serverless deployments like Vercel.
 *
 * NEVER expose ZAI_API_KEY to the client. This file is server-only.
 */
let cached: ZAI | null = null;
let initPromise: Promise<ZAI> | null = null;

export async function getZai(): Promise<ZAI> {
  if (cached) return cached;
  if (!initPromise) initPromise = doInit();
  cached = await initPromise;
  return cached;
}

async function doInit(): Promise<ZAI> {
  // Try the default loader first (works if .z-ai-config already exists)
  try {
    return await ZAI.create();
  } catch {
    // Fall through to env-var path
  }

  const baseUrl = process.env.ZAI_BASE_URL;
  const apiKey = process.env.ZAI_API_KEY;

  if (!baseUrl || !apiKey) {
    throw new Error(
      "ZAI configuration missing. Either create a .z-ai-config file or set ZAI_BASE_URL and ZAI_API_KEY environment variables."
    );
  }

  // Write a temporary config file in the current working directory
  const configPath = path.join(process.cwd(), ".z-ai-config");
  const configContent = JSON.stringify({ baseUrl, apiKey });
  try {
    await fs.writeFile(configPath, configContent, { mode: 0o600 });
  } catch (err) {
    // If we can't write (read-only FS), try the home directory
    const homeConfig = path.join(process.env.HOME || "/tmp", ".z-ai-config");
    await fs.writeFile(homeConfig, configContent, { mode: 0o600 });
  }

  return await ZAI.create();
}
