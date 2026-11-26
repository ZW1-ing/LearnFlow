import { afterEach, expect, test, vi } from "vitest";

import { api, knowledgeApi, setApiAccount } from "../src/api";

afterEach(() => {
  if (typeof setApiAccount === "function") setApiAccount(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

for (const [name, request] of [
  ["JSON requests", () => api.getRun("old-run")],
  ["multipart uploads", () => knowledgeApi.uploadAsset("old-folder", new File(["text"], "notes.txt"), {})],
  ["empty-response deletes", () => knowledgeApi.deleteAsset("old-asset")],
] as const) {
  test(`a late unauthorized response from ${name} cannot end the next account's session`, async () => {
    expect(setApiAccount).toBeTypeOf("function");
    let resolveResponse: (value: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    })));
    const unauthorized = vi.fn();
    window.addEventListener("learnflow:unauthorized", unauthorized);
    try {
      setApiAccount("account-a");
      const result = request();
      const rejected = expect(result).rejects.toThrow("authentication_required");
      setApiAccount("account-b");
      resolveResponse(new Response(JSON.stringify({ detail: "authentication_required" }), { status: 401 }));

      await rejected;
      expect(unauthorized).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("learnflow:unauthorized", unauthorized);
    }
  });
}

test("an unauthorized response from the current account still expires its session", async () => {
  expect(setApiAccount).toBeTypeOf("function");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ detail: "authentication_required" }), { status: 401 }),
  ));
  const unauthorized = vi.fn();
  window.addEventListener("learnflow:unauthorized", unauthorized);
  try {
    setApiAccount("current-account");
    await expect(api.getRun("current-run")).rejects.toThrow("authentication_required");
    expect(unauthorized).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("learnflow:unauthorized", unauthorized);
  }
});
