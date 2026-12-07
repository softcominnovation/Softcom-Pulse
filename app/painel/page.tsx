import { Suspense } from "react";
import { PainelApp } from "@/components/painel/painel-app";

export default function PainelPage() {
  return <Suspense fallback={<p role="status">Carregando painel…</p>}><PainelApp /></Suspense>;
}
