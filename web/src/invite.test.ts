import { expect, test } from "vitest";
import { inviteToken } from "./api";

test("invite route parses token from hash", () => {
  expect(inviteToken("#/invite/abc-_123")).toBe("abc-_123");
  expect(inviteToken("#/invite/")).toBeNull();
  expect(inviteToken("")).toBeNull();
  expect(inviteToken("#/other/abc")).toBeNull();
});
