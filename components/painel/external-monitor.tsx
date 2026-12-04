"use client";

import { IconChartBar, IconDeviceDesktop, IconDeviceTv, IconMessageCircle, IconSatellite } from "@tabler/icons-react";
import { useRef, useState, type FormEvent } from "react";
import { defaultEmoji, monitorUrl, validEmoji, type ExternalMonitor, type MonitorDraft } from "./external-store";
import { useModalDialog } from "./products/modal";

const presets = [
  { emoji: defaultEmoji, name: "Televisão", icon: IconDeviceTv },
  { emoji: "📊", name: "Gráfico", icon: IconChartBar },
  { emoji: "🛰️", name: "Satélite", icon: IconSatellite },
  { emoji: "💬", name: "Atendimento", icon: IconMessageCircle },
  { emoji: "🖥️", name: "Computador", icon: IconDeviceDesktop },
];
const withoutVariant = (value: string) => value.replace(/\uFE0F/g, "");
function findPreset(value: string) {
  return presets.find(option => withoutVariant(value) === withoutVariant(option.emoji));
}

export function ExternalIcon({ emoji }: { emoji: string }) {
  const Icon = findPreset(emoji)?.icon;
  return Icon ? <Icon className="i" aria-hidden="true" /> : <span className="ext-emoji" aria-hidden="true">{emoji}</span>;
}

export function ExternalPane({ monitor, onEdit }: { monitor: ExternalMonitor; onEdit: () => void }) {
  const url = monitor.url && new URL(monitor.url);
  const mixed = url && url.protocol === "http:" && location.protocol === "https:";
  return <section className="ext-pane" aria-labelledby="ext-heading">
    <header className="ext-toolbar">
      <h1 id="ext-heading">{monitor.name}</h1>
      {monitor.url && <a className="ext-action" href={monitor.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Abrir no navegador ↗</a>}
      <button className="ext-action" onClick={onEdit} aria-haspopup="dialog">Editar</button>
    </header>
    {url && !mixed ? <iframe title={monitor.name} src={url.href} referrerPolicy="no-referrer" allow="fullscreen"
      sandbox={url.origin === location.origin ? "allow-scripts allow-forms allow-presentation" : "allow-same-origin allow-scripts allow-forms allow-presentation"} />
      : <div className="ext-empty">{mixed ? <p>Para ver este monitor HTTP, use “Abrir no navegador”.</p> : <>
        <p>Cole o link da TV para exibir este monitor neste navegador.</p>
        <button className="pd-btn is-primary" onClick={onEdit} aria-haspopup="dialog">Conectar monitor</button>
      </>}</div>}
  </section>;
}

export function MonitorEditor({ monitor, onDismiss, onChange }: {
  monitor: ExternalMonitor | null;
  onDismiss: () => void;
  onChange: (draft: MonitorDraft | null) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState(monitor?.name ?? "");
  const [emoji, setEmoji] = useState(monitor?.emoji ?? defaultEmoji);
  const [custom, setCustom] = useState(findPreset(emoji) ? "" : emoji);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const dialog = useModalDialog(dialogRef, () => {
    if (running.current) return;
    if (confirm) setConfirm(false); else onDismiss();
  }, { focus: confirm ? cancelDelete : nameRef });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    const url = link.trim() ? monitorUrl(link.trim()) : null;
    if (!confirm) {
      if (!name.trim()) { setError("Informe o nome da aba."); nameRef.current?.focus(); return; }
      if (!validEmoji(emoji)) { setError("Escolha apenas um emoji para a aba."); return; }
      if (!url && (link.trim() || !monitor?.url)) { setError("Informe um endereço HTTP ou HTTPS sem usuário e senha."); return; }
    }
    setError("");
    running.current = true;
    setBusy(true);
    try {
      await onChange(confirm ? null : { name: name.trim(), emoji, url });
    } catch {
      setError("Não foi possível salvar a alteração. Verifique se a aba ainda existe e se o navegador permite armazenamento local.");
      running.current = false;
      setBusy(false);
    }
  }

  return <dialog className="pd-dlg is-small" ref={dialogRef} aria-labelledby="ext-editor-title" {...dialog}>
    <form className="pd-form" onSubmit={submit}>
      <header className="pd-dlg-h"><h2 id="ext-editor-title">{confirm ? "Excluir monitor?" : monitor ? "Editar monitor" : "Adicionar monitor"}</h2></header>
      <div className="pd-dlg-b">
        {confirm ? <p>Remover a aba “{monitor?.name}” deste painel?</p> : <>
          <div className="pd-field"><label htmlFor="ext-name">Nome da aba</label>
            <input id="ext-name" ref={nameRef} className="pd-in" maxLength={80} required value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: TV do Signal" />
          </div>
          <div className="pd-field"><span className="pd-lbl" id="ext-icon-label">Ícone da aba</span>
            <div className="ext-icon-row" role="group" aria-labelledby="ext-icon-label">
              {presets.map(option => <button type="button" className="ext-pick" key={option.name} title={option.name} aria-label={option.name}
                aria-pressed={findPreset(emoji) === option} onClick={() => { setCustom(""); setEmoji(option.emoji); }}>
                <option.icon className="i" aria-hidden="true" /></button>)}
              <input aria-label="Emoji personalizado" className="pd-in ext-custom" placeholder="Emoji" autoComplete="off" spellCheck={false} value={custom}
                onChange={event => { setCustom(event.target.value); setEmoji(event.target.value.trim() || defaultEmoji); }} />
            </div>
          </div>
          <div className="pd-field"><label htmlFor="ext-link">Link do monitor</label>
            <input id="ext-link" className="pd-in" type="url" required={!monitor?.url} autoComplete="off" spellCheck={false} autoCapitalize="none" value={link} placeholder="https://"
              onChange={event => setLink(event.target.value)} aria-describedby="ext-url-hint" />
            <p className="pd-hint" id="ext-url-hint">{monitor?.url ? "Deixe o campo vazio para manter o link atual." : "Cole o endereço completo da tela de monitoramento."}</p>
          </div>
          <p className="pd-hint">As abas ficam salvas para sua conta neste navegador.</p>
        </>}
        {error && <p role="alert" className="pd-err">{error}</p>}
      </div>
      <footer className="pd-dlg-f">
        {!!monitor && !confirm && <button type="button" className="pd-btn is-secondary is-left" disabled={busy} onClick={() => { setConfirm(true); setError(""); }}>Excluir</button>}
        <button type="button" className="pd-btn is-secondary" ref={cancelDelete} disabled={busy} onClick={confirm ? () => setConfirm(false) : onDismiss}>Cancelar</button>
        <button type="submit" className={`pd-btn ${confirm ? "is-danger" : "is-primary"}`} disabled={busy}>{confirm ? "Excluir aba" : "Salvar"}</button>
      </footer>
    </form>
  </dialog>;
}
