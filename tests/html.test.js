import { describe, expect, it } from "@jest/globals";
import { encodeHTML } from "../src/common/html.js";

describe("Test html.js", () => {
  it("should test encodeHTML", () => {
    expect(encodeHTML(`<html>hello world<,.#4^&^@%!))`)).toBe(
      "&#60;html&#62;hello world&#60;,.#4^&#38;^@%!))",
    );
  });

  it("escapes quotes and angle brackets even when followed by '#'", () => {
    expect(encodeHTML(`"#'#<#>#`)).toBe("&#34;#&#39;#&#60;#&#62;#");
  });

  it("preserves well-formed numeric character references", () => {
    expect(encodeHTML("&#123; &#x1f; &#X1F;")).toBe("&#123; &#x1f; &#X1F;");
  });

  it("encodes ampersands that do not start a numeric reference", () => {
    expect(encodeHTML("&amp; &#abc &#12 x&y")).toBe(
      "&#38;amp; &#38;#abc &#38;#12 x&#38;y",
    );
  });
});
