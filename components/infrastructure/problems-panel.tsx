"use client";

import { TriangleAlert } from "lucide-react";
import { timestamp } from "@/lib/dashboard/format";
import { SeverityPill } from "@/components/services/states";
import { Button } from "@/components/ui/button";
import type { useProblems } from "./data";
import type { VirtualMachine } from "@/lib/monitoring/contracts";
import { ProblemDetails } from "./problem-details";

export function ProblemsPanel({ poll, hostKeys, vm, title, showVisibility = false }: { poll: ReturnType<typeof useProblems>; hostKeys?: string[]; vm?: VirtualMachine; title?: string; showVisibility?: boolean }) {
  const items = [...poll.data?.data ?? []].filter(item => !hostKeys || hostKeys.includes(item.resource.hostKey) || !!vm && item.resource.type === "vm" && item.resource.hostKey === vm.parentHostKey && item.resource.reference === vm.vmKey).sort((a, b) => b.severity - a.severity || b.startedAt.localeCompare(a.startedAt));
  return <section className="dashboard-panel detail-problems"><div className="panel-heading"><TriangleAlert aria-hidden="true" /><h2>{title ?? (vm ? "Problemas da VM" : "Problemas da infraestrutura")}</h2></div>
    {poll.failed && <div className="history-error" role="alert">Falha ao atualizar problemas. A última evidência disponível pode estar desatualizada.<Button onClick={poll.refresh}>Tentar novamente</Button></div>}
    {poll.data?.stale && <p className="history-warning">Problemas com evidência desatualizada.</p>}
    {showVisibility && <p className="service-note">Todos os problemas ativos, inclusive os ocultos no painel. Clique no nome para ver os detalhes e alterar a visibilidade.</p>}
    {items.length ? <ul className="problem-list" tabIndex={0} aria-label="Todos os problemas ativos">{items.map(item => <li key={item.id}><SeverityPill severity={item.severity} /><div><p><ProblemDetails problem={item} stale={poll.failed || !!poll.data?.stale} /></p><small>{item.resourceDisplayName ?? item.resource.hostKey}</small>{item.hiddenFromDashboard && <small className="problem-hidden-label">Oculto no painel</small>}</div><time dateTime={item.startedAt}>{timestamp(item.startedAt)}</time></li>)}</ul> : <p className="panel-empty">{poll.loading ? "Carregando problemas…" : poll.failed || poll.data?.stale || poll.data?.availability !== "ready" ? "Sem evidência atual de problemas." : vm ? "Nenhum problema ativo informado para esta VM." : "Nenhum problema ativo informado para estes hosts."}</p>}
  </section>;
}
