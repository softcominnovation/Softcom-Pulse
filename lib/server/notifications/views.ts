import { metricContextSchema } from "../../config/agent-monitoring.ts";
import "server-only";
import { diagnosticSchema } from "./webhook-diagnostic.ts";
import type { NotificationEventView, NotificationIncidentView } from "../../notifications/contracts.ts";
import { metricValue } from "../../dashboard/format.ts";
import { notificationMessages, type NotificationMessageCode } from "../../notifications/contracts.ts";

type Row = Record<string, unknown>;
const date = (value: unknown) => value instanceof Date ? value.toISOString() : String(value);
export function notificationDescription(row: Row, privateRead: boolean): string | undefined {
  const capacity = metricContextSchema.safeParse(row.metric_context).data;
  if (capacity?.basis === "asgard-effective" && String(row.message_code).startsWith("usage_")) {
    const bytes = (value: number | undefined) => value === undefined ? "—" : metricValue({ value, unit: "bytes", quality: "fresh", observedAt: capacity.observedAt });
    return `ASGARD · uso efetivo das VMs ${row.message_code === "usage_recovered" ? "normalizado" : "em"} ${capacity.valuePercent.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% · limite ${capacity.thresholdPercent}% · ${bytes(capacity.usedBytes)} de ${bytes(capacity.totalBytes)} · ${capacity.coverage}`;
  }
  const detail = diagnosticSchema.safeParse(row.diagnostic).data;
  const code = row.message_code;
  if (String(code).startsWith("integrity_")) {
    const base = notificationMessages[code as NotificationMessageCode];
    const reasons: Record<string, string> = { vm_stopped: "VM esperada em execução foi informada como parada", proxy_contact: "Último contato com o servidor Zabbix vencido", proxy_metrics_stale: "Hosts do mesmo Proxy sem evidência atual; estado do Proxy não confirmado", multiple_vms: "Falha de disponibilidade ou perda de métricas em várias VMs", worker_heartbeat: "Sem confirmação recente de execução", metrics_stale: "Sem evidência periódica atual", zabbix_unavailable: "Falha de rede ou prazo da consulta", zabbix_response_invalid: "Resposta da API inválida", cache_unavailable: "Cache de coleta indisponível", monitoring_inventory_too_large: "Inventário excedeu o limite de coleta", collection_failed: "Falha no ciclo de coleta", webhook_queue_unavailable: "Fila de entrega indisponível", http_error: "Erro HTTP no destino", timeout: "Prazo de entrega excedido", network_error: "Falha de rede durante a entrega" };
    const parts = [base, detail?.integrityReason && reasons[detail.integrityReason]];
    if (detail?.affectedCount) parts.push(`${detail.affectedCount} recursos afetados`);
    if (detail?.lastEvidenceAt) parts.push(`Última evidência: ${new Date(detail.lastEvidenceAt).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })}`);
    if (privateRead && detail?.affectedNames?.length) parts.push(detail.affectedNames.join(", "));
    return parts.filter(Boolean).join(" · ");
  }
  if (code === "problem") {
    if (privateRead && detail?.title) return "Zabbix · " + detail.title;
    const subjects = { container_health: "saúde do container", container_state: "estado do container", filesystem: "sistema de arquivos", memory: "memória", cpu: "CPU", agent: "disponibilidade do Agent" };
    const subject = detail?.subject ? " · " + subjects[detail.subject] : "";
    return "Problema ativo no Zabbix" + subject + (row.source_severity == null ? "" : " · severidade " + row.source_severity + "/5");
  }
  if (!detail || !["connection","unavailable","attention","authorization","invalid_response"].includes(String(code))) return undefined;
  const isSignalService = String(row.target_ref).startsWith("signal_service:");
  const reasons: Record<string, string> = {
    slow: "Tempo de resposta acima do limite", unauthorized: "A consulta foi recusada por falta de autorização",
    status: detail.host || isSignalService ? "Estado de execução do container fora do esperado" : "O monitor recebeu um status HTTP inesperado",
    json: "A resposta recebida não atende ao formato ou valor configurado", timeout: "O serviço não respondeu dentro do prazo",
    network: "Falha de rede ao conectar ao serviço", tls: "Falha na negociação TLS com o serviço",
    degraded: "Signal informou operação degradada", down: "A verificação de disponibilidade do Signal falhou",
    attention: "A verificação de saúde do Signal requer atenção", health: "O monitor de saúde do container indicou falha",
    availability: "O monitor não conseguiu alcançar o recurso",
  };
  const message = detail.reason && reasons[detail.reason];
  return message && (detail.httpStatus ? message + " · HTTP " + detail.httpStatus : message);
}
export function incidentView(row: Row, privateRead = false): NotificationIncidentView {
  return {
    id: String(row.id), targetRef: String(row.target_ref), displayName: String(row.display_name), severity: row.severity as NotificationIncidentView["severity"],
    sourceSeverity: row.source_severity == null ? null : Number(row.source_severity), status: row.status as NotificationIncidentView["status"],
    messageCode: row.message_code as NotificationIncidentView["messageCode"], openedAt: date(row.opened_at), confirmedAt: date(row.confirmed_at),
    metricContext: metricContextSchema.safeParse(row.metric_context).data ?? null, contextOccurredAt: row.context_occurred_at ? date(row.context_occurred_at) : null,
    description: notificationDescription(row, privateRead), dismissedAt: row.dismissed_at ? date(row.dismissed_at) : null,
    changedAt: date(row.changed_at), closedAt: row.closed_at ? date(row.closed_at) : null, revision: String(row.revision),
  };
}
export function eventView(row: Row, privateRead = false): NotificationEventView {
  return {
    id: String(row.id), incidentId: String(row.incident_id), targetRef: String(row.target_ref), displayName: String(row.display_name),
    eventType: row.event_type as NotificationEventView["eventType"], transition: row.transition as NotificationEventView["transition"],
    severity: row.severity as NotificationEventView["severity"], sourceSeverity: row.source_severity == null ? null : Number(row.source_severity),
    criticalAtOccurrence: row.critical_at_occurrence === true, messageCode: row.message_code as NotificationEventView["messageCode"],
    metricContext: metricContextSchema.safeParse(row.metric_context).data ?? null,
    occurredAt: date(row.occurred_at), createdAt: date(row.created_at), createdRevision: String(row.created_revision), revision: String(row.revision),
    readAt: row.read_at ? date(row.read_at) : null, announce: row.announce === true,
    description: notificationDescription(row, privateRead),
    incidentStatus: (row.incident_status ?? "active") as NotificationEventView["incidentStatus"], toastEligible: false, sound: false,
  };
}
