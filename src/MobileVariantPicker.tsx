import { useEffect, useRef } from "react";
import { ImagePlus } from "lucide-react";
import type { Work } from "../lib/model";
import { variantPhotos } from "../lib/variant-gallery";
import { CatalogImage } from "./CatalogImage";
import { imageUrl } from "./EditorUI";

type MobileVariantPickerProps = {
  work: Work;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
};

export function MobileVariantPicker({ work, selectedId, onSelect }: MobileVariantPickerProps) {
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!strip || !active || strip.clientWidth === 0) return;
    // Reveal a selection reached through browser history without moving the page.
    strip.scrollTo({ left: active.offsetLeft - strip.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2 });
  }, [selectedId, work.id]);

  const overviewLabel = work.soldAsSet ? "Набор целиком" : "Вся коллекция";
  const options = [
    { id: null, label: overviewLabel, photo: work.photos[0]?.url },
    ...work.variants.map(variant => ({ id: variant.id, label: variant.name, photo: variantPhotos(variant)[0]?.url })),
  ];

  return (
    <section className="product-mobile-variants" aria-label={work.soldAsSet ? "Выбор набора или фигурки" : "Выбор фигурки"}>
      <h3>{work.soldAsSet ? "Выберите набор или фигурку" : "Выберите фигурку"}</h3>
      <div ref={stripRef} className="product-mobile-variant-strip" role="group" aria-label="Фигурки">
        {options.map(option => (
          <button key={option.id ?? "overview"} type="button" aria-label={option.label}
            aria-pressed={selectedId === option.id} onClick={() => onSelect(option.id)}>
            {option.photo ? <CatalogImage src={imageUrl(option.photo)} alt="" preview sizes="76px" loading="lazy" draggable={false} />
              : <ImagePlus size={24} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </section>
  );
}
