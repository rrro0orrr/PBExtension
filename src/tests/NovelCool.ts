import { type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { NovelCool } from "../NovelCool/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("NovelCool tests", logger);
  const scheduleRequest = Application.scheduleRequest;

  suite.test("retries advanced search options after a failed request", async () => {
    let requests = 0;
    Application.scheduleRequest = async ({ url }) => {
      requests++;
      if (requests === 1) throw new Error("temporary failure");
      const body = new TextEncoder().encode("<html></html>").buffer;
      return [{ url, status: 200, headers: {}, cookies: [] }, body];
    };

    const query = { title: "" };
    const error = await NovelCool.getAdvancedSearchForm(query).catch((error: Error) => error);
    expect(error).to.have.property("message", "temporary failure");
    expect(await NovelCool.getAdvancedSearchForm(query)).to.have.property("getSections");
    await NovelCool.getAdvancedSearchForm(query);
    expect(requests).to.equal(2);
  });

  suite.test("keeps manga results and resumes only the novel search that failed", async () => {
    const calls: string[] = [];
    Application.scheduleRequest = async ({ url, body }) => {
      const novel = typeof body === "string" && body.includes("lc_type=novel");
      calls.push(novel ? "novel" : "manga");
      const status = novel && calls.length === 1 ? 500 : 200;
      const id = novel ? "101" : "202";
      const response = {
        error_code: "success",
        list: [{ id, name: "Example", cover: "/cover.jpg" }],
      };
      return [
        { url, status, headers: {}, cookies: [] },
        new TextEncoder().encode(JSON.stringify(response)).buffer,
      ];
    };

    const query = { title: "Example" };
    const first = await NovelCool.getSearchResults(query, undefined);
    expect(first.items.map((item) => item.mangaId)).to.deep.equal(["202"]);
    const second = await NovelCool.getSearchResults(query, first.metadata as { page: number });
    expect(second.items.map((item) => item.mangaId)).to.deep.equal(["101"]);
    expect(second.metadata).to.equal(undefined);
    expect(calls).to.deep.equal(["novel", "manga", "novel"]);
  });

  suite.test("repeated full search pages stop", async () => {
    Application.scheduleRequest = async ({ url, body }) => {
      const kind = typeof body === "string" && body.includes("lc_type=novel") ? "novel" : "manga";
      const list = Array.from({ length: 20 }, (_, i) => ({
        id: kind + i,
        name: kind + i,
        cover: "/cover.jpg",
      }));
      return [
        { url, status: 200, headers: {}, cookies: [] },
        new TextEncoder().encode(JSON.stringify({ error_code: "success", list })).buffer,
      ];
    };
    const query = { title: "Example" };
    const first = await NovelCool.getSearchResults(query, undefined);
    const second = await NovelCool.getSearchResults(query, first.metadata as { page: number });
    expect(second.items).to.have.length(0);
    expect(second.metadata).to.equal(undefined);
  });

  suite.test("keeps healthy results when the other stream contains invalid data", async () => {
    for (const invalid of [[null, { name: "No ID" }], { not: "an array" }]) {
      Application.scheduleRequest = async ({ url, body }) => [
        { url, status: 200, headers: {}, cookies: [] },
        new TextEncoder().encode(
          JSON.stringify({
            error_code: "success",
            list:
              typeof body === "string" && body.includes("lc_type=novel")
                ? [{ id: "101", name: "Example", cover: "/cover.jpg" }]
                : invalid,
          }),
        ).buffer,
      ];
      const result = await NovelCool.getSearchResults({ title: "Example" }, undefined);
      expect(result.items.map((item) => item.mangaId)).to.deep.equal(["101"]);
    }
  });

  suite.test("deduplicates displayed books across streams and pages", async () => {
    Application.scheduleRequest = async ({ url, body }) => {
      const novel = typeof body === "string" && body.includes("lc_type=novel");
      const second = typeof body === "string" && body.includes("page=2");
      const book = (id: string) => ({ id, name: id, cover: "/cover.jpg" });
      const list = second
        ? novel
          ? []
          : [book("novel-0"), book("new-manga")]
        : Array.from({ length: 20 }, (_, i) => book((novel ? "novel-" : "manga-") + i));
      return [
        { url, status: 200, headers: {}, cookies: [] },
        new TextEncoder().encode(JSON.stringify({ error_code: "success", list })).buffer,
      ];
    };
    const query = { title: "Example" };
    const first = await NovelCool.getSearchResults(query, undefined);
    expect(first.items).to.have.length(40);
    const second = await NovelCool.getSearchResults(query, first.metadata as { page: number });
    expect(second.items.map(({ mangaId }) => mangaId)).to.deep.equal(["new-manga"]);
  });

  suite.test("shows a repeated book once a cover becomes available", async () => {
    Application.scheduleRequest = async ({ url, body }) => {
      const novel = typeof body === "string" && body.includes("lc_type=novel");
      const second = typeof body === "string" && body.includes("page=2");
      const list = novel
        ? Array.from({ length: 20 }, (_, i) => ({
            id: String(second && i > 0 ? i + 20 : i),
            name: "Example " + i,
            cover: i > 0 || second ? "/cover.jpg" : undefined,
          }))
        : [];
      return [
        { url, status: 200, headers: {}, cookies: [] },
        new TextEncoder().encode(JSON.stringify({ error_code: "success", list })).buffer,
      ];
    };

    const query = { title: "Example" };
    const first = await NovelCool.getSearchResults(query, undefined);
    expect(first.items).to.have.length(19);
    const second = await NovelCool.getSearchResults(query, first.metadata as { page: number });
    expect(second.items.map(({ mangaId }) => mangaId)).to.include("0");
  });

  suite.test("prefers prose for novels and preserves image chapter fallbacks", async () => {
    for (const [contentType, content, returnsHtml] of [
      ["novel", "Chapter prose.", true],
      ["novel", "", false],
      ["comic", "Chapter prose.", false],
    ] as const) {
      Application.scheduleRequest = async ({ url }) => [
        { url, status: 200, headers: {}, cookies: [] },
        new TextEncoder().encode(
          JSON.stringify({
            error_code: "success",
            info: { title: "Chapter 1", content, pic_list: [{ pic_path: "/art.jpg" }] },
          }),
        ).buffer,
      ];
      const chapter = await NovelCool.getChapterDetails({
        chapterId: "1",
        sourceManga: { mangaId: "book", mangaInfo: { contentType } } as Parameters<
          typeof NovelCool.getChapters
        >[0],
        chapNum: 1,
        langCode: "en",
      });
      if (returnsHtml) {
        expect(chapter).to.have.property("html").that.includes("<p>Chapter prose.</p>");
      } else {
        expect(chapter).to.have.property("pages").that.deep.equals([
          "https://www.novelcool.com/art.jpg",
        ]);
      }
    }
  });

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
