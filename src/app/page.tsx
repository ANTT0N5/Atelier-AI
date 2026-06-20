"use client";

import * as React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Upload,
  Sparkles,
  Loader2,
  RotateCcw,
  Download,
  AlertCircle,
  Palette,
  Scissors,
  Shirt,
  Glasses,
  Trophy,
  CheckCircle2,
  XCircle,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  HAIRSTYLES,
  CLOTHING_COLORS,
  CLOTHING_TYPES,
  ACCESSORIES,
  type AnalysisResponse,
  type Recommendation,
  type VariantCategory,
  type VariantState,
} from "@/lib/stylist";

type Phase = "home" | "processing" | "results";

/* -------------------------------------------------------------------------- */
/*                    Variant plan: which variants to build                   */
/* -------------------------------------------------------------------------- */

/**
 * Each variant plan now uses the EDIT mode: we send the user's original photo
 * to /api/edit and ask it to change ONLY ONE axis. The face, body, background
 * and pose are preserved.
 */
interface EditVariantPlan {
  id: string;
  category: VariantCategory;
  label: string;
  hex?: string;
  /** Single-axis edit prompt sent to /api/edit */
  editPrompt: string;
}

function buildVariantPlans(): EditVariantPlan[] {
  const plans: EditVariantPlan[] = [];

  // Hair variants
  for (const h of HAIRSTYLES) {
    if (h.id === "original" || !h.edit) continue;
    plans.push({
      id: `hair:${h.id}`,
      category: "hair",
      label: h.label,
      editPrompt: h.edit,
    });
  }

  // Color variants (one per clothing color)
  for (const c of CLOTHING_COLORS) {
    plans.push({
      id: `color:${c.id}`,
      category: "color",
      label: c.label,
      hex: c.hex,
      editPrompt: c.edit,
    });
  }

  // Clothing type variants
  for (const t of CLOTHING_TYPES) {
    plans.push({
      id: `clothing:${t.id}`,
      category: "clothing",
      label: t.label,
      editPrompt: t.edit,
    });
  }

  // Accessory variants
  for (const a of ACCESSORIES) {
    if (a.id === "none" || !a.edit) continue;
    plans.push({
      id: `accessory:${a.id}`,
      category: "accessory",
      label: a.label,
      editPrompt: a.edit,
    });
  }

  return plans;
}

/**
 * Builds a single combined edit prompt for an AI recommendation (multi-axis).
 * The instruction tells the model to apply hair + color + type + accessory
 * together, while still preserving the face.
 */
function buildRecommendationEditPrompt(rec: Recommendation): string {
  const bits: string[] = [];
  const hair = HAIRSTYLES.find((h) => h.id === rec.style.hairStyleId);
  const color = CLOTHING_COLORS.find((c) => c.id === rec.style.clothingColorId);
  const type = CLOTHING_TYPES.find((t) => t.id === rec.style.clothingTypeId);
  const acc = ACCESSORIES.find((a) => a.id === rec.style.accessoryId);

  if (hair?.edit) bits.push(hair.edit);
  if (color?.edit) bits.push(color.edit);
  if (type?.edit) bits.push(type.edit);
  if (acc?.edit) bits.push(acc.edit);

  if (bits.length === 0) return "Keep the photo unchanged.";

  // Merge into a single instruction with clear "and" connectors
  const merged = bits
    .map((b) => b.replace(/^Change ONLY /, "").replace(/^Add ONLY /, "Add "))
    .join(" AND ");

  return `Apply the following changes to the person in the photo: ${merged}. IMPORTANT: keep the person's face, eyes, nose, mouth, skin tone, expression, pose, body shape, and the background EXACTLY the same. Do NOT generate a new person.`;
}

/* -------------------------------------------------------------------------- */
/*                              Concurrency pool                              */
/* -------------------------------------------------------------------------- */

async function runPool<T>(
  items: T[],
  fn: (item: T, signal: AbortSignal) => Promise<void>,
  limit: number,
  signal: AbortSignal
) {
  const queue = [...items];
  const workers = Array.from({ length: limit }, async () => {
    while (queue.length > 0 && !signal.aborted) {
      const item = queue.shift();
      if (!item) break;
      await fn(item, signal);
    }
  });
  await Promise.allSettled(workers);
}

