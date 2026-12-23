"use client";

import { useState } from "react";
import { Check, Field, ReadError, errorText, useAdminRead, useMutation } from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/client/api";
import { integrityConfigSchema, integrityRuleKeys, integrityRules, integrityWorkerLabels, integrityWorkers, integrityWriteSchema, type IntegrityConfig } from "@/lib/notifications/integrity";
import { z } from "zod";

const path = "/settings/notifications/integrity";
const responseSchema = z.object({ data: integrityConfigSchema, vms: z.array(z.object({ key: z.string(), name: z.string(), id: z.string().nullable(), state: z.string(), agent: z.boolean() })), proxyCoverage: z.enum(["available", "unavailable", "awaiting"]) });
type Response = z.infer<typeof responseSchema>;

function IntegrityForm({ saved, candidates, refresh, proxyCoverage }: { saved: IntegrityConfig; candidates: Response["vms"]; refresh: () => void; proxyCoverage: Response["proxyCoverage"] }) {
  const [settings, setSettings] = useState(saved.settings);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const mutation = useMutation();
  const values = { expectedRevision: saved.revision, settings };
  const valid = integrityWriteSchema.safeParse(values).success;
  const visible = candidates.filter(vm => `${vm.name} ${vm.id ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const missing = settings.vmKeys.filter(key => !candidates.some(vm => vm.key === key));
  async function save() {
    if (!valid) return;
    try {
      const response = await mutation.run(signal => api.put(path, values, { signal }));
      if (!response) return;
      toast({ message: "Configuração de integridade salva.", state: "success" }); refresh();
    } catch (cause) { setError(errorText(cause)); }
  }
  return <form className="admin-form" onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={mutation.busy} className="admin-fields">
      {integrityRuleKeys.map(rule => <div className="admin-form" key={rule}>
        <Check label={integrityRules[rule]}><input type="checkbox" checked={settings.rules[rule].enabled} onChange={event => setSettings({ ...settings, rules: { ...settings.rules, [rule]: { ...settings.rules[rule], enabled: event.target.checked } } })} /></Check>
        <Field label={`Tolerância (segundos) · ${integrityRules[rule]}`}><input type="number" min={60} max={3600} step={1} value={settings.rules[rule].toleranceSeconds} onChange={event => setSettings({ ...settings, rules: { ...settings.rules, [rule]: { ...settings.rules[rule], toleranceSeconds: Number(event.target.value) } } })} /></Field>
      </div>)}
      <Field label="Mínimo de VMs afetadas para alerta coletivo"><input type="number" min={2} max={200} value={settings.groupMinimum} onChange={event => setSettings({ ...settings, groupMinimum: Number(event.target.value) })} /></Field>
      <p className="admin-muted">Proxy · {proxyCoverage === "available" ? "Consulta disponível" : proxyCoverage === "unavailable" ? "Consulta de status indisponível; confira a permissão proxy.get do token Zabbix." : "Aguardando consulta de integridade."}</p>
    </fieldset>
    <fieldset disabled={mutation.busy} className="admin-fields"><legend>Processos esperados</legend>
      {integrityWorkers.map(worker => <Check key={worker} label={integrityWorkerLabels[worker]}><input type="checkbox" checked={settings.workers.includes(worker)} onChange={event => setSettings({ ...settings, workers: event.target.checked ? [...settings.workers, worker] : settings.workers.filter(key => key !== worker) })} /></Check>)}
    </fieldset>
    <fieldset disabled={mutation.busy} className="admin-form"><legend>VMs adicionais esperadas em execução</legend>
      <p className="admin-muted">As VMs vinculadas a recursos críticos já participam do monitoramento. Selecione também as VMs que devem permanecer em execução. VMs sem Agent são verificadas pelas evidências do Proxmox.</p>
      <Field label="Buscar VM"><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Nome ou VMID" /></Field>
      <div className="admin-fields">{visible.map(vm => <Check key={vm.key} label={`${vm.name}${vm.id ? ` (${vm.id})` : ""} · ${vm.agent ? "Agent" : "Hipervisor"}`}><input type="checkbox" checked={settings.vmKeys.includes(vm.key)} disabled={!settings.vmKeys.includes(vm.key) && settings.vmKeys.length >= 200} onChange={event => setSettings({ ...settings, vmKeys: event.target.checked ? [...settings.vmKeys, vm.key] : settings.vmKeys.filter(key => key !== vm.key) })} /></Check>)}</div>
      {!visible.length && <p className="admin-muted">Nenhuma VM disponível nesta consulta.</p>}
      {missing.map(key => <Check key={key} label={`VM selecionada sem evidência atual (${key})`}><input type="checkbox" checked onChange={() => setSettings({ ...settings, vmKeys: settings.vmKeys.filter(value => value !== key) })} /></Check>)}
    </fieldset>
    {error && <p role="alert" className="admin-error">{error}</p>}
    <div className="admin-actions"><Button type="submit" variant="primary" disabled={!valid || mutation.busy}>Salvar integridade do monitoramento</Button>{error && <Button type="button" onClick={refresh}>Recarregar configuração</Button>}</div>
  </form>;
}

export function IntegritySettingsPanel() {
  const { data, failed, loading, refresh } = useAdminRead(path, value => responseSchema.parse(value));
  return <section className="dashboard-panel" aria-label="Integridade do monitoramento"><div className="panel-heading"><h2>Integridade do monitoramento</h2></div><div className="admin-form">
    <p>Ative os alertas de perda de evidências e de falhas da infraestrutura de coleta. As notificações seguem as configurações gerais e as exceções cadastradas.</p>
    {failed ? <ReadError refresh={refresh}>Não foi possível carregar a integridade do monitoramento.</ReadError> : loading || !data ? <p>Carregando configuração…</p> : <IntegrityForm key={data.data.revision} saved={data.data} candidates={data.vms} proxyCoverage={data.proxyCoverage} refresh={refresh} />}
  </div></section>;
}
