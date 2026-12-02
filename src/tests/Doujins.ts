import { type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { Doujins } from "../Doujins/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("Doujins tests", logger);
  const scheduleRequest = Application.scheduleRequest;
  const urls: string[] = [];

  Application.scheduleRequest = async ({ url }) => {
    urls.push(url);
    const secondPage = url.includes("page=2");
    return [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode(`
        <div><div class="thumbnail-doujin">
          <a class="gallery-visited-from-favorites" href="/example">
            <div class="title"><span class="text">Example</span></div>
          </a>
        </div></div>
        <ul class="pagination"><li class="page-item ${secondPage ? "disabled" : ""}"></li></ul>
      `).buffer,
    ];
  };

  suite.test("period search keeps the period on page two and stops at the end", async () => {
    const query = { title: "", metadata: { period: "/top/month" } };
    const first = await Doujins.getSearchResults(query, undefined);
    expect(first.items).to.have.length(1);
    const second = await Doujins.getSearchResults(query, first.metadata);
    expect(urls[1]).to.match(/\/top\/month\?page=2$/);
    expect(second.metadata).to.equal(undefined);
  });

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