/* ========================================================================== */
/*                                  Page                                       */
/* ========================================================================== */

export default function Home() {
  const { toast } = useToast();

  const [phase, setPhase] = React.useState<Phase>("home");
  const [originalImage, setOriginalImage] = React.useState<string | null>(null);
  const [analysis, setAnalysis] = React.useState<AnalysisResponse | null>(null);
  const [recommendations, setRecommendations] = React.useState<Recommendation[]>([]);
  const [recImages, setRecImages] = React.useState<Record<string, string>>({}); // recIndex -> dataURL
  const [variants, setVariants] = React.useState<VariantState[]>([]);
  const [progress, setProgress] = React.useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });

  const abortRef = React.useRef<AbortController | null>(null);

  /* ---------------------------- upload handlers ---------------------------- */

  const onFileSelected = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      toast({ title: "Archivo no válido", description: "Sube una imagen (JPG/PNG).", variant: "destructive" });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast({ title: "Imagen demasiado grande", description: "Máximo 8 MB.", variant: "destructive" });
      return;
    }
    const dataUrl = await readAsDataUrl(file);
    await startAnalysis(dataUrl);
  };

  /* ------------------------------ analysis flow ----------------------------- */

  const startAnalysis = async (imageDataUrl: string) => {
    // Abort any previous run
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPhase("processing");
    setOriginalImage(imageDataUrl);
    setAnalysis(null);
    setRecommendations([]);
    setRecImages({});
    setVariants([]);
    setProgress({ done: 0, total: 0 });

    try {
      // `imageDataUrl` is already a base64 data URL coming from the file input.
      // It is only held in memory and sent to the AI APIs for analysis/editing.
      // It is never persisted to disk or any database.
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl: imageDataUrl }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Error desconocido" }));
        throw new Error(err.error || "Error en análisis");
      }
      const data: AnalysisResponse = await res.json();
      setAnalysis(data);

      // Move to results immediately so user sees original photo + analysis
      setPhase("results");

      // Run recommendations FIRST (uses LLM, light call). When done, kicks off
      // the 3 recommendation image edits sequentially.
      // Then starts the variant gallery edit pool (concurrency=2).
      // Sequencing avoids hitting upstream rate limits.
      void (async () => {
        await runRecommendations(data, controller.signal, imageDataUrl);
        if (!controller.signal.aborted) {
          void runVariantGeneration(data, controller.signal, imageDataUrl);
        }
      })();
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      toast({ title: "No se pudo analizar la foto", description: msg, variant: "destructive" });
      setPhase("home");
    }
  };

  /* ------------------------------ recommendations -------------------------- */

  const runRecommendations = async (
    analysisData: AnalysisResponse,
    signal: AbortSignal,
    originalImageDataUrl: string
  ) => {
    try {
      // Fetch recommendations with retry on 429/5xx
      let recs: Recommendation[] = [];
      for (let attempt = 0; attempt < 4; attempt++) {
        if (signal.aborted) return;
        const res = await fetch("/api/recommend", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            colorimetry: analysisData.colorimetry,
            person: analysisData.person,
          }),
          signal,
        });
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, Math.pow(2, attempt + 1) * 1000));
          continue;
        }
        if (!res.ok) throw new Error("Error recomendando");
        const data = await res.json();
        recs = data.recommendations ?? [];
        break;
      }
      setRecommendations(recs);

      // Generate one edited image per recommendation (sequentially to avoid 429)
      for (let idx = 0; idx < recs.length; idx++) {
        if (signal.aborted) break;
        await generateRecommendationImage(recs[idx], idx, originalImageDataUrl, signal);
      }
    } catch (err) {
      if (signal.aborted) return;
      console.error("recommend failed", err);
      toast({
        title: "No se pudieron generar las recomendaciones",
        description: "Mostraremos la galería igualmente.",
        variant: "destructive",
      });
    }
  };

  const generateRecommendationImage = async (
    rec: Recommendation,
    idx: number,
    originalImageDataUrl: string,
    signal: AbortSignal
  ) => {
    try {
      const editPrompt = buildRecommendationEditPrompt(rec);
      const data = await fetchEditWithRetry(
        { imageBase64: originalImageDataUrl, prompt: editPrompt },
        signal
      );
      setRecImages((prev) => ({
        ...prev,
        [idx]: `data:image/png;base64,${data.imageBase64}`,
      }));
    } catch (err) {
      if (signal.aborted) return;
      console.error(`rec ${idx} failed`, err);
    }
  };

  /* ------------------------------ variant generation ----------------------- */

  const runVariantGeneration = async (
    analysisData: AnalysisResponse,
    signal: AbortSignal,
    originalImageDataUrl: string
  ) => {
    const plans = buildVariantPlans();

    // Initialize variant states
    setVariants(
      plans.map((p) => ({
        id: p.id,
        category: p.category,
        label: p.label,
        hex: p.hex,
        status: "pending",
      }))
    );
    setProgress({ done: 0, total: plans.length });

    let done = 0;
    // Use concurrency=2 with retry+backoff to avoid 429 from upstream API
    const concurrency = 2;

    await runPool(
      plans,
      async (plan, sig) => {
        setVariants((prev) =>
          prev.map((v) => (v.id === plan.id ? { ...v, status: "loading" } : v))
        );
        try {
          const data = await fetchEditWithRetry(
            { imageBase64: originalImageDataUrl, prompt: plan.editPrompt },
            sig
          );
          const dataUrl = `data:image/png;base64,${data.imageBase64}`;
          setVariants((prev) =>
            prev.map((v) =>
              v.id === plan.id ? { ...v, status: "done", image: dataUrl } : v
            )
          );
        } catch (err) {
          if (sig.aborted) return;
          const msg = err instanceof Error ? err.message : String(err);
          setVariants((prev) =>
            prev.map((v) =>
              v.id === plan.id ? { ...v, status: "error", error: msg } : v
            )
          );
        } finally {
          done++;
          setProgress({ done, total: plans.length });
        }
      },
      concurrency,
      signal
    );
  };

  /* --------------------------------- reset --------------------------------- */

  const reset = () => {
    abortRef.current?.abort();
    setPhase("home");
    setOriginalImage(null);
    setAnalysis(null);
    setRecommendations([]);
    setRecImages({});
    setVariants([]);
    setProgress({ done: 0, total: 0 });
  };

  // Cleanup on unmount
  React.useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  /* -------------------------------- render --------------------------------- */

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-stone-50 via-white to-stone-100 text-stone-900">
      <Header onReset={reset} showReset={phase !== "home"} />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
        <AnimatePresence mode="wait">
          {phase === "home" && (
            <motion.div
              key="home"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.35 }}
            >
              <HomeScreen onFile={onFileSelected} />
            </motion.div>
          )}

          {phase === "processing" && (
            <motion.div
              key="proc"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3 }}
            >
              <ProcessingScreen image={originalImage} />
            </motion.div>
          )}

          {phase === "results" && analysis && (
            <motion.div
              key="res"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.35 }}
            >
              <ResultsScreen
                originalImage={originalImage}
                analysis={analysis}
                recommendations={recommendations}
                recImages={recImages}
                variants={variants}
                progress={progress}
                onReset={reset}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <Footer />
    </div>
  );
}

