import { type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { Mangacloud } from "../Mangacloud/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("Mangacloud tests", logger);
  const scheduleRequest = Application.scheduleRequest;
  const manga = { id: "series-1", title: "Example" };

  Application.scheduleRequest = async ({ url }) => {
    const list = url.endsWith("/comic-updates")
      ? { list: [{ ...manga, chapters: [{ id: "chapter-7", number: 7 }] }] }
      : [manga];
    return [
      { url, status: 200, headers: {}, cookies: [] },
      new TextEncoder().encode(JSON.stringify({ data: list })).buffer,
    ];
  };

  suite.test("search stops when the server repeats a page", async () => {
    const query = { title: "Example" };
    const first = await Mangacloud.getSearchResults(query, undefined, undefined);
    expect(first.items[0]?.mangaId).to.equal(manga.id);
    const next = await Mangacloud.getSearchResults(query, first.metadata, undefined);
    expect(next.items).to.be.empty;
    expect(next.metadata).to.equal(undefined);
  });

  suite.test("updates open the chapter and stop on a duplicate-only page", async () => {
    const section = (await Mangacloud.getDiscoverSections()).find(
      ({ id }) => id === "updated_section",
    );
    if (!section) throw new Error("Missing updates section");
    const first = await Mangacloud.getDiscoverSectionItems(section, undefined);
    expect(first.items[0]).to.include({ chapterId: "chapter-7", subtitle: "7" });
    const next = await Mangacloud.getDiscoverSectionItems(section, first.metadata);
    expect(next.items).to.be.empty;
    expect(next.metadata).to.equal(undefined);
  });

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
