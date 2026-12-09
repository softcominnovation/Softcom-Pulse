import { test, expect } from "@playwright/experimental-ct-react";
import { VmMemoryFixture } from "../fixtures/vm-memory";

test("VM list and details show projected RAM with no row resizing or CPU change", async ({ mount }) => {
  for (const path of ["/", "/monitor"]) for (const detailed of [false, true]) {
    const component = await mount(<VmMemoryFixture path={path} detailed={detailed} agent={false} />);
    const row = component.locator("tbody tr").first(), cpu = row.locator("td").nth(1), memory = row.locator("td").nth(2);
    await expect(memory).toContainText("40%");
    const before = await row.boundingBox();
    await component.update(<VmMemoryFixture path={path} detailed={detailed} />);
    await expect(memory).toContainText("29,9%");
    await expect(memory.locator(".metric-value").first()).toHaveAttribute("title", /memória disponível/);
    await expect(cpu).toContainText("12,9%");
    expect((await row.boundingBox())!.height).toBe(before!.height);
    await component.unmount();
  }
});
