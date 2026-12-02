import { type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { NovelFire } from "../NovelFire/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("NovelFire tests", logger);

  suite.test("discovery stops when a page repeats previously seen titles", async () => {
    const scheduleRequest = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode(`
        <div class="novel-item"><a href="/novel/example" title="Example">Example</a></div>
        <ul class="pagination"><li class="page-item active"></li>
        <li class="page-item"><a href="?page=2">Next</a></li></ul>
      `).buffer,
    ];
    try {
      const [section] = await NovelFire.getDiscoverSections();
      const first = await NovelFire.getDiscoverSectionItems(section, undefined);
      expect(first.items).to.have.length(1);
      expect(first.metadata).not.to.equal(undefined);
      const second = await NovelFire.getDiscoverSectionItems(section, first.metadata);
      expect(second.items).to.be.empty;
      expect(second.metadata).to.equal(undefined);
    } finally {
      Application.scheduleRequest = scheduleRequest;
    }
  });

  await suite.run();
}
