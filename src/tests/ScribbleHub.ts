import {
  ContentRating,
  DiscoverSectionType,
  type Response,
  type TestLogger,
} from "@paperback/types";
import { expect } from "chai";

import { ScribbleHub } from "../ScribbleHub/main.js";
import { TestSuite } from "./suite.js";

const makeResponse = (url: string, html: string): [Response, ArrayBuffer] => {
  const body = new TextEncoder().encode(html).buffer;
  return [{ url, status: 200, headers: {}, cookies: [] }, body];
};

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("ScribbleHub tests", logger);
  const scheduleRequest = Application.scheduleRequest;

  suite.test("latest updates open the series instead of an empty chapter", async () => {
    Application.scheduleRequest = async ({ url }) =>
      makeResponse(
        url,
        `<div class="search_main_box">
          <div class="search_title"><a href="/series/123/example/">Example</a></div>
          <div class="search_img"><img src="/cover.jpg"></div>
        </div>`,
      );

    const results = await ScribbleHub.getDiscoverSectionItems(
      {
        id: "latest_updates_section",
        title: "Latest Updates",
        type: DiscoverSectionType.simpleCarousel,
      },
      undefined,
    );

    expect(results.items).to.have.length(1);
    expect(results.items[0]?.type).to.equal("simpleCarouselItem");
    expect(results.items[0]).not.to.have.property("chapterId");
  });

  suite.test("title search follows the next page without repeating the first page", async () => {
    const requests: string[] = [];
    Application.scheduleRequest = async ({ url }) => {
      requests.push(url);
      const second = url.includes("paged=2");
      const id = second ? "234" : "123";
      return makeResponse(
        url,
        `
        <div class="search_main_box">
          <div class="search_title"><a href="/series/${id}/example/">Example</a></div>
          <div class="search_img"><img src="/cover.jpg"></div>
        </div>
        ${second ? "" : '<a class="page-link next" href="?s=Example&amp;post_type=fictionposts&amp;paged=2">Next</a>'}
      `,
      );
    };

    const query = { title: "Example" };
    const first = await ScribbleHub.getSearchResults(query, undefined, undefined);
    const second = await ScribbleHub.getSearchResults(
      query,
      first.metadata as { nextUrl?: string },
      undefined,
    );
    expect(first.items.map((item) => item.mangaId)).to.deep.equal(["123/example"]);
    expect(second.items.map((item) => item.mangaId)).to.deep.equal(["234/example"]);
    expect(requests[1]).to.contain("paged=2");
    expect(second.metadata).to.equal(undefined);
  });

  suite.test("adult genres and tags receive an adult rating", async () => {
    Application.scheduleRequest = async ({ url }) =>
      makeResponse(
        url,
        `<div class="fic_title">Example</div>
         <div class="fic_image"><img src="/cover.jpg"></div>
         <div class="wi_fic_genre"><a class="fic_genre">Adult</a></div>
         <div class="wi_fic_showtags"><a class="stag">Explicit</a></div>`,
      );

    const manga = await ScribbleHub.getMangaDetails("123/example");
    expect(manga.mangaInfo.contentRating).to.equal(ContentRating.ADULT);
  });

  suite.test("mature genres receive a mature rating", async () => {
    Application.scheduleRequest = async ({ url }) =>
      makeResponse(
        url,
        `<div class="fic_title">Example</div>
         <div class="fic_image"><img src="/cover.jpg"></div>
         <div class="wi_fic_genre"><a class="fic_genre">Mature</a></div>`,
      );

    const manga = await ScribbleHub.getMangaDetails("123/example");
    expect(manga.mangaInfo.contentRating).to.equal(ContentRating.MATURE);
  });

  suite.test("reports an outage while paginating chapters", async () => {
    let requests = 0;
    Application.scheduleRequest = async ({ url }) => {
      if (++requests === 1) {
        return makeResponse(
          url,
          '<li class="toc_w"><a class="toc_a" href="/read/example/chapter/1/">One</a></li>',
        );
      }
      return [
        { url, status: 503, headers: {}, cookies: [] },
        new TextEncoder().encode("<h1>Unavailable</h1>").buffer,
      ];
    };
    const sourceManga = {
      mangaId: "123/example",
      mangaInfo: {
        primaryTitle: "Example",
        thumbnailUrl: "",
        synopsis: "",
        secondaryTitles: [],
        contentRating: ContentRating.EVERYONE,
      },
    };

    const error = await ScribbleHub.getChapters(sourceManga).catch((cause: unknown) => cause);
    expect(requests).to.equal(2);
    expect(error).to.be.instanceOf(Error).with.property("message").that.includes("HTTP 503");
  });

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
