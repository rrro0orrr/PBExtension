/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Inkdex */

import {
  BasicRateLimiter,
  CloudflareError,
  CookieStorageInterceptor,
  DiscoverSectionType,
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  type Cookie,
  type DiscoverSection,
  type DiscoverSectionItem,
  type ExtensionImpl,
  type PagedResults,
  type Request,
  type Response,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
  type Tag,
  type UpdateManager,
} from "@paperback/types";
import type * as cheerio from "cheerio";

import { NovelCoolAdvancedSearchForm } from "./forms";
import {
  CATEGORY_PATHS,
  DOMAIN,
  PAGE_SIZE,
  SECTIONS,
  SORT_OPTIONS,
  STATE_KEYS,
  type BrowseOrder,
  type BrowseResponse,
  type ContentType,
  type ListingItem,
  type PageMetadata,
  type SearchMetadata,
  type SearchOptions,
} from "./models";
import {
  fetchBookChapters,
  fetchBookInfo,
  fetchBookSearch,
  fetchBrowse,
  fetchCategoryPage,
  fetchChapterInfo,
  fetchUrlPage,
  NovelCoolInterceptor,
} from "./network";
import {
  bookIdToUrl,
  hasNextPage,
  parseApiListings,
  parseBookId,
  parseChapterDetails,
  parseChapters,
  parseFeatured,
  parseListings,
  parseMangaDetails,
  parseSearchOptions,
  toFeaturedItem,
  toGenreId,
  toSearchResultItem,
  toSimpleItem,
  toUpdatedItem,
} from "./parsers";
import type NovelCoolConfig from "./pbconfig";

const browseOrderForSort = (sortId?: string): BrowseOrder => {
  switch (sortId) {
    case "popular":
      return "hot";
    case "newest":
      return "new_book";
    default:
      return "latest";
  }
};

class NovelCoolExtension implements ExtensionImpl<typeof NovelCoolConfig> {
  private rateLimiter = new BasicRateLimiter("rateLimiter", {
    numberOfRequests: 1,
    bufferInterval: 1,
    ignoreImages: true,
  });
  private cookieStorageInterceptor = new CookieStorageInterceptor({ storage: "stateManager" });
  private interceptor = new NovelCoolInterceptor("main");
  private searchOptionsPromise?: Promise<SearchOptions>;

  async initialise(): Promise<void> {
    this.rateLimiter.registerInterceptor();
    this.cookieStorageInterceptor.registerInterceptor();
    this.interceptor.registerInterceptor();
    Application.setRedirectHandler(
      Application.Selector(this as NovelCoolExtension, "handleRedirect"),
    );
    if (Application.getState(STATE_KEYS.RELATIVE_DATE_ANCHOR) == null) {
      Application.setState(Date.now(), STATE_KEYS.RELATIVE_DATE_ANCHOR);
    }
  }

  async handleRedirect(request: Request, response: Response): Promise<Request | undefined> {
    return this.interceptor.prepareRedirect(request, response);
  }

  // `unknown`: @paperback/types alpha.91 declares this parameter with the DOM
  // Request type (missing import in CloudflareBypassRequestProviding.d.ts).
  async cloudflareBypassCompleted(
    _request: unknown,
    cookies: Cookie[],
    _localStorage: Record<string, string>,
  ): Promise<void> {
    for (const cookie of cookies) {
      if (cookie.expires && cookie.expires.getTime() <= Date.now()) continue;
      this.cookieStorageInterceptor.setCookie(cookie);
    }
    this.searchOptionsPromise = undefined;
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      { id: SECTIONS.FEATURED, title: "Featured", type: DiscoverSectionType.featured },
      { id: SECTIONS.LATEST, title: "Latest", type: DiscoverSectionType.simpleCarousel },
      { id: SECTIONS.POPULAR, title: "Popular", type: DiscoverSectionType.simpleCarousel },
      { id: SECTIONS.COMPLETED, title: "Completed", type: DiscoverSectionType.simpleCarousel },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: PageMetadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    switch (section.id) {
      case SECTIONS.FEATURED:
        return this.getFeaturedSection();
      case SECTIONS.LATEST:
        // The app API's latest feed has stalled, so the site's own feed is read. Its cards carry
        // no chapter links, so they open the title rather than a chapter.
        return this.getHtmlSection(
          (page) => fetchCategoryPage(CATEGORY_PATHS.LATEST, page),
          metadata,
          toUpdatedItem,
        );
      case SECTIONS.POPULAR:
        return this.getApiSection("hot", metadata, toSimpleItem);
      case SECTIONS.COMPLETED:
        return this.getHtmlSection(
          (page) => fetchCategoryPage(CATEGORY_PATHS.COMPLETED, page),
          metadata,
        );
      default:
        return { items: [] };
    }
  }

