import { test, expect, type Page } from "@playwright/test";
import { servicesFixture } from "../fixtures/services";
import { signIn } from "../fixtures/infrastructure";
import { overview, presentation } from "../fixtures/dashboard";

async function fixture(page: Page) {
  const services = await servicesFixture(page), document = presentation();
  document.publicMonitorAutoScrollOnLoad = false;
  const first = services.infrastructure.problems[0];
  first.description = "Container sla-assistente: healthcheck em falha";
  first.origin = { hostName: "vm-squad-shield-03", vmName: "VM Shield", vmId: "103", containerName: "sla-assistente", containerStatus: "paused", containerHealth: "unhealthy", eventId: "2022282", triggerId: "31869" };
  services.infrastructure.problems.push({ ...first, id: "another-problem", description: "Outro problema ativo" });
  const state = { services, writes: 0, fail: false, release: null as (() => void) | null, wait: null as Promise<void> | null };
  await page.route(/\/api\/(public\/)?settings\/presentation$/, route => route.fulfill({ json: { data: document, updatedAt: new Date().toISOString() } }));
  await page.route(/\/api\/(public\/)?dashboard\/overview\?/, route => {
    const payload = overview(document), visible = services.infrastructure.problems.filter(problem => !problem.hiddenFromDashboard);
    payload.data.problems = visible;
    payload.data.blocks.forEach(block => { if (block.type === "problems") block.data = visible; });
    return route.fulfill({ json: payload });
  });
  await page.route(/\/api\/(public\/)?monitoring\/problems$/, route => route.fulfill({ json: { data: services.infrastructure.problems, availability: "ready", stale: false, lastUpdated: new Date().toISOString(), refreshAfterMs: 60000 } }));
  await page.route("**/api/monitoring/problems/*/visibility", async route => {
    state.writes++;
    if (state.wait) await state.wait;
    if (state.fail) return route.fulfill({ status: 503, json: { error: { code: "database_unavailable" } } });
    const problem = services.infrastructure.problems.find(item => item.id === new URL(route.request().url()).pathname.split("/").at(-2))!;
    problem.hiddenFromDashboard = route.request().postDataJSON().hiddenFromDashboard;
    return route.fulfill({ json: { data: { id: problem.id, hiddenFromDashboard: problem.hiddenFromDashboard } } });
  });
  return state;
}

