import { expect, test } from "@playwright/test";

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
