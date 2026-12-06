import { type Chapter, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { MVLEmpyr } from "../MVLEmpyr/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("MVLEmpyr tests", logger);

  suite.test(
    "backs off after rate limiting and reports a persistent chapter-page failure",
    async () => {
      const scheduleRequest = Application.scheduleRequest;
      const sleep = Application.sleep;
      const calls: (string | number)[] = [];
      Application.sleep = async (seconds) => {
        calls.push(seconds);
      };
      Application.scheduleRequest = async ({ url }) => {
        const catalogue = url.includes("/mvl-novels?");
        const secondPage = /[?&]page=2(?:&|$)/.test(url);
        const payload = catalogue ? [{ slug: "book", "novel-code": 123 }] : [];
        if (secondPage) calls.push("page 2");
        return [
          {
            url,
            status: secondPage ? 429 : 200,
            headers: { "x-wp-totalpages": "2", "retry-after": "5" },
            cookies: [],
          },
          new TextEncoder().encode(JSON.stringify(payload)).buffer,
        ];
      };

      try {
        const source = { mangaId: "book" } as Chapter["sourceManga"];
        const error = await MVLEmpyr.getChapters(source).catch((reason: unknown) => reason);
        expect(error).to.have.property("message", "MVLEMPYR: could not load chapter-list page 2");
        expect(calls).to.deep.equal(["page 2", 5, "page 2"]);
      } finally {
        Application.scheduleRequest = scheduleRequest;
        Application.sleep = sleep;
      }
    },
  );

  suite.test("preserves chapter prose on both sides of inline markup", async () => {
    const original = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode('<div id="chapter"><p>Before <span>middle</span> after.</p></div>')
        .buffer,
    ];
    try {
      const chapter = await MVLEmpyr.getChapterDetails({
        chapterId: "123-1",
        sourceManga: { mangaId: "book" } as Chapter["sourceManga"],
        chapNum: 1,
        langCode: "en",
      });
      expect(chapter)
        .to.have.property("html")
        .that.includes("<p>Before <span>middle</span> after.</p>");
    } finally {
      Application.scheduleRequest = original;
    }
  });

  await suite.run();
}
