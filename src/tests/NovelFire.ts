import { ContentRating, DiscoverSectionType, type TestLogger } from "@paperback/types";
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
      expect(second.items).to.have.length(0);
      expect(second.metadata).to.equal(undefined);
    } finally {
      Application.scheduleRequest = scheduleRequest;
    }
  });

  suite.test("recent updates without chapter links open the novel", async () => {
    const scheduleRequest = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode(`
        <div class="novel-item"><a href="/novel/example" title="Example">Example</a>
        <span class="novel-stats">123 chapters</span></div>
      `).buffer,
    ];
    try {
      const section = (await NovelFire.getDiscoverSections()).find(
        ({ id }) => id === "updated_section",
      );
      if (!section) throw new Error("Missing Recently Updated section");
      expect(section.type).to.equal(DiscoverSectionType.simpleCarousel);
      const result = await NovelFire.getDiscoverSectionItems(section, undefined);
      expect(result.items[0]).to.include({
        type: "simpleCarouselItem",
        mangaId: "example",
        subtitle: "123 chapters",
      });
      expect(result.items[0]).not.to.have.property("chapterId");
    } finally {
      Application.scheduleRequest = scheduleRequest;
    }
  });

  suite.test("reports upstream HTTP failure in title search", async () => {
    const original = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 502, headers: {}, cookies: [] },
      new TextEncoder().encode('{"error":"Bad gateway"}').buffer,
    ];
    try {
      const error = await NovelFire.getSearchResults(
        { title: "Example" },
        undefined,
        undefined,
      ).catch((cause: unknown) => cause);
      expect(error).to.be.instanceOf(Error).with.property("message").that.includes("HTTP 502");
    } finally {
      Application.scheduleRequest = original;
    }
  });

  suite.test("returns XHTML with intact text and self-closing chapter tags", async () => {
    const original = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode(`
        <div id="content">
          <p>Before<br>After <img alt="3 > 2" src="/chapter-art.jpg"> End.</p>
        </div>
      `).buffer,
    ];
    try {
      const details = await NovelFire.getChapterDetails({
        chapterId: "example/chapter-1",
        title: "One & Two",
        sourceManga: {
          mangaId: "example",
          mangaInfo: {
            primaryTitle: "Example",
            thumbnailUrl: "",
            synopsis: "",
            secondaryTitles: [],
            contentRating: ContentRating.EVERYONE,
          },
        },
        chapNum: 1,
        volume: 0,
        langCode: "en",
        version: "1",
      });

      if (details.type !== "html") throw new Error("Expected an HTML chapter");
      expect(details.html).to.include("<h2>One &amp; Two</h2>");
      expect(details.html).to.include(
        '<p>Before<br/>After <img alt="3 &gt; 2" src="/chapter-art.jpg"/> End.</p>',
      );
    } finally {
      Application.scheduleRequest = original;
    }
  });

  await suite.run();
}
