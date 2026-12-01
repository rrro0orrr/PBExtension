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

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
