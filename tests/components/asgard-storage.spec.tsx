import { test, expect } from "@playwright/experimental-ct-react";
import { AsgardStorageFixture } from "../fixtures/asgard-storage";

test("ASGARD effective storage occupies the same slot at normal and enlarged monitor typography", async ({ mount }) => {
  for (const path of ["/", "/monitor"]) for (const fontScale of path === "/monitor" ? [100, 150, 200] : [100]) {
    const component = await mount(<AsgardStorageFixture path={path} fontScale={fontScale} width={500} effective={false} />);
    const grid = component.locator(".storage-grid"), panel = component.locator(".asgard-panel");
    await expect(grid.locator("article")).toHaveCount(3);
    await expect(grid).toContainText("95,1%");
    const before = await grid.boundingBox(), panelBefore = await panel.boundingBox();
    await component.update(<AsgardStorageFixture path={path} fontScale={fontScale} width={500} />);
    await expect(grid).toContainText("48,3%");
    await expect(grid).not.toContainText("95,1%");
    await expect(panel).not.toContainText("126,6%");
    await expect(grid.locator("article")).toHaveCount(3);
    expect((await grid.boundingBox())!.height).toBe(before!.height);
    expect((await panel.boundingBox())!.height).toBe(panelBefore!.height);
    expect(await grid.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await component.unmount();
  }
});
