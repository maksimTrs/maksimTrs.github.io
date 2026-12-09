import { expect, test, type Page } from "@playwright/test";
import { readArchitecture } from "../test/architecture-source";
import { readPipeline } from "../test/pipeline-source";
import { readProjectStats } from "../test/project-stats-source";

// Expectations come from content/pipeline.json, not from strings copied into the test.
const { nodes } = readPipeline();
const SHOW = /show the pipeline and architecture/i;

const section = (page: Page) => page.locator("#project");
const body = (page: Page) => page.locator("#hood-body");
const node = (page: Page, id: string) => page.locator(`[data-node="${id}"]`);

async function expand(page: Page) {
  await section(page).getByRole("button", { name: SHOW }).click();
  await expect(body(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("is collapsed on every page load", async ({ page }) => {
  const toggle = section(page).getByRole("button", { name: SHOW });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(body(page)).toBeHidden();
});

test("shows the project's numbers while collapsed", async ({ page }) => {
  const stats = section(page).locator(".stats > div");
  await expect(stats).toHaveText(
    readProjectStats().map((s) => `${s.value}${s.label}`),
  );
  await expect(stats.first()).toBeVisible();
  await expect(body(page)).toBeHidden();
});

test("menu link opens the section and scrolls to it", async ({ page }) => {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Under the hood" })
    .click();
  await expect(body(page)).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Under the hood" }),
  ).toBeInViewport();
});

test("Show and Hide toggle the section", async ({ page }) => {
  await expand(page);
  const hide = section(page).getByRole("button", { name: /hide the details/i });
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  await hide.click();
  await expect(body(page)).toBeHidden();
  await expect(
    section(page).getByRole("button", { name: SHOW }),
  ).toHaveAttribute("aria-expanded", "false");
});

test("draws every stage of pipeline.json, planned ones marked", async ({
  page,
}) => {
  await expand(page);
  await expect(page.locator("[data-node]")).toHaveCount(nodes.length);
  for (const n of nodes) {
    const button = node(page, n.id);
    await expect(button).toBeVisible();
    // Exact names: a tag glued to its word ("Evalsplanned") reads as one word aloud.
    const tag = n.status === "planned" ? "planned · " : "";
    await expect(button).toHaveAccessibleName(
      `${n.label} ${tag}${n.sub} — open details`,
    );
  }
});

test("shows the details of every stage, planned lines tagged", async ({
  page,
}) => {
  await expand(page);
  for (const [i, n] of nodes.entries()) {
    await node(page, n.id).click();
    const detail = page.locator(`[data-detail="${n.id}"]`);
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("heading", { level: 3 })).toHaveText(n.title);
    await expect(detail).toContainText(n.what);
    await expect(detail).toContainText(
      `${String(i + 1).padStart(2, "0")} / ${String(nodes.length).padStart(2, "0")}`,
    );
    for (const item of [...n.runs, ...n.checks, ...n.limits]) {
      const line = detail.locator("li", { hasText: item.text });
      await expect(line).toHaveCount(1);
      await expect(line).toHaveText(
        item.status === "planned" ? `${item.text} planned` : item.text,
      );
    }
    await detail.getByRole("button", { name: /back to the graph/i }).click();
    await expect(node(page, n.id)).toBeFocused();
  }
});

test("previous and next walk the stages in a ring", async ({ page }) => {
  await expand(page);
  const [first, second] = nodes;
  const last = nodes[nodes.length - 1];
  await node(page, first.id).click();
  const detail = (id: string) => page.locator(`[data-detail="${id}"]`);
  await detail(first.id)
    .getByRole("button", { name: `${second.label} →` })
    .click();
  await expect(detail(second.id)).toBeVisible();
  await detail(second.id)
    .getByRole("button", { name: `← ${first.label}` })
    .click();
  await detail(first.id)
    .getByRole("button", { name: `← ${last.label}` })
    .click();
  await expect(detail(last.id)).toBeVisible();
});

test.describe("pulses", () => {
  test.use({ reducedMotion: "no-preference" });

  const positions = (page: Page) =>
    page.locator(".pulse").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return `${Math.round(r.x)},${Math.round(r.y)}`;
      }),
    );

  test("move along the edges", async ({ page }) => {
    await expand(page);
    await expect(page.locator(".pulse").first()).toBeVisible();
    const before = await positions(page);
    await page.waitForTimeout(700);
    expect(await positions(page)).not.toEqual(before);
  });

  test("stand still with ?freeze=1", async ({ page }) => {
    await page.goto("/?freeze=1");
    await expand(page);
    await expect(page.locator(".pulse").first()).toBeVisible();
    const before = await positions(page);
    await page.waitForTimeout(700);
    expect(await positions(page)).toEqual(before);
  });
});

