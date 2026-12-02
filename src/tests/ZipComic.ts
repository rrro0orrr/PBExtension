import { type Chapter, type TestLogger } from "@paperback/types";
import { expect } from "chai";
import { load } from "cheerio";

import { ZipComicExtension } from "../ZipComic/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("ZipComic tests", logger);

  suite.test("an empty chapter reports a reader error", async () => {
    const extension = new ZipComicExtension();
    extension.fetchCheerio = async () => load("<html><body></body></html>");
    const chapter = {
      chapterId: "chapter-1",
      sourceManga: { mangaId: "example" },
      chapNum: 1,
    } as Chapter;
    const result = await extension.getChapterDetails(chapter).catch((error: unknown) => error);
    expect(result).to.be.instanceOf(Error);
    expect(result).to.have.property("message", "ZipComic: no pages found for chapter-1");
  });

  await suite.run();
}
