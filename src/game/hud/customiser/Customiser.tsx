"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CATEGORY_LABEL,
  allModels,
  brandById,
  catalogBrands,
  catalogCategories,
  colorwaysFor,
  customPaintConfig,
  designFor,
  isBuilt,
  modelById,
  type BikeModel,
} from "../../catalog";
import { JERSEY_COLORS } from "../../world/riders";
import { KitPicker } from "../GaragePreview";
import { appearanceFor, bikeColorsFor, selectedColorwayId, withColorway, type StoredRiderSettings } from "../settings";
import { CustomiserStage } from "./CustomiserStage";
import { useBikeThumb } from "./thumbs";
import { Wordmark } from "./Wordmark";

type Tab = "bike" | "rider";

/**
 * The garage: full-screen turntable with the options panel overlaid (right
 * side on wide screens, bottom sheet on narrow ones). Used from the lobby and
 * as an in-ride overlay — it only edits settings; callers apply them.
 */
export function Customiser({
  settings,
  onChange,
  onClose,
  overlay = false,
}: {
  settings: StoredRiderSettings;
  onChange: (s: StoredRiderSettings) => void;
  onClose: () => void;
  /** In-ride: let the world show through behind the stage. */
  overlay?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>("bike");
  const colors = bikeColorsFor(settings);
  const appearance = useMemo(
    () => appearanceFor(settings.jersey, settings.bike, colors, settings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify([settings, colors])]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 text-white" role="dialog" aria-modal="true" aria-label="Customise rider and bike">
      <div
        className={`absolute inset-0 ${overlay ? "backdrop-blur-[3px]" : ""}`}
        style={{
          background: overlay
            ? "radial-gradient(ellipse 60% 55% at 32% 55%, rgba(60,70,110,0.55), rgba(14,17,30,0.88) 75%)"
            : "radial-gradient(ellipse 60% 60% at 32% 52%, #3a4466 0%, #1c2236 55%, #0f1322 100%)",
        }}
      />
      <CustomiserStage appearance={appearance} height={settings.height} panel={panel} />

      <div className="pointer-events-none absolute left-4 top-4 md:left-6 md:top-6 max-w-[45%]">
        <div className="font-display font-black text-2xl md:text-4xl leading-none drop-shadow">Garage</div>
        <div className="mt-1 text-xs text-white/55 font-bold hidden md:block">Drag to spin · scroll to zoom</div>
      </div>

      <div
        ref={panel}
        className="absolute inset-x-0 bottom-0 h-[54%] rounded-t-3xl md:inset-x-auto md:right-0 md:top-0 md:h-auto md:w-[440px] md:rounded-none md:rounded-l-3xl bg-[#121626]/90 backdrop-blur-md border-t md:border-t-0 md:border-l border-white/10 flex flex-col shadow-[0_-10px_40px_rgba(0,0,0,0.35)]"
      >
        <div className="flex items-center gap-2 px-4 pt-3 md:pt-5 pb-3">
          <div className="flex rounded-full bg-white/[0.06] p-1" role="tablist">
            {(["bike", "rider"] as Tab[]).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`px-4 py-1.5 rounded-full text-sm font-bold transition-colors ${tab === t ? "bg-white text-[#121626]" : "text-white/60 hover:text-white"}`}
              >
                {t === "bike" ? "Bike" : "Rider"}
              </button>
            ))}
          </div>
          <button
            onClick={onClose}
            className="ml-auto rounded-full bg-amber-400 text-[#121626] px-4 py-1.5 text-sm font-black hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            title="Close (Esc)"
          >
            Done
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-6 overscroll-contain">
          {tab === "bike" ? <BikeTab settings={settings} onChange={onChange} /> : <RiderTab settings={settings} onChange={onChange} />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function BikeTab({ settings, onChange }: { settings: StoredRiderSettings; onChange: (s: StoredRiderSettings) => void }) {
  const [brand, setBrand] = useState<string>("all");
  const [category, setCategory] = useState<string>("all");
  const current = modelById(settings.bike);
  const design = designFor(settings.bike);
  const colorways = colorwaysFor(settings.bike);
  const selectedWay = selectedColorwayId(settings, settings.bike);
  const paint = customPaintConfig();

  const brands = catalogBrands();
  const categories = catalogCategories();
  const models = allModels().filter((m) => (brand === "all" || m.brand === brand) && (category === "all" || m.category === category));
  const builtCount = models.filter((m) => isBuilt(m.id)).length;

  return (
    <div className="space-y-5">
      {/* Current bike */}
      <section aria-label="Selected bike">
        {current && <Wordmark brandId={current.brand} className="text-[0.8rem] text-amber-300" />}
        <div className="flex items-baseline gap-2 mt-1">
          <h2 className="font-display font-black text-2xl leading-tight">{current?.name ?? design.name}</h2>
          <span className="text-xs font-bold text-white/45">{CATEGORY_LABEL[design.category] ?? design.category}</span>
        </div>
        <p className="text-xs text-white/55 mt-0.5 leading-snug">{design.description}</p>

        <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Paint">
          {colorways.map((c) => {
            const active = c.id === selectedWay;
            return (
              <button
                key={c.id}
                role="radio"
                aria-checked={active}
                onClick={() => onChange(withColorway(settings, settings.bike, c.id))}
                className={`group flex items-center gap-2 rounded-full pl-1 pr-3 py-1 text-xs font-bold border transition-colors ${active ? "border-white bg-white/10" : "border-white/10 hover:border-white/30 text-white/70"}`}
              >
                <Swatch frame={c.frame} accent={c.accent} />
                {c.name}
              </button>
            );
          })}
          <div
            className="flex items-center gap-2 rounded-full pl-1 pr-3 py-1 text-xs font-bold border border-dashed border-white/15 text-white/45 cursor-not-allowed"
            title={paint.enabled ? undefined : "Custom paint is coming later"}
            aria-disabled
          >
            <span className="w-6 h-6 rounded-full grid place-items-center" style={{ background: "conic-gradient(#f43f5e, #f59e0b, #84cc16, #06b6d4, #8b5cf6, #f43f5e)" }}>
              <LockIcon />
            </span>
            Custom paint
            <span className="text-amber-300/80">
              {paint.price} {paint.currency}
            </span>
            {!paint.enabled && <span className="text-white/35 font-semibold">· coming later</span>}
          </div>
        </div>
      </section>

      {/* Filters */}
      <section className="space-y-2" aria-label="Filter bikes">
        <div className="-mx-4 px-4 flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          <Chip active={brand === "all"} onClick={() => setBrand("all")}>
            All brands
          </Chip>
          {brands.map((b) => (
            <Chip key={b.id} active={brand === b.id} onClick={() => setBrand(b.id)} label={b.name}>
              <Wordmark brandId={b.id} className="text-[0.72rem]" />
            </Chip>
          ))}
        </div>
        <div className="-mx-4 px-4 flex gap-1.5 overflow-x-auto pb-1">
          <Chip small active={category === "all"} onClick={() => setCategory("all")}>
            All types
          </Chip>
          {categories.map((c) => (
            <Chip small key={c} active={category === c} onClick={() => setCategory(c)}>
              {CATEGORY_LABEL[c] ?? c}
            </Chip>
          ))}
        </div>
      </section>

      {/* Models */}
      <section aria-label="Bikes">
        <div className="text-xs text-white/45 font-bold mb-2">
          {builtCount} ready to ride{models.length > builtCount ? `, ${models.length - builtCount} coming soon` : ""}
        </div>
        {models.length === 0 ? (
          <div className="text-sm text-white/50 py-6 text-center">No bikes of this type from this brand yet. Try another filter.</div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {models.map((m) => (
              <ModelCard
                key={m.id}
                model={m}
                selected={m.id === settings.bike}
                onSelect={() => onChange({ ...settings, bike: m.id })}
                settings={settings}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ModelCard({
  model,
  selected,
  onSelect,
  settings,
}: {
  model: BikeModel;
  selected: boolean;
  onSelect: () => void;
  settings: StoredRiderSettings;
}) {
  const built = isBuilt(model.id);
  const design = designFor(model.id);
  // Built: show the rider's paint for this bike. Planned: the archetype's factory paint as a silhouette.
  const colors = built ? bikeColorsFor(settings, model.id) : design.defaultColors;
  const thumb = useBikeThumb(design.id, colors);
  const brand = brandById(model.brand);
  const ways = built ? colorwaysFor(model.id) : [];

  return (
    <button
      type="button"
      onClick={built ? onSelect : undefined}
      disabled={!built}
      aria-pressed={built ? selected : undefined}
      aria-label={`${brand?.name ?? ""} ${model.name}${built ? "" : ", coming soon"}`}
      className={`relative text-left rounded-2xl p-2 pb-2.5 border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300 ${
        built
          ? selected
            ? "border-amber-300 bg-amber-300/[0.08]"
            : "border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-white/25"
          : "border-white/[0.06] bg-white/[0.02] cursor-default"
      }`}
    >
      <div className="relative aspect-[36/22] rounded-xl overflow-hidden bg-gradient-to-b from-white/[0.06] to-transparent">
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb}
            alt=""
            draggable={false}
            className="absolute inset-0 w-full h-full object-contain"
            style={built ? undefined : { filter: "grayscale(1) brightness(0) invert(0.85)", opacity: 0.22 }}
          />
        ) : (
          <div className="absolute inset-0 animate-pulse bg-white/[0.03]" />
        )}
        {!built && (
          <span className="absolute top-1.5 left-1.5 rounded-full bg-white/10 border border-white/15 px-2 py-0.5 text-[0.6rem] font-black text-white/75">
            Coming soon
          </span>
        )}
      </div>
      <div className="mt-1.5 px-0.5">
        <Wordmark brandId={model.brand} className={`text-[0.62rem] ${built ? "text-white/60" : "text-white/35"}`} />
        <div className={`text-sm font-black leading-tight truncate ${built ? "" : "text-white/45"}`}>{model.name}</div>
        <div className="flex items-center justify-between gap-1 mt-0.5">
          <span className="text-[0.65rem] font-bold text-white/35">{CATEGORY_LABEL[model.category] ?? model.category}</span>
          {ways.length > 0 && (
            <span className="flex -space-x-1">
              {ways.slice(0, 5).map((c) => (
                <span key={c.id} className="w-2.5 h-2.5 rounded-full border border-[#121626]" style={{ background: c.frame }} />
              ))}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function RiderTab({ settings, onChange }: { settings: StoredRiderSettings; onChange: (s: StoredRiderSettings) => void }) {
  return (
    <div className="space-y-4">
      <section>
        <h2 className="font-display font-black text-xl">Kit</h2>
        <div className="text-xs text-white/50 mb-2">Jersey colour</div>
        <div className="flex flex-wrap gap-1.5">
          {JERSEY_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onChange({ ...settings, jersey: c })}
              className={`w-8 h-8 rounded-full border-2 transition-transform ${settings.jersey === c ? "border-white scale-110" : "border-white/10"}`}
              style={{ background: c }}
              aria-label={`Jersey ${c}`}
              aria-pressed={settings.jersey === c}
            />
          ))}
        </div>
      </section>
      <section>
        <div className="text-xs text-white/50 mb-2">Details</div>
        <KitPicker settings={settings} onChange={onChange} />
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Chip({
  active,
  onClick,
  children,
  small,
  label,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  small?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className={`shrink-0 rounded-full border ${small ? "px-2.5 py-1 text-[0.7rem]" : "px-3 py-1.5 text-xs"} font-bold transition-colors ${
        active ? "bg-white text-[#121626] border-white" : "border-white/10 text-white/70 hover:border-white/30 hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

export function Swatch({ frame, accent, size = 24 }: { frame: string; accent: string; size?: number }) {
  return (
    <span
      className="rounded-full border border-white/20 shrink-0"
      style={{ width: size, height: size, background: `linear-gradient(135deg, ${frame} 0 58%, ${accent} 58% 100%)` }}
    />
  );
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="5" y="11" width="14" height="10" rx="2" fill="#121626" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="#121626" strokeWidth="2.5" />
    </svg>
  );
}

/** Compact "current bike" card for the lobby: thumbnail, brand, model, paint. */
export function BikeSummary({ settings, onCustomise }: { settings: StoredRiderSettings; onCustomise: () => void }) {
  const model = modelById(settings.bike);
  const design = designFor(settings.bike);
  const colors = bikeColorsFor(settings);
  const thumb = useBikeThumb(design.id, colors);
  const way = colorwaysFor(settings.bike).find((c) => c.id === selectedColorwayId(settings, settings.bike));
  return (
    <button
      type="button"
      onClick={onCustomise}
      className="w-full flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.05] hover:bg-white/[0.09] p-2 pr-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300"
    >
      <div className="w-28 shrink-0 aspect-[36/22] rounded-xl bg-white/[0.05] overflow-hidden relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {thumb && <img src={thumb} alt="" className="absolute inset-0 w-full h-full object-contain" />}
      </div>
      <div className="min-w-0 flex-1">
        {model && <Wordmark brandId={model.brand} className="text-[0.62rem] text-white/55" />}
        <div className="font-black leading-tight truncate">{model?.name ?? design.name}</div>
        <div className="flex items-center gap-1.5 mt-0.5 text-[0.7rem] text-white/50 font-bold">
          <Swatch frame={colors.frame} accent={colors.accent} size={12} />
          <span className="truncate">{way?.name ?? "Custom"}</span>
        </div>
      </div>
      <span className="shrink-0 rounded-full bg-amber-400 text-[#121626] px-3 py-1.5 text-xs font-black">Customise</span>
    </button>
  );
}
