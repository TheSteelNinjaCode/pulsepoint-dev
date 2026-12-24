import { afterEach, describe, expect, it, vi } from "vitest";

import { RpcClient } from "../RpcClient.js";

/**
 * Which cookie the token is read from. A server on HTTPS sets the host-bound
 * `__Host-pp_csrf`; a plain-HTTP development server sets a port-scoped name.
 * The test page is plain HTTP, so its own names come first: a `__Host-` cookie
 * on the same host belongs to another app.
 */
describe("the CSRF cookie the client reads", () => {
  const clear = () => {
    for (const name of ["__Host-pp_csrf", "pp_csrf", `pp_csrf_${window.location.port}`]) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
    }
  };
  afterEach(clear);

  const token = () =>
    (new RpcClient(vi.fn()) as unknown as { getCsrfToken(): string }).getCsrfToken();

  it("prefers its own plain-HTTP cookie over a host-bound one", () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "other=1; pp_csrf=plain; __Host-pp_csrf=bound",
    );
    expect(token()).toBe("plain");
    vi.restoreAllMocks();
  });

  it("reads the host-bound cookie when it is the only one", () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue("other=1; __Host-pp_csrf=bound");
    expect(token()).toBe("bound");
    vi.restoreAllMocks();
  });

  it("falls back to the plain name a development server sets", () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue("other=1; pp_csrf=plain");
    expect(token()).toBe("plain");
    vi.restoreAllMocks();
  });

  it("reads nothing when no token cookie is set", () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue("other=1");
    expect(token()).toBe("");
    vi.restoreAllMocks();
  });
});
