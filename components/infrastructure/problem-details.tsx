"use client";

import { useRef, useState } from "react";
import { isAxiosError } from "axios";
import type { Problem } from "@/lib/monitoring/contracts";
import { problemDetailRows } from "@/lib/monitoring/problems";
import { api } from "@/lib/client/api";
import { useCanEdit } from "@/store/auth.store";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import "./problem-details.css";

export function ProblemDetails({ problem, stale = false }: { problem: Problem; stale?: boolean }) {
  const [open, setOpen] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const pending = useRef(false), canEdit = useCanEdit();
  const label = problem.displayDescription ?? problem.description;
  async function save(hiddenFromDashboard: boolean) {
    if (pending.current) return;
    pending.current = true; setSaving(true); setError("");
    try {
      await api.put(`/monitoring/problems/${encodeURIComponent(problem.id)}/visibility`, { hiddenFromDashboard });
      setOpen(false);
      window.dispatchEvent(new Event("pulse:preferences-changed"));
    } catch (failure) {
      const code = isAxiosError(failure) ? failure.response?.data?.error?.code : "";
      setError(code === "problem_not_found" ? "Este problema não está mais ativo. Atualize a lista."
        : code === "problem_evidence_unavailable" ? "A coleta está desatualizada. Aguarde a atualização antes de alterar a visibilidade."
        : "Não foi possível salvar a visibilidade. Tente novamente.");
    } finally { pending.current = false; setSaving(false); }
  }
  return <Dialog open={open} onOpenChange={value => { if (!pending.current) { setOpen(value); setError(""); } }}>
    <DialogTrigger asChild><button type="button" className="problem-label" title={problem.description}>{label}</button></DialogTrigger>
    {open && <DialogContent className="problem-dialog"><DialogHeader><DialogTitle>Detalhes do problema</DialogTitle><DialogDescription>{label}</DialogDescription></DialogHeader><DialogBody>
      {stale && <p role="status">Dados da última coleta disponível; podem estar desatualizados.</p>}
      <dl className="problem-identity"><div><dt>Descrição original</dt><dd>{problem.description}</dd></div><div><dt>Recurso</dt><dd>{problem.resourceDisplayName ?? problem.resource.hostKey}</dd></div>
        {problemDetailRows(problem).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="problem-visibility">
        <p>{problem.hiddenFromDashboard ? "Oculto no painel" : "Visível no painel"}</p>
        {canEdit ? <>
          <label><input type="checkbox" checked={!!problem.hiddenFromDashboard} disabled={saving || stale} onChange={event => void save(event.target.checked)} />Ocultar do painel de Problemas Ativos</label>
          <p>Salvo automaticamente. Esta ocorrência continua em Serviços, onde você pode reverter a ação. Notificações e dados da origem permanecem inalterados.</p>
          {stale && <p>Atualize a coleta antes de alterar a visibilidade.</p>}
          {saving && <p role="status">Salvando…</p>}
        </> : <p>Para alterar a visibilidade, acesse Serviços na área autenticada com permissão de edição.</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </DialogBody></DialogContent>}
  </Dialog>;
}
