import { CloudflareError, ContentRating, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { NovelArchive } from "../NovelArchive/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("NovelArchive tests", logger);
  const scheduleRequest = Application.scheduleRequest;

  for (const status of [403, 200]) {
    suite.test(`keeps native chapters when an optional mirror returns HTTP ${status}`, async () => {
      Application.scheduleRequest = async ({ url }) => {
        const isMirrorList = url.endsWith("/sources/example/chapters");
        const data = isMirrorList
          ? { chapters: [null, { number: 2, title: "Two" }] }
          : url.endsWith("/sources")
            ? { sources: [{ id: "example" }] }
            : { novel: { total_chapters: 1, chapter_names: ["Chapter 1"] } };
        return [
          { url, status: isMirrorList ? status : 200, headers: {}, cookies: [] },
          new TextEncoder().encode(JSON.stringify(data)).buffer,
        ];
      };

      const chapters = await NovelArchive.getChapters({
        mangaId: "book",
        mangaInfo: {
          primaryTitle: "Example",
          thumbnailUrl: "",
          synopsis: "",
          secondaryTitles: [],
          contentRating: ContentRating.EVERYONE,
        },
      });
      expect(chapters.map(({ chapterId }) => chapterId)).to.deep.equal(
        status === 200 ? ["1", "mirror:example:2"] : ["1"],
      );
    });
  }

  for (const [status, text, message] of [
    [503, '{"error":"Unavailable"}', "HTTP 503"],
    [200, "<html>Unexpected page</html>", "invalid JSON"],
  ] as const) {
    suite.test(
      `reports HTTP ${status} (${message}) without prompting for verification`,
      async () => {
        Application.scheduleRequest = async ({ url }) => [
          { url, status, headers: {}, cookies: [] },
          new TextEncoder().encode(text).buffer,
        ];
        const error = await NovelArchive.getSearchResults(
          { title: "Example" },
          undefined,
          undefined,
        ).catch((cause: unknown) => cause);
        expect(error).not.to.be.instanceOf(CloudflareError);
        expect(error).to.be.instanceOf(Error).with.property("message").that.includes(message);
      },
    );
  }

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
