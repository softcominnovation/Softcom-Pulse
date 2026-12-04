import { useCallback, useMemo, useSyncExternalStore } from "react";

export type ExternalMonitor = { id: string; name: string; emoji: string; url: string | null };
export type MonitorDraft = { name: string; emoji: string; url: string | null };

export const defaultEmoji = "📺";
const defaults: ExternalMonitor[] = [{ id: "externo-signal", name: "TV do Signal", emoji: defaultEmoji, url: null }];
const storageEvent = "pulse:monitores-alterados";
const serverSnapshot = () => null;
const emojiPart = /\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?/u.source;
const emojiPattern = new RegExp(
  "^(?:\\p{Regional_Indicator}{2}|[#*0-9]\\uFE0F?\\u20E3|" + emojiPart +
  "(?:\\u200D" + emojiPart + ")*(?:[\\u{E0020}-\\u{E007E}]+\\u{E007F})?)$", "u",
);

export function validEmoji(value: string) {
  return emojiPattern.test(value);
}

export function monitorUrl(value: string) {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Endereço incompleto. */ }
  return null;
}

function parse(raw: string | null): ExternalMonitor[] {
  if (raw === null) return defaults;
  const rows: unknown = JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error("Lista inválida");
  return rows.map(row => {
    if (!row || typeof row.id !== "string" || !/^externo-[a-z0-9-]{1,64}$/.test(row.id)
      || typeof row.name !== "string" || !row.name.trim()
      || !(row.id === "externo-signal" && row.url === null || typeof row.url === "string" && monitorUrl(row.url))) throw new Error("Monitor inválido");
    return { id: row.id, name: row.name, url: row.url, emoji: typeof row.emoji === "string" && validEmoji(row.emoji) ? row.emoji : defaultEmoji };
  });
}

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(storageEvent, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(storageEvent, notify);
  };
}

/** O servidor recebe apenas o ID opaco da aba. Links e nomes pertencem à conta neste navegador. */
export function useExternalMonitors(userId: number) {
  const key = `pulse.painel.monitores.v1.${userId}`;
  const snapshot = useCallback(() => {
    try { return localStorage.getItem(key); } catch { return null; }
  }, [key]);
  const raw = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const monitors = useMemo(() => {
    try { return parse(raw); } catch { return []; }
  }, [raw]);

  async function change(id: string | null, draft: MonitorDraft | null) {
    function write() {
      const rows = parse(localStorage.getItem(key));
      const monitorId = id ?? "externo-" + crypto.randomUUID();
      if (id && !rows.some(row => row.id === id)) throw new Error("Monitor ausente");
      const next = !draft ? rows.filter(row => row.id !== id) : id
        ? rows.map(row => row.id === id ? { ...row, ...draft, url: draft.url ?? row.url } : row)
        : [...rows, { id: monitorId, ...draft }];
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event(storageEvent));
      return monitorId;
    }
    return navigator.locks ? navigator.locks.request(key, write) : write();
  }

  return { monitors, change };
}
