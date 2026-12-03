import { CloudflareError, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { MangacloudInterceptor } from "../Mangacloud/interceptors.js";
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
    expect(next.items).to.have.length(0);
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
    expect(next.items).to.have.length(0);
    expect(next.metadata).to.equal(undefined);
  });

  suite.test("reports an HTTP error instead of an empty search", async () => {
    Application.scheduleRequest = async ({ url }) => [
      { url, status: 502, headers: {}, cookies: [] },
      new TextEncoder().encode('{"error":"Bad Gateway"}').buffer,
    ];

    const error = await Mangacloud.getSearchResults(
      { title: "Example" },
      undefined,
      undefined,
    ).catch((cause: unknown) => cause);
    expect(error).to.be.instanceOf(Error).with.property("message").that.includes("HTTP 502");
  });

  suite.test(
    "interceptor preserves API verification and passes ordinary failures through",
    async () => {
      const interceptor = new MangacloudInterceptor("test");
      for (const [host, status, challenged, requiresVerification] of [
        ["api.mangacloud.org", 503, false, false],
        ["api.mangacloud.org", 403, false, false],
        ["api.mangacloud.org", 409, false, true],
        ["mangacloud.org", 409, false, false],
        ["api.mangacloud.org", 200, true, true],
      ] as const) {
        const url = `https://${host}/comic/library`;
        const headers: Record<string, string> = challenged ? { "Cf-Mitigated": "challenge" } : {};
        const body = new TextEncoder().encode('{"error":"Unavailable"}').buffer;
        const result = await interceptor
          .interceptResponse({ url, method: "GET" }, { url, status, headers, cookies: [] }, body)
          .catch((cause: unknown) => cause);
        if (requiresVerification) {
          expect(result).to.be.instanceOf(CloudflareError);
        } else {
          expect(result).to.equal(body);
        }
      }
    },
  );

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
