import { describe, expect, it } from "vitest";
import { stayOnList } from "@/lib/list-url";

describe("staying on a searched list after an edit or delete", () => {
  it("keeps the search, filters and sort and replaces the notice", () => {
    expect(
      stayOnList("/units?saved=updated", {
        pathname: "/units",
        search: "?q=strip&sort=name&dir=desc&page=2&deleted=1",
      }),
    ).toBe("/units?q=strip&sort=name&dir=desc&page=2&saved=updated");
    expect(
      stayOnList("/units?saved=updated", { pathname: "/units", search: "?saved=created" }),
    ).toBe("/units?saved=updated");
    expect(stayOnList("/units?saved=updated", { pathname: "/units", search: "" })).toBe(
      "/units?saved=updated",
    );
  });

  it("restarts at page 1 after a delete", () => {
    expect(
      stayOnList(
        "/units?deleted=1",
        { pathname: "/units", search: "?q=strip&page=3" },
        { dropPage: true },
      ),
    ).toBe("/units?q=strip&deleted=1");
  });

  it("leaves a target on another page alone", () => {
    expect(
      stayOnList("/purchases?deleted=1", { pathname: "/purchases/abc", search: "?saved=created" }),
    ).toBe("/purchases?deleted=1");
    expect(stayOnList("/units", { pathname: "/units", search: "?q=a" })).toBe("/units?q=a");
  });

  it("keeps characters of a search safe", () => {
    expect(
      stayOnList("/units?saved=updated", { pathname: "/units", search: "?q=a%26b%3Dc+d" }),
    ).toBe("/units?q=a%26b%3Dc+d&saved=updated");
  });
});