  private async getFeaturedSection(): Promise<PagedResults<DiscoverSectionItem>> {
    return {
      items: parseFeatured(await fetchUrlPage(DOMAIN))
        .filter((item) => item.imageUrl.length > 0)
        .map(toFeaturedItem),
    };
  }

  private async getApiSection(
    order: BrowseOrder,
    metadata: PageMetadata | undefined,
    mapper: (item: ReturnType<typeof parseApiListings>[number]) => DiscoverSectionItem,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const result = await this.getCombinedListings(metadata, (type, page) =>
      fetchBrowse(order, type, page),
    );
    return { ...result, items: result.items.map(mapper) };
  }

  private async getHtmlSection(
    fetchPage: (page: number) => Promise<cheerio.CheerioAPI>,
    metadata: PageMetadata | undefined,
    toItem: (item: ListingItem) => DiscoverSectionItem = toSimpleItem,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const page = metadata?.page ?? 1;
    const document = await fetchPage(page);
    return {
      items: parseListings(document)
        .filter((item) => item.imageUrl.length > 0)
        .map(toItem),
      metadata: hasNextPage(document) ? { page: page + 1 } : undefined,
    };
  }

  private async getCombinedListings(
    metadata: PageMetadata | undefined,
    fetchPage: (type: ContentType, page: number) => Promise<BrowseResponse>,
  ): Promise<PagedResults<ListingItem>> {
    const page = metadata?.page ?? 1;
    const streams = {
      novel: metadata?.novelPage ?? page,
      manga: metadata?.mangaPage ?? page,
    };
    const types = ["novel", "manga"] as const;
    const results = await Promise.allSettled(
      types.map(async (type) => (streams[type] ? fetchPage(type, streams[type]) : undefined)),
    );
    const items: ListingItem[] = [];
    const displayedIds = new Set(metadata?.displayedIds);
    const next: PageMetadata = { page: page + 1, novelPage: 0, mangaPage: 0 };
    let successfulStreams = 0;
    let firstError: unknown;

    for (const [index, result] of results.entries()) {
      const type = types[index];
      if (result.status === "rejected") {
        if (result.reason instanceof CloudflareError || firstError === undefined) {
          firstError = result.reason;
        }
        next[type === "novel" ? "novelPage" : "mangaPage"] = streams[type];
        const idsKey = type === "novel" ? "novelIds" : "mangaIds";
        next[idsKey] = metadata?.[idsKey];
        continue;
      }
      if (!result.value) continue;
      successfulStreams++;
      const books = Array.isArray(result.value.list) ? result.value.list : [];
      const idsKey = type === "novel" ? "novelIds" : "mangaIds";
      const visited = new Set(metadata?.[idsKey]);
      let discovered = 0;
      for (const item of parseApiListings(books)) {
        if (!visited.has(item.mangaId)) {
          visited.add(item.mangaId);
          discovered++;
        }
        if (!item.imageUrl || displayedIds.has(item.mangaId)) continue;
        displayedIds.add(item.mangaId);
        items.push(item);
      }
      if (books.length >= PAGE_SIZE && discovered > 0) {
        next[type === "novel" ? "novelPage" : "mangaPage"] = streams[type] + 1;
        next[idsKey] = [...visited];
      }
    }
    if (
      (!successfulStreams || (!items.length && firstError instanceof CloudflareError)) &&
      firstError !== undefined
    ) {
      throw firstError;
    }
    return {
      items,
      metadata:
        next.novelPage || next.mangaPage ? { ...next, displayedIds: [...displayedIds] } : undefined,
    };
  }

  // Details still load when the genre list cannot be read; their tags then keep their names.
  private async getGenreOptions(): Promise<Tag[]> {
    try {
      return (await this.getSearchOptions()).genres;
    } catch (error) {
      if (error instanceof CloudflareError) throw error;
      return [];
    }
  }

  private getSearchOptions(): Promise<SearchOptions> {
    const pending = (this.searchOptionsPromise ??= fetchUrlPage("/category/")
      .then(parseSearchOptions)
      .catch((error: unknown) => {
        if (this.searchOptionsPromise === pending) this.searchOptionsPromise = undefined;
        throw error;
      }));
    return pending;
  }

