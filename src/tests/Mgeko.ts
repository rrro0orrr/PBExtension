import { CloudflareError, type TestLogger } from "@paperback/types";
import { expect } from "chai";

import { Mgeko } from "../Mgeko/main.js";
import { TestSuite } from "./suite.js";

export async function runTests(logger: TestLogger) {
  const suite = new TestSuite("Mgeko tests", logger);
  const original = Application.scheduleRequest;

  for (const [status, body, message] of [
    [503, "<h1>Unavailable</h1>", "HTTP 503"],
    [200, "<html>Unexpected page</html>", "invalid JSON"],
    [403, "<title>Just a moment...</title>", undefined],
  ] as const) {
    suite.test(`classifies HTTP ${status} (${message ?? "verification"})`, async () => {
      Application.scheduleRequest = async ({ url }) => [
        { url, status, headers: {}, cookies: [] },
        new TextEncoder().encode(body).buffer,
      ];
      const error = await Mgeko.getSearchResults({ title: "Example" }, undefined, undefined).catch(
        (cause: unknown) => cause,
      );
      if (message) {
        expect(error).not.to.be.instanceOf(CloudflareError);
        expect(error).to.be.instanceOf(Error).with.property("message").that.includes(message);
      } else {
        expect(error).to.be.instanceOf(CloudflareError);
      }
    });
  }

  try {
    await suite.run();
  } finally {
    Application.scheduleRequest = original;
  }
}