test("hide from the dashboard, retain Services details and restore after reload", async ({ page }) => {
  // This flow crosses login, dashboard reload and Services twice; cold route compilation
  // consumes part of the budget, while individual assertions keep their normal timeout.
  test.setTimeout(60000);
  const state = await fixture(page); await signIn(page);
  const label = state.services.infrastructure.problems[0].description;
  const panel = page.locator(".block-problems");
  await expect(panel.getByRole("button", { name: label, exact: true })).toBeVisible();
  // Focus may scroll the page to the trigger; compare layout coordinates, not viewport coordinates.
  const geometry = () => panel.evaluate(node => {
    if (!(node instanceof HTMLElement)) throw new Error("Expected an HTML dashboard panel");
    return { width: node.offsetWidth, height: node.offsetHeight, x: node.offsetLeft, y: node.offsetTop };
  });
  const before = await geometry();
  await panel.getByRole("button", { name: label, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Detalhes do problema" });
  for (const value of ["VM Shield", "103", "sla-assistente", "Pausado", "2022282"]) await expect(dialog.getByText(value, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await geometry()).toEqual(before);
  await panel.getByRole("button", { name: label, exact: true }).click();
  await dialog.getByLabel("Ocultar do painel de Problemas Ativos").click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole("button", { name: label, exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Outro problema ativo", exact: true })).toBeVisible();
  await page.reload(); await expect(panel.getByRole("button", { name: label, exact: true })).toHaveCount(0);
  await page.goto("/servicos");
  const row = page.locator(".detail-problems li").filter({ has: page.getByRole("button", { name: label, exact: true }) });
  await expect(row).toContainText("Oculto no painel");
  await row.getByRole("button", { name: label, exact: true }).click();
  await expect(dialog.getByLabel("Ocultar do painel de Problemas Ativos")).toBeChecked();
  await dialog.getByLabel("Ocultar do painel de Problemas Ativos").click();
  await expect(row).not.toContainText("Oculto no painel");
  await page.goto("/"); await expect(panel.getByRole("button", { name: label, exact: true })).toBeVisible();
  expect(state.writes).toBe(2);
});

test("failed visibility save keeps the problem visible and pending saves cannot duplicate", async ({ page }) => {
  const state = await fixture(page); await signIn(page);
  const label = state.services.infrastructure.problems[0].description;
  await page.locator(".block-problems").getByRole("button", { name: label, exact: true }).click();
  const dialog = page.getByRole("dialog"), checkbox = dialog.getByLabel("Ocultar do painel de Problemas Ativos");
  state.fail = true; state.wait = new Promise(resolve => { state.release = resolve; });
  // A controlled checkbox reflects the persisted state only after the request completes.
  await checkbox.click(); await expect(checkbox).toBeDisabled(); expect(state.writes).toBe(1);
  state.release!(); await expect(dialog.getByRole("alert")).toContainText("Não foi possível salvar");
  await expect(checkbox).not.toBeChecked(); await expect(checkbox).toBeEnabled();
  await page.keyboard.press("Escape"); await expect(page.locator(".block-problems").getByRole("button", { name: label, exact: true })).toBeVisible();
});

for (const authenticated of [false, true]) test(`public monitor opens read-only details without resizing panels: ${authenticated ? "signed-in editor" : "visitor"}`, async ({ page }) => {
  test.setTimeout(60000);
  const state = await fixture(page);
  if (authenticated) {
    await signIn(page);
    await page.locator(".block-problems").getByRole("button", { name: state.services.infrastructure.problems[0].description, exact: true }).click();
    await expect(page.getByRole("dialog").getByLabel("Ocultar do painel de Problemas Ativos")).toBeEnabled();
    await page.keyboard.press("Escape");
  }
  state.services.infrastructure.problems[1].hiddenFromDashboard = true;
  await page.setViewportSize({ width: 1366, height: 768 }); await page.goto("/monitor");
  const panel = page.locator(".block-problems"), label = state.services.infrastructure.problems[0].description;
  await expect(panel.getByRole("button", { name: label, exact: true })).toBeVisible();
  await expect(panel.getByText("Outro problema ativo", { exact: true })).toHaveCount(0);
  const before = await panel.boundingBox();
  await panel.getByRole("button", { name: label, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("VM Shield", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await page.keyboard.press("Escape"); expect(await panel.boundingBox()).toEqual(before); expect(state.writes).toBe(0);
  await page.goto("/monitor/servicos");
  await page.locator(".detail-problems").getByRole("button", { name: "Outro problema ativo", exact: true }).click();
  await expect(dialog.getByText("VM Shield", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  expect(state.writes).toBe(0);
});

for (const route of ["/servicos", "/monitor/servicos"]) test(`problem details contain long identifiers on a small display: ${route}`, async ({ page }) => {
  const state = await fixture(page), problem = state.services.infrastructure.problems[0];
  problem.description = "Healthcheck falhou em " + "recurso".repeat(150);
  await page.setViewportSize({ width: 320, height: 568 });
  if (route === "/servicos") await signIn(page);
  await page.goto(route);
  await page.locator(".detail-problems").getByRole("button", { name: problem.description, exact: true }).click();
  const dialog = page.getByRole("dialog"), close = dialog.getByRole("button", { name: "Fechar diálogo", exact: true });
  await expect(close).toBeVisible();
  const overflow = await dialog.evaluate(node => node.scrollWidth - node.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(321);
  const body = dialog.locator('[data-slot="dialog-body"]');
  expect(await body.evaluate(node => node.clientHeight)).toBeGreaterThan(120);
  await dialog.locator(".problem-visibility").scrollIntoViewIfNeeded();
  await expect(dialog.locator(".problem-visibility")).toBeInViewport();
  await close.click(); await expect(dialog).toHaveCount(0);
});
