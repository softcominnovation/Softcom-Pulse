import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@/components/painel/painel.css";
import "@/components/painel/products/products.css";

export const metadata: Metadata = {
  title: "Painel · Softcom Pulse",
  description: "Monitoramento, produtos e monitores externos do Softcom Pulse para tablet.",
  appleWebApp: { capable: true, title: "Painel Pulse", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0a0a0a",
};

/** A rota do tablet usa o próprio cabeçalho e o AuthGate do Pulse. */
export default function PainelLayout({ children }: { children: ReactNode }) {
  return children;
}
