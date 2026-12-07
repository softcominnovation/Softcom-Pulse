"use client";

import { IconBox, IconHeartRateMonitor, IconMaximize, IconMinimize, IconPlus } from "@tabler/icons-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { AuthGate } from "@/components/auth/auth-gate";
import { Brand } from "@/components/brand";
import { MonitorModule } from "@/components/painel/monitor/monitor-module";
import { PainelIcon } from "@/components/painel/products/icons";
import { ProductsModule } from "@/components/painel/products/products-module";
import { enterFullscreen } from "@/lib/client/fullscreen";
import { useAuthStore } from "@/store/auth.store";
import { useUiStore } from "@/store/ui.store";
import { ExternalIcon, ExternalPane, MonitorEditor } from "./external-monitor";
import { useExternalMonitors, type ExternalMonitor, type MonitorDraft } from "./external-store";

const THEME_COLOR = { dark: "#0a0a0a", light: "#ffffff" } as const;
const clockFormatter = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Fortaleza",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function tabHref(id: string) {
  return id === "monitoramento" ? "/painel" : "/painel?aba=" + encodeURIComponent(id);
}

export function PainelApp() {
  const userId = useAuthStore(state => state.session?.user.id);
  return <AuthGate>{userId != null && <PainelShell key={userId} userId={userId} />}</AuthGate>;
}

function PainelShell({ userId }: { userId: number }) {
  const theme = useUiStore(state => state.theme);
  const toggleTheme = useUiStore(state => state.toggleTheme);
  const params = useSearchParams();
  const { monitors, change } = useExternalMonitors(userId);
  const requested = params.get("aba");
  const external = monitors.find(row => row.id === requested);
  const tab = external?.id ?? (requested === "produtos" ? "produtos" : "monitoramento");
  const title = external?.name ?? (tab === "produtos" ? "Produtos" : "Monitoramento");
  const [status, setStatus] = useState("Carregando monitoramento");
  const [productCount, setProductCount] = useState<number | null>(null);
  const [editor, setEditor] = useState<{ monitor: ExternalMonitor | null } | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const focusSelected = useRef(false);
  const onStatus = useCallback((next: { label: string }) => setStatus(next.label), []);

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;
    const previous = meta.content;
    meta.content = THEME_COLOR[theme];
    return () => { meta.content = previous; };
  }, [theme]);

  useEffect(() => {
    document.title = title + " · Softcom Pulse";
    const selected = rail.current?.querySelector<HTMLElement>('[aria-current="page"]');
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!editor && focusSelected.current) {
      selected?.focus({ preventScroll: true });
      focusSelected.current = false;
    }
  }, [tab, title, editor]);

  function select(id: string) {
    window.history.replaceState(null, "", tabHref(id));
    window.scrollTo({ top: 0 });
  }
  function follow(id: string, event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    select(id);
  }
  function tabProps(id: string) {
    return {
      href: tabHref(id),
      "aria-current": tab === id ? "page" as const : undefined,
      onClick: (event: MouseEvent<HTMLAnchorElement>) => follow(id, event),
    };
  }
  function edit(monitor: ExternalMonitor | null) {
    editorTrigger.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setEditor({ monitor });
  }
  function dismiss() {
    setEditor(null);
    requestAnimationFrame(() => editorTrigger.current?.focus({ preventScroll: true }));
  }
  async function commit(draft: MonitorDraft | null) {
    if (!editor) return;
    const id = await change(editor.monitor?.id ?? null, draft);
    focusSelected.current = true;
    select(draft ? id : "monitoramento");
    setEditor(null);
  }

  return <div className={external ? "painel is-external" : "painel"}>
    <a className="skip" href="#main">Pular para o conteúdo</a>
    <header className="shell"><div className="bar">
      <Brand />
      <nav className="tabs" aria-label="Módulos do painel">
        <div className="tab-rail" ref={rail}>
          <a className="tab" title={status} {...tabProps("monitoramento")}>
            <IconHeartRateMonitor className="i" aria-hidden="true" />Monitoramento
            <span className="sr-only"> · {status}</span>
          </a>
          <a className="tab" {...tabProps("produtos")}>
            <IconBox className="i" aria-hidden="true" />Produtos
            {productCount !== null && <><em className="tab-count" aria-hidden="true">{productCount}</em>
              <span className="sr-only">, {productCount === 1 ? "1 produto cadastrado" : `${productCount} produtos cadastrados`}</span></>}
          </a>
          {monitors.map(row => <a key={row.id} className="tab ext-tab" title={row.name} {...tabProps(row.id)}>
            <ExternalIcon emoji={row.emoji} /><span className="ext-name">{row.name}</span>
          </a>)}
        </div>
        <button type="button" className="tab-slot" title="Adicionar monitor" aria-label="Adicionar monitor" aria-haspopup="dialog" onClick={() => edit(null)}>
          <IconPlus className="i" aria-hidden="true" />Monitor
        </button>
      </nav>
      <Clock />
      <button type="button" className="icon-btn" aria-label={theme === "light" ? "Usar tema escuro" : "Usar tema claro"} onClick={toggleTheme}>
        <PainelIcon name={theme === "light" ? "moon" : "sun"} />
      </button>
      <FullscreenButton />
    </div></header>
    <main id="main" className="stage" tabIndex={-1}>
      <div hidden={tab !== "monitoramento"}><MonitorModule active={tab === "monitoramento"} onStatus={onStatus} /></div>
      <div className="wrap" hidden={tab !== "produtos"}><ProductsModule active={tab === "produtos"} onCount={setProductCount} /></div>
      {external && <ExternalPane key={external.id} monitor={external} onEdit={() => edit(external)} />}
    </main>
    {editor && <MonitorEditor monitor={editor.monitor} onDismiss={dismiss} onChange={commit} />}
  </div>;
}

function Clock() {
  const [time, setTime] = useState("--:--:--");
  useEffect(() => {
    const update = () => setTime(clockFormatter.format(new Date()));
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, []);
  return <div className="clock" role="group" aria-label="Horário de Fortaleza">
    <b className="num">{time}</b><small>FORTALEZA · UTC−3</small>
  </div>;
}

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element;
  webkitExitFullscreen?: () => void | Promise<void>;
};

function fullscreenElement() {
  return document.fullscreenElement || (document as WebkitDocument).webkitFullscreenElement;
}

function FullscreenButton() {
  const [active, setActive] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const sync = () => setActive(!!fullscreenElement());
    sync();
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, []);
  useEffect(() => {
    if (!error) return;
    const timeout = setTimeout(() => setError(false), 4500);
    return () => clearTimeout(timeout);
  }, [error]);
  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (fullscreenElement()) await (document as WebkitDocument).webkitExitFullscreen?.();
      else if (document.fullscreenEnabled) await enterFullscreen();
      else {
        const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void | Promise<void> };
        if (!root.webkitRequestFullscreen) throw new Error("unsupported");
        await root.webkitRequestFullscreen();
      }
    } catch { setError(true); }
  }
  const label = active ? "Sair da tela cheia" : "Tela cheia";
  const Icon = active ? IconMinimize : IconMaximize;
  return <>
    <button type="button" className="icon-btn" onClick={toggle} aria-pressed={active} aria-label={label} title={label}><Icon className="i" aria-hidden="true" /></button>
    {error && <p role="status" className="ext-notice">Este navegador não permitiu abrir o painel em tela cheia.</p>}
  </>;
}
