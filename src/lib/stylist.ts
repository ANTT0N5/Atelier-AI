/**
 * Shared types and constants for the AI Personal Stylist app.
 */

export interface ColorimetryResult {
  /** Human-readable season, e.g. "Primavera Cálida" */
  season: string;
  /** Short description of why this season was assigned */
  rationale: string;
  /** Detected skin tone (hex) */
  skinToneHex: string;
  /** Detected hair color (hex) */
  hairColorHex: string;
  /** Detected eye color (hex) */
  eyeColorHex: string;
  /** 4-6 recommended clothing colors with hex + name + reason */
  recommendedColors: RecommendedColor[];
  /** Colors to avoid */
  avoidColors: { name: string; hex: string }[];
}

export interface RecommendedColor {
  name: string;
  hex: string;
  reason: string;
}

export interface PersonDescription {
  /** Short visual description used as the base for image generation */
  description: string;
  /** Coarse attributes for UI display */
  attributes: {
    apparentGender: string;
    apparentAgeRange: string;
    ethnicity: string;
    hairStyle: string;
    hairColor: string;
    eyeColor: string;
    skinTone: string;
    faceShape: string;
    bodyType: string;
  };
}

export interface AnalysisResponse {
  colorimetry: ColorimetryResult;
  person: PersonDescription;
}

export interface GenerateRequest {
  /** Base description returned by /api/analyze */
  description: string;
  /** Optional new hairstyle */
  hairStyle?: string;
  /** Optional clothing color name (e.g. "burgundy") */
  clothingColor?: string;
  /** Optional clothing type (e.g. "Camiseta", "Camisa", "Vestido") */
  clothingType?: string;
  /** Optional accessory (e.g. "Gafas de sol", "Sombrero") */
  accessory?: string;
}

export interface GenerateResponse {
  imageBase64: string;
  prompt: string;
}

export interface PresetModel {
  id: string;
  label: string;
  imageUrl: string;
  /** Description used as base for generation (matches analyze output format) */
  description: string;
}

/* -------------------------------------------------------------------------- */
/*                            AI Recommendations                              */
/* -------------------------------------------------------------------------- */

export interface RecommendedStyle {
  hairStyleId: string;
  clothingColorId: string;
  clothingTypeId: string;
  accessoryId: string;
}

export interface Recommendation {
  /** Short, evocative title like "Elegancia atemporal" */
  title: string;
  /** 1-2 sentence reason explaining why this fits the user */
  reason: string;
  /** The full style combination */
  style: RecommendedStyle;
}

export interface RecommendRequest {
  colorimetry: ColorimetryResult;
  person: PersonDescription;
}

export interface RecommendResponse {
  recommendations: Recommendation[];
}

/* -------------------------------------------------------------------------- */
/*                          Pre-generation variant                            */
/* -------------------------------------------------------------------------- */

export type VariantCategory = "hair" | "color" | "clothing" | "accessory";

export interface VariantRequest {
  /** Unique id, e.g. "hair:bob" */
  id: string;
  category: VariantCategory;
  /** Display label */
  label: string;
  /** Optional hex for color swatches */
  hex?: string;
  /** GenerateRequest payload */
  payload: GenerateRequest;
}

export type VariantStatus = "pending" | "loading" | "done" | "error";

export interface VariantState {
  id: string;
  category: VariantCategory;
  label: string;
  hex?: string;
  status: VariantStatus;
  image?: string; // data URL
  error?: string;
}

/* -------------------------------------------------------------------------- */
/*                              Style options                                 */
/*  Each option now carries TWO prompts:                                      */
/*  - `gen`: prompt used when generating from scratch (description-based)     */
/*  - `edit`: instruction used when editing the user's real photo             */
/* -------------------------------------------------------------------------- */

export const HAIRSTYLES = [
  { id: "original", label: "Original", gen: "", edit: "" },
  {
    id: "bob",
    label: "Bob cortado",
    gen: "sleek bob haircut, chin length, straight",
    edit:
      "Change ONLY the hairstyle to a sleek chin-length straight bob haircut. Keep the natural hair color.",
  },
  {
    id: "long_wavy",
    label: "Largo ondulado",
    gen: "long wavy hair, flowing locks past shoulders",
    edit:
      "Change ONLY the hairstyle to long wavy hair flowing past the shoulders. Keep the natural hair color.",
  },
  {
    id: "pixie",
    label: "Pixie",
    gen: "short pixie cut, cropped close on sides",
    edit:
      "Change ONLY the hairstyle to a short pixie cut cropped close on the sides. Keep the natural hair color.",
  },
  {
    id: "curly",
    label: "Rizos definidos",
    gen: "voluminous defined curly hair",
    edit:
      "Change ONLY the hairstyle to voluminous defined curly hair. Keep the natural hair color.",
  },
  {
    id: "bun",
    label: "Moño",
    gen: "hair tied in a neat bun",
    edit:
      "Change ONLY the hairstyle by tying the hair into a neat bun on top of the head. Keep the natural hair color.",
  },
  {
    id: "ponytail",
    label: "Coleta",
    gen: "hair pulled back into a ponytail",
    edit:
      "Change ONLY the hairstyle by pulling the hair back into a ponytail. Keep the natural hair color.",
  },
  {
    id: "undercut",
    label: "Undercut",
    gen: "undercut with longer top, edgy style",
    edit:
      "Change ONLY the hairstyle to an undercut with longer hair on top, edgy style. Keep the natural hair color.",
  },
] as const;

