import type { Container, Host, Problem } from "./contracts.ts";
import { containerStates, healthStates, severities } from "../services/presentation.ts";
import { timestamp } from "../dashboard/format.ts";

/** Join by inventory identity, never by a potentially duplicated display name. */
export function withProblemOrigins(problems: Problem[], hosts: Host[], containers: Container[]): Problem[] {
  const machines = hosts.flatMap(parent => parent.vms.map(vm => ({ parent, vm })));
  return problems.map(problem => {
    const host = hosts.find(item => item.hostKey === problem.resource.hostKey);
    const matches = machines.filter(({ vm }) => problem.resource.type === "vm"
      ? vm.parentHostKey === problem.resource.hostKey && vm.vmKey === problem.resource.reference
      : vm.linuxHostKey === problem.resource.hostKey);
    const match = matches.length === 1 ? matches[0] : undefined;
    const container = problem.resource.type === "docker_container"
      ? containers.find(item => item.hostKey === problem.resource.hostKey && item.reference === problem.resource.reference) : undefined;
    return { ...problem, origin: { ...problem.origin,
      ...(host ? { hostName: host.displayName ?? host.name } : {}),
      ...(match ? { vmName: match.vm.displayName ?? match.vm.name, vmId: match.vm.vmId, hypervisorName: match.parent.displayName ?? match.parent.name } : {}),
      ...(container ? { containerName: container.name, containerStatus: container.status, containerHealth: container.health,
        observedAt: container.evidence.observedAt, healthObservedAt: container.healthObservedAt } : {}),
    } };
  });
}

/** Safe fields shared by the React dialog and the classic WebView renderer. */
export function problemDetailRows(problem: Problem): [string, string][] {
  const origin = problem.origin;
  const rows: [string, string][] = [
    ["Origem", "Zabbix"], ["Severidade", severities[problem.severity].label],
    ["Início do problema", timestamp(problem.startedAt)], ["Host de origem", problem.resource.hostKey],
  ];
  if (origin?.hostName && origin.hostName !== problem.resource.hostKey) rows.push(["Nome do host", origin.hostName]);
  rows.push(["VM de origem", origin?.vmName ?? "Associação com VM não disponível na coleta"]);
  if (origin?.vmId) rows.push(["ID da VM", origin.vmId]);
  if (origin?.hypervisorName) rows.push(["Hypervisor", origin.hypervisorName]);
  if (origin?.containerName) rows.push(["Container", origin.containerName]);
  if (origin?.containerStatus) rows.push(["Estado do container", containerStates[origin.containerStatus].label]);
  if (origin?.containerHealth) rows.push(["Healthcheck informado", healthStates[origin.containerHealth].label]);
  if (origin?.observedAt) rows.push(["Leitura do container", timestamp(origin.observedAt)]);
  if (origin?.healthObservedAt) rows.push(["Coleta do estado de healthcheck", timestamp(origin.healthObservedAt)]);
  if (origin?.eventId) rows.push(["Evento no Zabbix", origin.eventId]);
  if (origin?.triggerId) rows.push(["Trigger no Zabbix", origin.triggerId]);
  return rows;
}
