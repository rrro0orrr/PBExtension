import { CloudflareError, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { Ososedki } from "../Ososedki/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("Ososedki tests", logger);
  const scheduleRequest = Application.scheduleRequest;

  Application.scheduleRequest = async ({ url }) => [
    { url, status: 200, headers: {}, cookies: [] },
    new TextEncoder().encode(`
      <div id="gallery"><article class="gallery-item">
        <a class="gallery-link" href="/photos/123-example"></a>
        <img class="gallery-img" src="/cover.jpg"><h3>Example</h3>
      </article></div>`).buffer,
  ];

  suite.test("search stops when the last page repeats the same gallery", async () => {
    const query = { title: "Example" };
    const first = await Ososedki.getSearchResults(query, undefined);
    expect(first.items).to.have.length(1);
    const next = await Ososedki.getSearchResults(query, first.metadata as { page: number });
    expect(next.items).to.have.length(0);
    expect(next.metadata).to.equal(undefined);
  });

  suite.test("distinguishes a verification response from an outage", async () => {
    for (const status of [200, 503]) {
      const headers: Record<string, string> = status === 200 ? { "Cf-Mitigated": "challenge" } : {};
      Application.scheduleRequest = async ({ url }) => [
        {
          url,
          status,
          headers,
          cookies: [],
        },
        new TextEncoder().encode("<h1>Unavailable</h1>").buffer,
      ];
      const error = await Ososedki.getSearchResults({ title: "Example" }, undefined).catch(
        (cause: unknown) => cause,
      );
      expect(error).to.be.instanceOf(Error);
      expect(error instanceof CloudflareError).to.equal(status === 200);
    }
  });

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = scheduleRequest;
  }
}