export const CLOTHING_COLORS = [
  { id: "white", label: "Blanco", hex: "#FFFFFF", gen: "white", edit: "Change ONLY the color of the top garment to pure white. Keep the same garment style." },
  { id: "black", label: "Negro", hex: "#111111", gen: "black", edit: "Change ONLY the color of the top garment to solid black. Keep the same garment style." },
  { id: "burgundy", label: "Burdeos", hex: "#6E1423", gen: "burgundy", edit: "Change ONLY the color of the top garment to deep burgundy red. Keep the same garment style." },
  { id: "navy", label: "Azul marino", hex: "#1F2A44", gen: "navy blue", edit: "Change ONLY the color of the top garment to dark navy blue. Keep the same garment style." },
  { id: "olive", label: "Verde oliva", hex: "#5B6238", gen: "olive green", edit: "Change ONLY the color of the top garment to olive green. Keep the same garment style." },
  { id: "terracotta", label: "Terracota", hex: "#C66B3D", gen: "terracotta", edit: "Change ONLY the color of the top garment to warm terracotta orange. Keep the same garment style." },
  { id: "mustard", label: "Mostaza", hex: "#D4A017", gen: "mustard yellow", edit: "Change ONLY the color of the top garment to mustard yellow. Keep the same garment style." },
  { id: "dusty_pink", label: "Rosa polvo", hex: "#D8A0A8", gen: "dusty pink", edit: "Change ONLY the color of the top garment to dusty rose pink. Keep the same garment style." },
  { id: "teal", label: "Teal", hex: "#0F6E6E", gen: "teal", edit: "Change ONLY the color of the top garment to teal. Keep the same garment style." },
  { id: "charcoal", label: "Gris carbón", hex: "#3A3A3A", gen: "charcoal grey", edit: "Change ONLY the color of the top garment to charcoal grey. Keep the same garment style." },
  { id: "camel", label: "Camel", hex: "#C19A6B", gen: "camel beige", edit: "Change ONLY the color of the top garment to camel beige. Keep the same garment style." },
  { id: "plum", label: "Ciruela", hex: "#5C2A4A", gen: "plum purple", edit: "Change ONLY the color of the top garment to plum purple. Keep the same garment style." },
] as const;

export const CLOTHING_TYPES = [
  { id: "tshirt", label: "Camiseta", gen: "fitted t-shirt", edit: "Change ONLY the top garment to a simple fitted t-shirt." },
  { id: "shirt", label: "Camisa", gen: "button-up shirt", edit: "Change ONLY the top garment to a button-up shirt." },
  { id: "blouse", label: "Blusa", gen: "elegant blouse", edit: "Change ONLY the top garment to an elegant blouse." },
  { id: "sweater", label: "Jersey", gen: "cozy knit sweater", edit: "Change ONLY the top garment to a cozy knit sweater." },
  { id: "blazer", label: "Americana", gen: "tailored blazer", edit: "Change ONLY the top garment to a tailored blazer." },
  { id: "dress", label: "Vestido", gen: "elegant dress", edit: "Change ONLY the top garment to an elegant dress." },
] as const;

export const ACCESSORIES = [
  { id: "none", label: "Ninguno", gen: "", edit: "" },
  { id: "sunglasses", label: "Gafas de sol", gen: "wearing stylish sunglasses", edit: "Add ONLY a pair of stylish sunglasses on the person. Do not change anything else." },
  { id: "glasses", label: "Gafas graduadas", gen: "wearing thin-frame eyeglasses", edit: "Add ONLY a pair of thin-frame eyeglasses on the person. Do not change anything else." },
  { id: "hat", label: "Sombrero", gen: "wearing a fashionable hat", edit: "Add ONLY a fashionable hat on the person's head. Do not change anything else." },
  { id: "cap", label: "Gorra", gen: "wearing a baseball cap", edit: "Add ONLY a baseball cap on the person's head. Do not change anything else." },
  { id: "earrings", label: "Pendientes", gen: "wearing subtle earrings", edit: "Add ONLY subtle earrings. Do not change anything else." },
  { id: "scarf", label: "Pañuelo", gen: "wearing a silk scarf around the neck", edit: "Add ONLY a silk scarf around the neck. Do not change anything else." },
] as const;

/* -------------------------------------------------------------------------- */
/*                              Color helpers                                 */
/* -------------------------------------------------------------------------- */

/** Parse a hex color to RGB 0-255 */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h.split("").map((c) => c + c).join("")
      : h.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

/** Convert RGB to OKLCH-inspired lightness 0-1 (perceptual-ish) */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  // sRGB → linear
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const R = toLin(r);
  const G = toLin(g);
  const B = toLin(b);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}
