import { type Chapter, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { Lnori } from "../Lnori/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("LNORI tests", logger);

  suite.test("preserves quoted image attributes in volume XHTML", async () => {
    const original = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode(
        '<article class="content-body"><p>Before<img alt="3 > 2" src="/art.jpg">After</p></article>',
      ).buffer,
    ];
    try {
      const chapter = await Lnori.getChapterDetails({
        chapterId: "1/book",
        sourceManga: { mangaId: "1/series" } as Chapter["sourceManga"],
        chapNum: 1,
        langCode: "en",
      });
      expect(chapter)
        .to.have.property("html")
        .that.includes('<p>Before<img alt="3 &gt; 2" src="/art.jpg"/>After</p>');
    } finally {
      Application.scheduleRequest = original;
    }
  });

  await suite.run();
}