  async getSortingOptions(_query: SearchQuery<SearchMetadata>): Promise<SortingOption[]> {
    return SORT_OPTIONS;
  }

  async getAdvancedSearchForm(query: SearchQuery<SearchMetadata>): Promise<AdvancedSearchForm> {
    return new NovelCoolAdvancedSearchForm(query, await this.getSearchOptions());
  }

  async getSearchResults(
    query: SearchQuery<SearchMetadata>,
    metadata: PageMetadata | undefined,
    sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const pasted = await this.resolveUrlQuery(query.title ?? "");
    if (pasted) return pasted;

    const page = metadata?.page ?? 1;
    const searchMetadata = query.metadata ?? {};
    const title = (query.title ?? "").trim();

    if (title) {
      const result = await this.getCombinedListings(metadata, (type, streamPage) =>
        fetchBookSearch(title, type, streamPage),
      );
      return { ...result, items: result.items.map(toSearchResultItem) };
    }

    // The site's search form ignores its filters, so they browse the category directory instead,
    // one page of it at a time. A genre saved from an older version by name is matched to its page.
    const genre = searchMetadata.genre?.[0];
    const category = genre
      ? (toGenreId(genre, await this.getGenreOptions()) ?? genre)
      : (searchMetadata.status?.[0] ?? searchMetadata.year?.[0] ?? searchMetadata.letter?.[0]);

    if (!category && sortingOption?.id !== "rating") {
      const order = browseOrderForSort(sortingOption?.id);
      const result = await this.getCombinedListings(metadata, (type, streamPage) =>
        fetchBrowse(order, type, streamPage),
      );
      return { ...result, items: result.items.map(toSearchResultItem) };
    }

    const document = await fetchCategoryPage(
      category ? `/category/${category}.html` : CATEGORY_PATHS.RATING,
      page,
    );
    return {
      items: parseListings(document)
        .filter((item) => item.imageUrl.length > 0)
        .map(toSearchResultItem),
      metadata: hasNextPage(document) ? { page: page + 1 } : undefined,
    };
  }

  private async resolveUrlQuery(
    query: string,
  ): Promise<PagedResults<SearchResultItem> | undefined> {
    const url = query
      .trim()
      .match(/^https?:\/\/(?:(?:www|en)\.)?novelcool\.com(\/novel\/[^?#]+\.html)\/?$/i)?.[0];
    if (!url) return undefined;
    try {
      const mangaId = parseBookId(await fetchUrlPage(url));
      const book = (await fetchBookInfo(mangaId)).info;
      if (!book) return undefined;
      const manga = parseMangaDetails(book, mangaId);
      return {
        items: [
          {
            mangaId,
            title: manga.mangaInfo.primaryTitle,
            imageUrl: manga.mangaInfo.thumbnailUrl,
            contentRating: manga.mangaInfo.contentRating,
          },
        ],
      };
    } catch (error: unknown) {
      if (error instanceof CloudflareError) throw error;
      return undefined;
    }
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const [response, genreOptions] = await Promise.all([
      this.resolveBookId(mangaId).then(fetchBookInfo),
      this.getGenreOptions(),
    ]);
    if (!response.info) throw new Error(`NovelCool returned no details for book ${mangaId}.`);
    return parseMangaDetails(response.info, mangaId, genreOptions);
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const bookId = await this.resolveBookId(sourceManga.mangaId);
    return parseChapters((await fetchBookChapters(bookId)).list ?? [], sourceManga);
  }

  async processTitlesForUpdates(updateManager: UpdateManager): Promise<void> {
    const [first] = updateManager.getQueuedItems();
    if (!first) return;
    try {
      await fetchBookChapters(await this.resolveBookId(first.mangaId));
    } catch (error) {
      if (error instanceof CloudflareError) throw error;
    }
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const info = (await fetchChapterInfo(chapter.chapterId)).info;
    if (!info) throw new Error(`NovelCool returned no content for chapter ${chapter.chapterId}.`);
    return parseChapterDetails(info, chapter);
  }

  private async resolveBookId(mangaId: string): Promise<string> {
    if (/^\d+$/.test(mangaId)) return mangaId;
    const url = bookIdToUrl(mangaId);
    if (!url) throw new Error(`NovelCool returned an unsupported book id: ${mangaId}.`);
    return parseBookId(await fetchUrlPage(url));
  }
}

export const NovelCool = new NovelCoolExtension();
