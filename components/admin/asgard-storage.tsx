"use client";

import { useEffect, useState } from "react";
import { useCanEdit } from "@/store/auth.store";
import { api } from "@/lib/client/api";
import type { AsgardStorageConfig, AsgardStorageSettings } from "@/lib/config/asgard-storage";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TargetNotificationSettings } from "@/components/notifications/settings";
import { Check, Field, errorText } from "./shared";

type Data = { config: AsgardStorageConfig; resourceId: string | null; stale: boolean; eligible: boolean; notificationEnabled: boolean; lookupComplete: boolean; vms: { vmKey: string; vmId: string | null; name: string; linked: boolean; matchedByName: boolean; defaultKeys: string[]; filesystems: { key: string; name: string }[] }[] };

export function AsgardStorageSettingsDialog({ hostKey, onSaved }: { hostKey: string; onSaved: () => void }) {
  const editor = useCanEdit(), [open, setOpen] = useState(false);
  if (!editor) return null;
  return <><Button type="button" size="sm" className="ml-auto" onClick={() => setOpen(true)}>Configurar armazenamento</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="w-[42rem] max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)]"><DialogHeader><DialogTitle>Armazenamento do ASGARD</DialogTitle><DialogDescription>Volumes internos no local-lvm e alerta global de ocupação efetiva.</DialogDescription></DialogHeader><DialogBody>{open && <AsgardStorageEditor hostKey={hostKey} onSaved={onSaved} />}</DialogBody></DialogContent></Dialog>
  </>;
}

function AsgardStorageEditor({ hostKey, onSaved }: { hostKey: string; onSaved: () => void }) {
  const [data, setData] = useState<Data | null>(null), [draft, setDraft] = useState<AsgardStorageSettings | null>(null);
  const [threshold, setThreshold] = useState("70"), [busy, setBusy] = useState(false), [error, setError] = useState(""), [saved, setSaved] = useState(false);
  const endpoint = `/settings/asgard-storage/${encodeURIComponent(hostKey)}`;
  useEffect(() => {
    const controller = new AbortController();
    void api.get(endpoint, { signal: controller.signal }).then(response => {
      const next: Data = response.data.data;
      setData(next);
      setDraft({ ...next.config.settings, excludedVmKeys: next.config.revision === 0 && next.lookupComplete ? next.vms.filter(vm => !vm.linked).map(vm => vm.vmKey) : next.config.settings.excludedVmKeys });
      setThreshold(String(next.config.settings.warningPercent ?? 70));
    }).catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [endpoint]);
  if (!data || !draft) return <p role={error ? "alert" : "status"}>{error || "Carregando configuração…"}</p>;
  const currentDraft = draft, currentData = data;
  function change(patch: Partial<AsgardStorageSettings>) { setDraft(value => ({ ...value!, ...patch })); setSaved(false); setError(""); }
  async function save() {
    const limit = currentDraft.warningPercent === null ? null : Number(threshold);
    if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) { setError("Informe um limite entre 1 e 100%."); return; }
    setBusy(true); setError(""); setSaved(false);
    try {
      const response = await api.put(endpoint, { expectedRevision: currentData.config.revision, settings: { ...currentDraft, warningPercent: limit } });
      const next: Data = response.data.data;
      setData(next); setDraft(next.config.settings); setSaved(true); onSaved();
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }
  return <div className="admin-options space-y-4">
    {(data.stale || !data.eligible) && <p role="status">Aguarde uma leitura atual para confirmar volumes ou ativar alertas.</p>}
    {!data.lookupComplete && <p role="status">A busca complementar de Agents está sem evidência. Confira a próxima coleta antes de excluir VMs sem vínculo.</p>}
    <fieldset disabled={busy} className="space-y-3"><legend className="font-semibold">Capacidade monitorada</legend>
      <Check label="Confirmo as correspondências pelo nome técnico e que os volumes selecionados são independentes e pertencem ao local-lvm"><input type="checkbox" checked={draft.poolConfirmed} onChange={event => change({ poolConfirmed: event.target.checked })} /></Check>
      <p className="text-xs text-muted-foreground">Por padrão, são usados /, /boot e /boot/efi quando disponíveis. Selecione outros volumes somente quando forem discos locais distintos. A confirmação é necessária quando a origem não identifica o pool dos discos.</p>
      <fieldset className="space-y-2"><legend>VMs excluídas do uso efetivo</legend>
        {data.vms.map(vm => { const excluded = draft.excludedVmKeys.includes(vm.vmKey), selection = draft.volumes.find(item => item.vmKey === vm.vmKey), selected = selection?.filesystemKeys ?? vm.defaultKeys;
          const setVolumes = (keys: string[] | null) => change({ volumes: [...draft.volumes.filter(item => item.vmKey !== vm.vmKey), ...(keys ? [{ vmKey: vm.vmKey, filesystemKeys: keys }] : [])] });
          return <div className="rounded-md border border-border p-2" key={vm.vmKey}>
            <Check label={`${vm.name} (${vm.vmId ?? "—"})${vm.matchedByName ? " · Agent pelo nome técnico" : vm.linked ? "" : " · sem Agent vinculado"}`}><input type="checkbox" checked={excluded} onChange={event => change({ excludedVmKeys: event.target.checked ? [...draft.excludedVmKeys, vm.vmKey] : draft.excludedVmKeys.filter(key => key !== vm.vmKey) })} /></Check>
            {!excluded && vm.filesystems.length > 0 && <details className="mt-1 text-xs"><summary className="cursor-pointer">Volumes · {selection ? "personalizado" : "automático"}</summary>
              {vm.filesystems.map(volume => <Check key={volume.key} label={volume.name}><input type="checkbox" checked={selected.includes(volume.key)} onChange={event => setVolumes(event.target.checked ? [...selected, volume.key] : selected.filter(key => key !== volume.key))} /></Check>)}
              {selection && <Button type="button" size="sm" variant="ghost" onClick={() => setVolumes(null)}>Restaurar seleção automática</Button>}
            </details>}
          </div>;
        })}
      </fieldset>
    </fieldset>
    <fieldset disabled={busy} className="space-y-3"><legend className="font-semibold">Alerta de uso efetivo</legend>
      <Check label="Alertar uso efetivo das VMs"><input type="checkbox" checked={draft.warningPercent !== null} onChange={event => change({ warningPercent: event.target.checked ? 70 : null })} /></Check>
      <Field label="Limite de ocupação (%)"><input type="number" min={1} max={100} step={1} value={threshold} disabled={draft.warningPercent === null} onChange={event => { setThreshold(event.target.value); setSaved(false); }} /></Field>
      <p className="text-xs text-muted-foreground">O alerta exige cobertura completa e segue a política de entrega e sons do ASGARD.</p>
      {data.resourceId && draft.warningPercent !== null && !data.notificationEnabled && <p role="status" className="text-xs">A política de notificações atual não permite a entrega deste alerta. Ajuste as notificações deste serviço abaixo, se desejar receber o aviso.</p>}
    </fieldset>
    {error && <p role="alert" className="admin-error">{error}</p>}{saved && <p role="status">Configuração de armazenamento salva. O indicador será atualizado na próxima coleta.</p>}
    <Button type="button" variant="primary" disabled={busy} onClick={() => void save()}>{busy ? "Salvando…" : "Salvar armazenamento e alerta"}</Button>
    <TargetNotificationSettings targetRef={data.resourceId ? `resource:${data.resourceId}` : undefined} />
  </div>;
}
