import { expect, test } from "@playwright/test";

test("abas de monitores usam ícones uniformes e preservam o link durante edição e recarga", async ({ page }) => {
  const url = "https://monitor.example.test/tv/unidade";
  await page.route(url, route => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: "<h1>Disponibilidade da unidade</h1>",
  }));
  await page.goto("/painel");
  await page.getByLabel("E-mail", { exact: true }).fill("dashboard@example.test");
  await page.getByLabel("Senha", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();

  const nav = page.getByRole("navigation", { name: "Módulos do painel" });
  const signal = nav.getByRole("link", { name: "TV do Signal" });
  await expect(signal).toBeVisible();
  await expect(page.getByRole("banner").getByText("Painel pessoal")).toHaveCount(0);
  const icons = nav.getByRole("link").locator("svg");
  await expect(icons).toHaveCount(3);
  for (const icon of await icons.all()) {
    await expect(icon).toHaveCSS("width", "18px");
    await expect(icon).toHaveCSS("height", "18px");
    await expect(icon).toHaveCSS("stroke-width", "1.75px");
  }

  await nav.getByRole("button", { name: "Adicionar monitor" }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Nome da aba").fill("Operações");
  await editor.getByRole("button", { name: "Gráfico" }).click();
  await editor.getByLabel("Link do monitor").fill(url);
  await editor.getByRole("button", { name: "Salvar" }).click();
  const external = nav.getByRole("link", { name: "Operações", exact: true });
  await expect(external).toHaveAttribute("aria-current", "page");
  await expect(external.locator("svg")).toBeVisible();
  const frame = page.frameLocator("iframe").getByRole("heading", { name: "Disponibilidade da unidade" });
  await expect(frame).toBeVisible();
  await expect(page).toHaveURL(/\/painel\?aba=externo-[\da-f-]+$/);

  await signal.click();
  await expect(page.getByRole("button", { name: "Conectar monitor" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await external.click();
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await expect(editor.getByLabel("Link do monitor")).toHaveValue("");
  await expect(editor.getByRole("button", { name: "Gráfico" })).toHaveAttribute("aria-pressed", "true");
  await editor.getByLabel("Nome da aba").fill("Filial");
  await editor.getByLabel("Emoji personalizado").fill("👩🏽‍💻");
  await editor.getByRole("button", { name: "Salvar" }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  const renamed = nav.getByRole("link", { name: "Filial" });
  await expect(renamed).toHaveAttribute("aria-current", "page");
  await expect(renamed).toContainText("👩🏽‍💻");
  await expect(frame).toBeVisible();
  await expect(page.getByRole("link", { name: "Abrir no navegador" })).toHaveAttribute("href", url);
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await editor.getByRole("button", { name: "Excluir", exact: true }).click();
  await editor.getByRole("button", { name: "Excluir aba" }).click();
  await expect(renamed).toHaveCount(0);
  await expect(nav.getByRole("link", { name: /^Monitoramento/ })).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(signal).toBeVisible();
  await expect(renamed).toHaveCount(0);
});
