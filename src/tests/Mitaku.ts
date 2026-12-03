import { CloudflareError, type Request, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { Mitaku } from "../Mitaku/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("Mitaku tests", logger);
  const request: Request = { url: "https://mitaku.net/page/1/", method: "GET" };
  const schedulePage = (status: number, headers: Record<string, string> = {}) => {
    Application.scheduleRequest = async () => [
      { url: request.url, status, headers, cookies: [] },
      new TextEncoder().encode("<article id='post-123'></article>").buffer,
    ];
  };

  suite.test("parses a normal response", async () => {
    const scheduleRequest = Application.scheduleRequest;
    schedulePage(200);
    try {
      const page = await Mitaku.fetchCheerio(request);
      expect(page("article").attr("id")).to.equal("post-123");
    } finally {
      Application.scheduleRequest = scheduleRequest;
    }
  });

  for (const [status, headers, errorType, message] of [
    [200, { "Cf-Mitigated": "challenge" }, CloudflareError, "Cloudflare"],
    [403, { "cf-mitigated": "challenge" }, CloudflareError, "Cloudflare"],
    [403, {}, Error, "denied access"],
    [503, {}, Error, "temporarily unavailable"],
  ] as const) {
    suite.test(`handles HTTP ${status} (${message})`, async () => {
      const scheduleRequest = Application.scheduleRequest;
      schedulePage(status, headers);
      try {
        const error = await Mitaku.fetchCheerio(request).catch((cause: unknown) => cause);
        expect(error).to.be.instanceOf(errorType);
        expect(error instanceof CloudflareError).to.equal(errorType === CloudflareError);
        if (errorType === Error) expect(error).to.have.property("message").that.includes(message);
      } finally {
        Application.scheduleRequest = scheduleRequest;
      }
    });
  }

  await suite.run();
}
