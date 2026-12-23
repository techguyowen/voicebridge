import { describe, expect, it } from "vitest";
import { applyVocabulary, parseVocabulary } from "../textPostProcessor";

describe("parseVocabulary", () => {
  it("returns empty collections for empty or whitespace input", () => {
    expect(parseVocabulary("")).toEqual({ replacements: [], hotwords: [] });
    expect(parseVocabulary(" , \n , ")).toEqual({ replacements: [], hotwords: [] });
  });

  it("splits comma and newline entries into replacements and hotwords", () => {
    const vocab = parseVocabulary(
      "pie tha goras -> Pythagoras, c plus plus => C++\nMr. Smith, , -> missing, empty -> "
    );
    expect(vocab).toEqual({
      replacements: [
        { from: "pie tha goras", to: "Pythagoras" },
        { from: "c plus plus", to: "C++" },
      ],
      hotwords: ["Mr. Smith"],
    });
  });
});

describe("applyVocabulary", () => {
  it("returns input unchanged for empty text or empty vocabulary", () => {
    expect(applyVocabulary("", "Pythagoras")).toBe("");
    expect(applyVocabulary("hello world", "")).toBe("hello world");
    expect(applyVocabulary("hello world", "   ,  ")).toBe("hello world");
  });

  it("applies phonetic replacements with -> and => case-insensitively and longest first", () => {
    const vocab = "pie -> Pie, pie tha goras -> Pythagoras, see sharp => C#";
    expect(applyVocabulary("PIE THA GORAS and Pie and SEE SHARP", vocab)).toBe(
      "Pythagoras and Pie and C#"
    );
  });

  it("normalizes hotword canonical casing", () => {
    const vocab = "Pythagoras, McDonald's, WiFi";
    expect(applyVocabulary("we studied pythagoras with wifi at mcdonald's", vocab)).toBe(
      "we studied Pythagoras with WiFi at McDonald's"
    );
  });

  it("safely escapes regex metacharacters and avoids re-replacing longer matches", () => {
    const vocab = "c++ -> C++, c -> Sea, mr. smith, a.b? -> AB";
    expect(applyVocabulary("learn c++ with mr. smith and a.b? and c", vocab)).toBe(
      "learn C++ with mr. smith and AB and Sea"
    );
    expect(applyVocabulary("ask Mr. smith about c++", "mr. smith -> Mr. Smith, c++ -> C++")).toBe(
      "ask Mr. Smith about C++"
    );
    expect(applyVocabulary("aXb? is not a.b?", "a.b? -> AB")).toBe("aXb? is not AB");
  });

  it("respects word boundaries when boundary chars are alphanumeric or underscore", () => {
    const vocab = "cat -> feline, Ann, c++ -> C++";
    expect(applyVocabulary("scatter cat cat_nap ann anna ac++ c++", vocab)).toBe(
      "scatter feline cat_nap Ann anna ac++ C++"
    );
  });

  it("preserves literal dollar signs in replacement strings", () => {
    expect(applyVocabulary("bucks", "bucks -> $100")).toBe("$100");
    expect(applyVocabulary("ref", "ref -> $&")).toBe("$&");
  });
});
