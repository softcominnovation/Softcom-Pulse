import { expect, test } from "@playwright/test";
import type { ProbeCard } from "../../lib/monitoring/contracts";
import { id, overview, presentation } from "../fixtures/dashboard";
import { signIn } from "../fixtures/infrastructure";

test("tablet alterna entre Signal e as aplicações destacadas e permite escolher e pausar", async ({ page }) => {
  const apps: ProbeCard[] = ["Agenda", "Central", "Portal", "Reserva"].map((displayName, i) => ({
    id: id(900 + i), displayName, description: `Sonda de ${displayName}`, serviceType: "HTTPS",
    displayOrder: i, dashboardEnabled: i < 3, critical: false, paused: false, progressStartedAt: null,
    reason: [0, 1, null, 0][i], latencyMs: null, httpStatus: null, checkedAt: null, certNotAfter: null,
    uptime24h: null, strip: [],
  }));
  await page.route("**/api/dashboard/overview?view=painel", async route => {
    const result = overview(presentation());
    const observedAt = await page.evaluate(() => new Date().toISOString());
    result.lastUpdated = observedAt;
    result.data.signalCards = [{
      id: id(910), displayName: "Mensageria de teste", description: "Fluxo de teste", critical: false,
      displayOrder: 0, enabled: true, state: 0, latencyMs: 42, readyStatus: "ok", workerStatus: "up",
      activeInstances: 2, strip: [0, 0, 0], uptime24h: { available: 3, total: 3 }, checkedAt: observedAt,
    }];
    const availability = result.data.blocks.find(block => block.type === "highlighted_resources")!;
    availability.options = { selection: "custom", cards: [] };
    availability.data = { cards: [] };
    result.data.externalServices = apps.filter(app => app.dashboardEnabled);
    result.data.uptimeBoard = apps;
    return route.fulfill({ json: result });
  });

  await signIn(page);
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.goto("/painel");
  const section = page.getByRole("region", { name: "Signal e aplicações em destaque", exact: true });
  const tablist = section.getByRole("tablist", { name: "Destaques do monitor", exact: true });
  const tab = (name: string) => tablist.getByRole("tab", { name, exact: true });
  const panel = (name: string) => section.getByRole("tabpanel", { name, exact: true });
  const selected = async (name: string) => {
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    await expect(panel(name)).toBeVisible();
    await expect(section.getByRole("tabpanel")).toHaveCount(1);
  };
  await selected("Signal");
  await expect(panel("Signal").getByText("Mensageria de teste", { exact: true })).toBeVisible();
  await expect(tablist.getByRole("tab")).toHaveCount(4);
  await expect(tab("Reserva")).toHaveCount(0);
  for (const viewport of [{ width: 1024, height: 768 }, { width: 820, height: 1180 }]) {
    await page.setViewportSize(viewport);
    for (const name of ["Signal", "Agenda", "Central", "Portal"]) {
      await expect(tab(name)).toBeInViewport({ ratio: 1 });
    }
  }

  await page.clock.fastForward(4999);
  await selected("Signal");
  await page.clock.fastForward(1);
  await selected("Agenda");
  for (const name of ["Central", "Portal", "Signal"]) {
    await page.clock.fastForward(5000);
    await selected(name);
  }

  await tab("Agenda").click();
  await selected("Agenda");
  await tab("Agenda").press("ArrowRight");
  await selected("Central");
  await expect(tab("Central")).toBeFocused();
  await expect(panel("Central").getByText("Lento", { exact: true })).toBeVisible();
  await page.clock.fastForward(10000);
  await selected("Central");
  await section.getByRole("button", { name: "Retomar alternância", exact: true }).click();
  await panel("Central").getByRole("button", { name: "Ver detalhes de Central", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Central", exact: true })).toBeVisible();
  await expect(dialog.getByText("Sonda de Central", { exact: true })).toBeVisible();
  await page.clock.runFor(6000);
  await dialog.getByRole("button", { name: "Fechar detalhe" }).click();
  await page.clock.runFor(500);
  await expect(dialog).not.toBeVisible();
  await selected("Central");
  await page.clock.fastForward(5000);
  await selected("Portal");
  await section.getByRole("button", { name: "Pausar alternância", exact: true }).click();
  await page.clock.fastForward(10000);
  await selected("Portal");

  apps[1].dashboardEnabled = false;
  apps[3].dashboardEnabled = true;
  await page.clock.fastForward(20000);
  await expect(tab("Reserva")).toBeVisible();
  await expect(tab("Central")).toHaveCount(0);
  await expect(tablist.getByRole("tab")).toHaveCount(4);
  await selected("Portal");
});

test("o acesso direto volta à aba após o login e o catálogo persiste a foto", async ({ page }) => {
  await page.goto("/painel?aba=produtos");
  await page.getByLabel("E-mail", { exact: true }).fill("dashboard@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/painel\?aba=produtos$/);
  await page.getByRole("button", { name: "Novo produto" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Nome/).fill("Leitor de teste");
  await dialog.getByLabel(/^Descrição/).fill("Produto para o tablet");
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "leitor.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII=", "base64"),
  });
  await dialog.getByRole("button", { name: "Salvar" }).click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Leitor de teste" })).toBeVisible();
  await expect.poll(() => page.locator(".pd-card img").first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Exibir vitrine" }).click();
  await expect(dialog.getByRole("heading", { name: "Leitor de teste" })).toBeVisible();
  await dialog.getByRole("button", { name: "Fechar vitrine" }).click();
  await page.getByRole("button", { name: "Ações de Leitor de teste" }).click();
  await page.getByRole("menuitem", { name: "Excluir" }).click();
  await dialog.getByRole("button", { name: "Excluir", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Leitor de teste" })).toHaveCount(0);
});