/* ========================================================================= */
/*                                  Header                                    */
/* ========================================================================= */

function Header({ onReset, showReset }: { onReset: () => void; showReset: boolean }) {
  return (
    <header className="sticky top-0 z-30 backdrop-blur bg-white/70 border-b border-stone-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-full bg-stone-900 text-white grid place-items-center">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <p className="font-semibold tracking-tight text-sm sm:text-base">
              Atelier IA
            </p>
            <p className="text-[10px] sm:text-xs text-muted-foreground -mt-0.5">
              Estilista personal · Colorimetría + Try-On
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {showReset && (
            <Button variant="ghost" size="sm" className="gap-2" onClick={onReset}>
              <RotateCcw className="h-4 w-4" />
              <span className="hidden sm:inline">Empezar de nuevo</span>
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

/* ========================================================================= */
/*                                 Home screen                                */
/* ========================================================================= */

function HomeScreen({ onFile }: { onFile: (f: File) => void }) {
  const [dragOver, setDragOver] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-10">
      <section className="text-center max-w-2xl mx-auto space-y-4">
        <Badge variant="secondary" className="rounded-full">
          IA · Colorimetría · Virtual Try-On
        </Badge>
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight">
          Tu estilista personal,
          <br />
          <span className="text-stone-500">impulsada por IA.</span>
        </h1>
        <p className="text-muted-foreground text-base sm:text-lg leading-relaxed">
          Sube una foto de frente. La IA analizará tu colorimetría y editará tu
          foto original cambiando solo una cosa en cada variante (el pelo, el
          color de la ropa, el tipo de prenda o el accesorio). Tu cara y tu
          pose se mantienen intactas. Al final te mostrará sus 3 combinaciones
          favoritas.
        </p>
      </section>

      <section className="max-w-xl mx-auto">
        <Card
          className={`p-8 sm:p-10 border-2 border-dashed transition-colors cursor-pointer hover:bg-stone-50/50 ${
            dragOver ? "border-stone-900 bg-stone-50" : "border-stone-300"
          }`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) onFile(f);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFile(f);
            }}
          />
          <div className="h-full flex flex-col items-center justify-center text-center gap-4 py-6">
            <div className="h-14 w-14 rounded-full bg-stone-900 text-white grid place-items-center">
              <Upload className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <p className="font-medium text-base">Sube tu foto</p>
              <p className="text-sm text-muted-foreground">
                Arrastra y suelta o haz clic para elegir. JPG / PNG · máx 8 MB.
              </p>
            </div>
            <Button className="mt-2">Seleccionar archivo</Button>

            {/* Privacy notice */}
            <div className="mt-3 flex items-start gap-2 text-left bg-red-50 border border-red-200 rounded-lg px-3 py-2.5 max-w-md">
              <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
              <p className="text-xs text-red-700 leading-relaxed">
                <span className="font-semibold">Aviso de privacidad:</span> tu
                foto no se almacena bajo ningún concepto en el servidor. Solo
                está disponible en memoria mientras la página esté abierta y se
                envía a la IA únicamente para generar las variantes. Al cerrar
                la pestaña, todo se borra.
              </p>
            </div>
          </div>
        </Card>
      </section>

      <section className="grid sm:grid-cols-3 gap-3 max-w-3xl mx-auto">
        {[
          {
            n: "01",
            title: "Sube tu foto",
            desc: "Foto de frente bien iluminada, fondo neutro si es posible.",
          },
          {
            n: "02",
            title: "La IA trabaja en paralelo",
            desc: "Analiza colorimetría y edita tu foto en paralelo (pelo, ropa, accesorios).",
          },
          {
            n: "03",
            title: "Navega y descubre",
            desc: "Revisa la galería ya cargada y las 3 combinaciones favoritas de la IA.",
          },
        ].map((s) => (
          <Card key={s.n} className="p-5">
            <p className="text-xs font-mono text-muted-foreground mb-2">{s.n}</p>
            <p className="font-medium">{s.title}</p>
            <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
              {s.desc}
            </p>
          </Card>
        ))}
      </section>
    </div>
  );
}

/* ========================================================================= */
/*                              Processing screen                            */
/* ========================================================================= */

function ProcessingScreen({ image }: { image: string | null }) {
  return (
    <div className="max-w-2xl mx-auto text-center space-y-8 py-12">
      <div className="relative mx-auto h-56 w-44 rounded-xl overflow-hidden bg-stone-100 ring-1 ring-stone-200">
        {image && (
           
          <img src={image} alt="Tu foto" className="absolute inset-0 h-full w-full object-cover" />
        )}
        <div className="absolute inset-0 bg-white/40 backdrop-blur-[2px] grid place-items-center">
          <Loader2 className="h-10 w-10 animate-spin text-stone-900" />
        </div>
      </div>
      <div className="space-y-2">
        <h2 className="text-xl sm:text-2xl font-semibold">
          Analizando tu colorimetría…
        </h2>
        <p className="text-muted-foreground text-sm">
          Esto tarda unos 20 segundos. Después empezaremos a editar tu foto
          en paralelo, cambiando solo una cosa en cada variante.
        </p>
      </div>
    </div>
  );
}

/* ========================================================================= */
/*                               Results screen                              */
/* ========================================================================= */

function ResultsScreen({
  originalImage,
  analysis,
  recommendations,
  recImages,
  variants,
  progress,
  onReset,
}: {
  originalImage: string | null;
  analysis: AnalysisResponse;
  recommendations: Recommendation[];
  recImages: Record<number, string>;
  variants: VariantState[];
  progress: { done: number; total: number };
  onReset: () => void;
}) {
  return (
    <div className="space-y-10">
      {/* Hero: Original + Colorimetry */}
      <section className="grid lg:grid-cols-[400px_1fr] gap-6">
        <Card className="overflow-hidden">
          <div className="px-4 py-2.5 border-b border-stone-200 flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-stone-900" />
            <p className="text-sm font-medium">Tu foto original</p>
          </div>
          <div className="bg-white aspect-[3/4] relative">
            {originalImage && (
               
              <img
                src={originalImage}
                alt="Tu foto original"
                className="absolute inset-0 h-full w-full object-contain"
              />
            )}
          </div>
        </Card>

        <ColorimetryCard analysis={analysis} />
      </section>

      {/* Top 3 AI Picks */}
      <section className="space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-600" />
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight">
              Las 3 mejores combinaciones según la IA
            </h2>
          </div>
          {recommendations.length === 0 && (
            <Badge variant="outline" className="gap-1.5">
              <Loader2 className="h-3 w-3 animate-spin" />
              Pensando…
            </Badge>
          )}
        </div>
        {recommendations.length === 0 ? (
          <div className="grid sm:grid-cols-3 gap-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="aspect-[3/4] rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="grid sm:grid-cols-3 gap-4">
            {recommendations.map((rec, idx) => (
              <RecommendationCard
                key={idx}
                index={idx}
                rec={rec}
                image={recImages[idx]}
              />
            ))}
          </div>
        )}
      </section>

      {/* Pre-generated Gallery */}
      <section className="space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight">
              Galería de variantes
            </h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Ediciones reales sobre tu foto. Tu cara se mantiene intacta;
              solo cambia el atributo de cada tarjeta.
            </p>
          </div>
          <Badge variant="outline" className="gap-1.5">
            {progress.done} / {progress.total} listas
          </Badge>
        </div>

        <ProgressBar done={progress.done} total={progress.total} />

        <GallerySection
          title="Peinados"
          icon={<Scissors className="h-4 w-4" />}
          variants={variants.filter((v) => v.category === "hair")}
        />
        <GallerySection
          title="Colores de ropa"
          icon={<Palette className="h-4 w-4" />}
          variants={variants.filter((v) => v.category === "color")}
        />
        <GallerySection
          title="Tipos de prenda"
          icon={<Shirt className="h-4 w-4" />}
          variants={variants.filter((v) => v.category === "clothing")}
        />
        <GallerySection
          title="Accesorios"
          icon={<Glasses className="h-4 w-4" />}
          variants={variants.filter((v) => v.category === "accessory")}
        />
      </section>
    </div>
  );
}

/* --------------------------- Colorimetry card ---------------------------- */

function ColorimetryCard({ analysis }: { analysis: AnalysisResponse }) {
  const c = analysis.colorimetry;
  return (
    <Card className="p-6 sm:p-8 flex flex-col">
      <p className="text-xs uppercase tracking-wider text-muted-foreground">
        Tu estación cromática
      </p>
      <p className="text-3xl sm:text-4xl font-semibold tracking-tight mt-1">
        {c.season}
      </p>
      <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
        {c.rationale}
      </p>

      <div className="flex items-center gap-4 mt-4">
        {[
          { label: "Piel", hex: c.skinToneHex },
          { label: "Pelo", hex: c.hairColorHex },
          { label: "Ojos", hex: c.eyeColorHex },
        ].map((sw) => (
          <div key={sw.label} className="flex items-center gap-2">
            <span
              className="h-6 w-6 rounded-full ring-1 ring-black/10"
              style={{ background: sw.hex }}
            />
            <div className="leading-tight">
              <p className="text-[10px] uppercase text-muted-foreground">
                {sw.label}
              </p>
              <p className="text-xs font-mono">{sw.hex}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
          Colores que te favorecen
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {c.recommendedColors.map((col, i) => (
            <div
              key={i}
              className="flex items-center gap-2 p-2 rounded-lg border border-stone-200"
            >
              <span
                className="h-8 w-8 rounded-md ring-1 ring-black/10 shrink-0"
                style={{ background: col.hex }}
              />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium truncate">{col.name}</p>
                <p className="text-[10px] text-muted-foreground line-clamp-2">
                  {col.reason}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
          Colores a evitar
        </p>
        <div className="flex flex-wrap gap-2">
          {c.avoidColors.map((col, i) => (
            <div
              key={i}
              className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-stone-100 border border-stone-200"
            >
              <span
                className="h-4 w-4 rounded ring-1 ring-black/10"
                style={{ background: col.hex }}
              />
              <span className="text-xs">{col.name}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-stone-200">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
          Rasgos detectados
        </p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
          {Object.entries(analysis.person.attributes).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2">
              <span className="text-muted-foreground capitalize">
                {ATTR_LABELS[k] ?? k}
              </span>
              <span className="font-medium text-right truncate">{v}</span>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

const ATTR_LABELS: Record<string, string> = {
  apparentGender: "Género",
  apparentAgeRange: "Edad",
  ethnicity: "Etnia",
  hairStyle: "Peinado",
  hairColor: "Color de pelo",
  eyeColor: "Color de ojos",
  skinTone: "Tono de piel",
  faceShape: "Forma de cara",
  bodyType: "Complexión",
};

/* --------------------------- Recommendation card ------------------------- */

function RecommendationCard({
  index,
  rec,
  image,
}: {
  index: number;
  rec: Recommendation;
  image?: string;
}) {
  const hair = HAIRSTYLES.find((h) => h.id === rec.style.hairStyleId)?.label;
  const color = CLOTHING_COLORS.find((c) => c.id === rec.style.clothingColorId);
  const type = CLOTHING_TYPES.find((c) => c.id === rec.style.clothingTypeId)?.label;
  const acc = ACCESSORIES.find((a) => a.id === rec.style.accessoryId)?.label;

  return (
    <Card className="overflow-hidden flex flex-col">
      <div className="px-4 py-2.5 border-b border-stone-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="h-6 w-6 rounded-full bg-amber-100 text-amber-700 grid place-items-center text-xs font-semibold">
            {index + 1}
          </span>
          <p className="text-sm font-medium truncate">{rec.title}</p>
        </div>
        {image && (
          <a
            href={image}
            download={`recomendacion-${index + 1}.png`}
            className="text-xs text-muted-foreground hover:text-stone-900 inline-flex items-center gap-1"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
      <div className="bg-white aspect-[3/4] relative">
        {image ? (
           
          <img
            src={image}
            alt={rec.title}
            className="absolute inset-0 h-full w-full object-contain"
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center">
            <div className="flex flex-col items-center gap-2 text-stone-500">
              <Loader2 className="h-7 w-7 animate-spin" />
              <p className="text-xs">Generando…</p>
            </div>
          </div>
        )}
      </div>
      <div className="p-4 space-y-3 flex-1">
        <p className="text-xs text-muted-foreground leading-relaxed">
          {rec.reason}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {hair && (
            <Badge variant="secondary" className="text-[10px] gap-1">
              <Scissors className="h-2.5 w-2.5" />
              {hair}
            </Badge>
          )}
          {color && (
            <Badge variant="secondary" className="text-[10px] gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full ring-1 ring-black/10"
                style={{ background: color.hex }}
              />
              {color.label}
            </Badge>
          )}
          {type && (
            <Badge variant="secondary" className="text-[10px] gap-1">
              <Shirt className="h-2.5 w-2.5" />
              {type}
            </Badge>
          )}
          {acc && rec.style.accessoryId !== "none" && (
            <Badge variant="secondary" className="text-[10px] gap-1">
              <Glasses className="h-2.5 w-2.5" />
              {acc}
            </Badge>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------ Progress bar ----------------------------- */

function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className="h-2 rounded-full bg-stone-200 overflow-hidden">
      <motion.div
        className="h-full bg-stone-900"
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.4, ease: "easeOut" }}
      />
    </div>
  );
}

/* ----------------------------- Gallery section --------------------------- */

function GallerySection({
  title,
  icon,
  variants,
}: {
  title: string;
  icon: React.ReactNode;
  variants: VariantState[];
}) {
  if (variants.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{icon}</span>
        <h3 className="font-medium text-sm uppercase tracking-wider">
          {title}
        </h3>
        <span className="text-xs text-muted-foreground">
          ({variants.filter((v) => v.status === "done").length}/{variants.length})
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
        {variants.map((v) => (
          <VariantCard key={v.id} variant={v} />
        ))}
      </div>
    </div>
  );
}

function VariantCard({ variant }: { variant: VariantState }) {
  return (
    <div className="space-y-1.5">
      <div className="bg-white aspect-[3/4] rounded-lg overflow-hidden ring-1 ring-stone-200 relative">
        {variant.status === "done" && variant.image ? (
           
          <img
            src={variant.image}
            alt={variant.label}
            className="absolute inset-0 h-full w-full object-contain"
          />
        ) : variant.status === "error" ? (
          <div className="absolute inset-0 grid place-items-center text-stone-400 p-2 text-center">
            <div className="flex flex-col items-center gap-1">
              <XCircle className="h-5 w-5" />
              <p className="text-[10px]">Error</p>
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 grid place-items-center">
            <Loader2 className="h-5 w-5 animate-spin text-stone-400" />
          </div>
        )}
        {variant.status === "done" && (
          <a
            href={variant.image}
            download={`${variant.id}.png`}
            className="absolute top-1.5 right-1.5 bg-white/80 backdrop-blur rounded-md p-1 hover:bg-white text-stone-600 hover:text-stone-900 opacity-0 hover:opacity-100 transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            <Download className="h-3 w-3" />
          </a>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        {variant.hex && (
          <span
            className="h-3 w-3 rounded-full ring-1 ring-black/10 shrink-0"
            style={{ background: variant.hex }}
          />
        )}
        <p className="text-xs font-medium truncate">{variant.label}</p>
        {variant.status === "done" && (
          <CheckCircle2 className="h-3 w-3 text-emerald-600 ml-auto shrink-0" />
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Helper bits ------------------------------ */

function Footer() {
  return (
    <footer className="mt-auto border-t border-stone-200 bg-white/50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Atelier IA · Demo de estilismo con IA generativa.
        </p>
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          Edición real sobre tu foto · solo cambia el atributo seleccionado
          <AlertCircle className="h-3 w-3" />
        </p>
      </div>
    </footer>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(new Error("No se pudo leer el archivo"));
    r.readAsDataURL(file);
  });
}

/**
 * Calls /api/edit with exponential backoff on 429/5xx.
 * Up to 4 attempts. Returns the parsed JSON body { imageBase64 }.
 *
 * Unlike /api/generate (which creates a brand-new image from a description),
 * /api/edit preserves the user's face and pose — it only changes the
 * attribute described in the prompt.
 */
async function fetchEditWithRetry(
  payload: { imageBase64: string; prompt: string; size?: string },
  signal: AbortSignal,
  maxAttempts = 4
): Promise<{ imageBase64: string }> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) throw new Error("aborted");
    try {
      const res = await fetch("/api/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
      if (res.status === 429 || res.status >= 500) {
        // Exponential backoff: 2s, 4s, 8s
        const delay = Math.pow(2, attempt + 1) * 1000;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Error desconocido" }));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      if (signal.aborted) throw err;
      lastErr = err;
      // Network error: small delay then retry
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Falló tras varios intentos");
}
