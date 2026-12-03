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

  suite.test("latest updates skip invalid folders and keep the original UTC window", async () => {
    const urls: string[] = [];
    Application.scheduleRequest = async ({ url }) => {
      urls.push(url);
      return [
        { url, status: 200, headers: {}, cookies: [] },
        new TextEncoder().encode(
          JSON.stringify({
            folders: [null, { link: "/example", name: "Example", thumbnail2: "/cover.jpg" }],
          }),
        ).buffer,
      ];
    };

    const section = (await Doujins.getDiscoverSections()).find(({ id }) => id === "latest");
    if (!section) throw new Error("Missing latest section");
    const metadata = { page: 1, latestEndMs: Date.UTC(2025, 0, 2) };
    const first = await Doujins.getDiscoverSectionItems(section, metadata);
    expect(first.items.map((item) => ("mangaId" in item ? item.mangaId : undefined))).to.deep.equal(
      ["example"],
    );
    await Doujins.getDiscoverSectionItems(section, first.metadata);
    expect(urls[0]).to.include(`end=${metadata.latestEndMs / 1000}`);
    expect(urls[1]?.match(/end=(\d+)/)?.[1]).to.equal(urls[0]?.match(/start=(\d+)/)?.[1]);
  });

  suite.test("reports upstream HTTP failure in title search", async () => {
    const original = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 502, headers: {}, cookies: [] },
      new TextEncoder().encode('{"error":"Bad gateway"}').buffer,
    ];
    try {
      const error = await Doujins.getSearchResults({ title: "Example" }, undefined).catch(
        (cause: unknown) => cause,
      );
      expect(error).to.be.instanceOf(Error).with.property("message").that.includes("HTTP 502");
    } finally {
      Application.scheduleRequest = original;
    }
  });

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
