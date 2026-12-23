import { test, expect } from "@playwright/test";
import { adminFixture } from "../fixtures/admin";
import { signIn } from "../fixtures/infrastructure";

test("editors configure integrity rules and tolerances independently of the public monitor", async ({ page }) => {
  await adminFixture(page);
  await signIn(page);
  await page.goto("/admin/configuracoes");
  const panel = page.getByRole("region", { name: "Integridade do monitoramento" });
  const rule = panel.getByRole("checkbox", { name: "ASGARD sem métricas atuais", exact: true });
  const tolerance = panel.getByLabel("Tolerância (segundos) · ASGARD sem métricas atuais", { exact: true });
  await expect(rule).toBeVisible();
  async function save() {
    const reply = page.waitForResponse(response => response.url().endsWith("/api/settings/notifications/integrity") && response.request().method() === "PUT");
    await panel.getByRole("button", { name: "Salvar integridade do monitoramento" }).click();
    expect((await reply).status()).toBe(200);
  }
  await rule.check(); await tolerance.fill("180"); await save();
  await page.reload(); await expect(rule).toBeChecked(); await expect(tolerance).toHaveValue("180");
  await rule.uncheck(); await tolerance.fill("300"); await save();
  await page.goto("/monitor?compat=0");
  await expect(page.getByRole("region", { name: "Integridade do monitoramento" })).toHaveCount(0);
});
