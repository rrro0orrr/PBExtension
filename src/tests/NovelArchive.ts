import { ContentRating, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { NovelArchive } from "../NovelArchive/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("NovelArchive tests", logger);
  const scheduleRequest = Application.scheduleRequest;

  suite.test("keeps native chapters when an optional mirror rejects its list", async () => {
    Application.scheduleRequest = async ({ url }) => {
      const isMirrorList = url.endsWith("/sources/example/chapters");
      const data = url.endsWith("/sources")
        ? { sources: [{ id: "example" }] }
        : { novel: { total_chapters: 1, chapter_names: ["Chapter 1"] } };
      return [
        { url, status: isMirrorList ? 403 : 200, headers: {}, cookies: [] },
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
    expect(chapters.map(({ chapterId }) => chapterId)).to.deep.equal(["1"]);
  });

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