// Labels sit on a white plate: an edge under one hides there, and so would its pulse.
test("no edge runs under a stage's label", async ({ page }) => {
  await expand(page);
  const crossings = await page.locator("[data-graph]").evaluate((graph) => {
    const svg = [...graph.querySelectorAll("svg")].find(
      (s) => getComputedStyle(s).display !== "none",
    );
    if (!svg) throw new Error("no visible edges");
    const box = svg.getBoundingClientRect();
    const px = (len: SVGAnimatedLength, size: number) =>
      len.baseVal.unitType === SVGLength.SVG_LENGTHTYPE_PERCENTAGE
        ? (len.baseVal.valueInSpecifiedUnits * size) / 100
        : len.baseVal.value;
    const labels = [...graph.querySelectorAll<HTMLElement>("[data-node]")].map(
      (n) => ({
        id: n.dataset.node,
        r: (n.querySelector(".text") as HTMLElement).getBoundingClientRect(),
      }),
    );
    const hits: string[] = [];
    for (const line of svg.querySelectorAll("line")) {
      const x1 = box.left + px(line.x1, box.width);
      const y1 = box.top + px(line.y1, box.height);
      const x2 = box.left + px(line.x2, box.width);
      const y2 = box.top + px(line.y2, box.height);
      const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2);
      for (const { id, r } of labels) {
        for (let i = 0; i <= steps; i++) {
          const x = x1 + ((x2 - x1) * i) / steps;
          const y = y1 + ((y2 - y1) * i) / steps;
          if (
            x > r.left + 1 &&
            x < r.right - 1 &&
            y > r.top + 1 &&
            y < r.bottom - 1
          ) {
            hits.push(`${line.dataset.edge} under ${id}`);
            break;
          }
        }
      }
    }
    return hits;
  });
  expect(crossings).toEqual([]);
});

test("has no horizontal scroll when open", async ({ page }) => {
  await expand(page);
  await node(page, nodes[0].id).click();
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test.describe("architecture", () => {
  const { boxes, flows } = readArchitecture();
  const diagram = (page: Page) => page.locator("[data-architecture]");
  const box = (page: Page, id: string) =>
    diagram(page).locator(`[data-arch-box="${id}"]:visible`);

  test("draws every box of architecture.json, planned ones marked", async ({
    page,
  }) => {
    await expand(page);
    await expect(
      diagram(page).getByRole("heading", { level: 3, name: "Architecture" }),
    ).toBeVisible();
    await expect(diagram(page).locator("[data-arch-box]:visible")).toHaveCount(
      boxes.length,
    );
    for (const b of boxes) {
      const heading = box(page, b.id).getByRole("heading", { level: 4 });
      await expect(heading).toHaveText(
        b.status === "planned" ? `${b.title} planned` : b.title,
      );
      // A planned box is tagged once, in its heading; its items are planned by definition.
      for (const item of b.items) {
        const line = box(page, b.id).locator("li", { hasText: item.text });
        await expect(line).toHaveCount(1);
        await expect(line).toHaveText(
          item.status === "planned" && b.status === "live"
            ? `${item.text} planned`
            : item.text,
        );
      }
    }
  });

  test("turns into chains on a narrow screen", async ({ page, isMobile }) => {
    await expand(page);
    for (const f of flows) {
      const title = diagram(page).getByText(f.title, { exact: true });
      if (isMobile) await expect(title).toBeVisible();
      else await expect(title).toBeHidden();
      for (const s of f.steps.slice(1)) {
        const arrow = diagram(page).getByText(`↓ ${s.arrow}`, { exact: true });
        if (isMobile) await expect(arrow).toBeVisible();
        else await expect(arrow).toBeHidden();
      }
    }
  });

  // Desktop boxes have fixed sizes so the arrows meet them: longer text must not get cut.
  test("no box clips its text", async ({ page }) => {
    await expand(page);
    const clipped = await diagram(page)
      .locator("[data-arch-box]:visible")
      .evaluateAll((els) =>
        els
          .filter(
            (el) =>
              el.scrollHeight > el.clientHeight ||
              el.scrollWidth > el.clientWidth,
          )
          .map((el) => (el as HTMLElement).dataset.archBox),
      );
    expect(clipped).toEqual([]);
  });

  test("stays in place while a stage's details are open", async ({ page }) => {
    await expand(page);
    await node(page, nodes[0].id).click();
    await expect(page.locator(`[data-detail="${nodes[0].id}"]`)).toBeVisible();
    await expect(diagram(page)).toBeVisible();
  });
});

test.describe("hero", () => {
  const MINI = ["claude-code", "hooks", "ci", "ai-review", "evals", "deploy"];
  const hero = (page: Page) => page.locator(".hero");

  test("call to action opens the section and scrolls to it", async ({
    page,
  }) => {
    const cta = hero(page).getByRole("link", {
      name: /under the hood · how this site is built/i,
    });
    await expect(cta).toHaveAttribute("href", "#project");
    await cta.click();
    await expect(body(page)).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Under the hood" }),
    ).toBeInViewport();
  });

  test("a reload after opening starts collapsed again", async ({ page }) => {
    await hero(page)
      .getByRole("link", { name: /under the hood · how this site is built/i })
      .click();
    await expect(body(page)).toBeVisible();
    await page.reload();
    await expect(body(page)).toBeHidden();
    await page.goto("/#project");
    await expect(body(page)).toBeHidden();
  });

  test("mini pipeline follows pipeline.json, planned stages marked", async ({
    page,
  }) => {
    const mini = hero(page).getByRole("link", {
      name: /every change to this site/i,
    });
    const expected = MINI.map((id) => {
      const n = nodes.find((x) => x.id === id);
      if (!n) throw new Error(`no node ${id} in pipeline.json`);
      return n.status === "planned" ? `${n.label} planned` : n.label;
    });
    await expect(mini.getByRole("listitem")).toHaveText(expected);
  });

  test("mini pipeline opens the section", async ({ page }) => {
    const mini = hero(page).getByRole("link", {
      name: /every change to this site/i,
    });
    await expect(mini).toHaveAttribute("href", "#project");
    await mini.click();
    await expect(body(page)).toBeVisible();
  });
});
