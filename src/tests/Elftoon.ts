import { type Chapter, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { ElftoonExtension } from "../Elftoon/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("Elftoon tests", logger);

  suite.test("an empty chapter reports a reader error", async () => {
    const extension = new ElftoonExtension();
    const scheduleRequest = Application.scheduleRequest;
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode("<html><body></body></html>").buffer,
    ];
    const chapter = {
      chapterId: "chapter-1",
      sourceManga: { mangaId: "example" },
      chapNum: 1,
    } as Chapter;
    try {
      const result = await extension.getChapterDetails(chapter).catch((error: unknown) => error);
      expect(result).to.be.instanceOf(Error);
      expect(result).to.have.property("message", "Elftoon: no pages found for chapter-1");
    } finally {
      Application.scheduleRequest = scheduleRequest;
    }
  });

  await suite.run();
}
