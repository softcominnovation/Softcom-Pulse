import { effectiveOptions, type PresentationBlock } from "../../config/presentation.ts";

const painelBlocks = [
  { type: "highlighted_resources", width: "full" },
  { type: "signal_flow", width: "wide" },
] as const;

/** Os blocos adicionais pertencem à leitura do tablet. A apresentação salva mantém sua seleção e ordem. */
export function overviewBlocks(blocks: PresentationBlock[], view?: "painel"): PresentationBlock[] {
  const enabled = blocks.filter(block => block.enabled);
  if (view === "painel") {
    for (const block of painelBlocks) {
      if (!enabled.some(existing => existing.type === block.type)) {
        enabled.push({ ...block, id: `painel:${block.type}`, enabled: true, options: effectiveOptions(block) });
      }
    }
  }
  return enabled;
}
