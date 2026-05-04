import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchExploreItemDetail,
  importedSourceUrls,
  normalizeExploreItem,
  normalizeExploreSearchPayload,
  searchExploreItems
} from "../src/explore.js";

test("normalizeExploreSearchPayload hides adult items by default", () => {
  const result = normalizeExploreSearchPayload({
    baseUrl: "https://archive.example",
    payload: {
      results: [
        { id: "safe", source: "chub", name: "Safe Card", tags: ["adventure"] },
        { id: "adult", source: "chub", name: "Adult Card", tags: ["spicy"] }
      ]
    }
  });

  assert.deepEqual(result.items.map((item) => item.id), ["safe"]);
});

test("normalizeExploreItem marks imported entries by source URL", () => {
  const importedUrls = new Set(["https://archive.example/api/character/chub/42"]);
  const item = normalizeExploreItem({
    baseUrl: "https://archive.example",
    importedUrls,
    item: {
      id: "42",
      source: "chub",
      name: "Ada",
      image_hash: "abc123"
    }
  });

  assert.equal(item.imported, true);
  assert.equal(item.thumbnailUrl, "/api/explore/image/remote/abc123?variant=thumb");
});

test("importedSourceUrls includes character and worldbook source URLs", () => {
  const urls = importedSourceUrls({
    characters: [{ source: { url: "https://archive.example/api/character/chub/1" } }],
    worldbooks: [{ source: { url: "https://archive.example/api/character/generic/2" } }]
  });

  assert.equal(urls.has("https://archive.example/api/character/chub/1"), true);
  assert.equal(urls.has("https://archive.example/api/character/generic/2"), true);
});

test("searchExploreItems calls compatible Char Archive search endpoint", async () => {
  let requestedUrl = "";
  const fetchImpl = async (url) => {
    requestedUrl = url;
    return new Response(JSON.stringify({
      results: [{ id: "7", source: "char_tavern", name: "Explorer" }],
      page: 2,
      per_page: 12,
      pages: 3
    }), { headers: { "content-type": "application/json" } });
  };

  const result = await searchExploreItems({
    baseUrl: "https://archive.example/",
    query: "gate",
    source: "char_tavern",
    page: 2,
    perPage: 12,
    includeAdult: false,
    fetchImpl
  });

  assert.equal(requestedUrl, "https://archive.example/api/search?q=gate&source=char_tavern&page=1&per_page=200");
  assert.equal(result.items[0].name, "Explorer");
  assert.equal(result.page, 1);
});

test("searchExploreItems lists built-in GitHub repo entries without a query", async () => {
  const fetchImpl = async (url) => {
    assert.match(String(url), /api\.github\.com\/repos\/teknium1\/character-cards\/git\/trees/);
    return new Response(JSON.stringify({
      tree: [
        { path: "programming team/drstellaturing-llmexpert.json", type: "blob" },
        { path: "README.md", type: "blob" }
      ]
    }), { headers: { "content-type": "application/json" } });
  };

  const result = await searchExploreItems({
    baseUrl: "",
    query: "",
    source: "github-teknium",
    page: 1,
    perPage: 24,
    fetchImpl
  });

  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].name, "drstellaturing llmexpert");
  assert.equal(result.items[0].source, "github-teknium");
});

test("searchExploreItems keeps multiple built-in items from the same category", async () => {
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        tree: [
          { path: "Character Cards/ZZZ/Burnice/Burnice A.json", type: "blob" },
          { path: "Character Cards/ZZZ/Burnice/Burnice B.json", type: "blob" }
        ]
      }),
      { headers: { "content-type": "application/json" } }
    );

  const result = await searchExploreItems({
    baseUrl: "",
    query: "",
    source: "github-st-presets",
    page: 1,
    perPage: 24,
    fetchImpl
  });

  assert.equal(result.items.length, 2);
});

test("searchExploreItems hydrates built-in descriptions from item detail", async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes("/git/trees/")) {
      return new Response(
        JSON.stringify({
          tree: [{ path: "programming team/drstellaturing-llmexpert.json", type: "blob" }]
        }),
        { headers: { "content-type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        name: "Dr. Stella Turing",
        description:
          "A methodical LLM researcher who mentors users through experiments, debugging, and evaluation design.",
        personality: "Methodical"
      }),
      { headers: { "content-type": "application/json" } }
    );
  };

  const result = await searchExploreItems({
    baseUrl: "",
    query: "",
    source: "github-teknium",
    page: 1,
    perPage: 24,
    fetchImpl
  });

  assert.match(result.items[0].description, /methodical LLM researcher/i);
});

test("searchExploreItems keeps built-in tags aligned with detail tags", async () => {
  const itemId = Buffer.from("programming team/drstellaturing-llmexpert", "utf8").toString("base64url");
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes("/git/trees/")) {
      return new Response(
        JSON.stringify({
          tree: [{ path: "programming team/drstellaturing-llmexpert.json", type: "blob" }]
        }),
        { headers: { "content-type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        name: "Dr. Stella Turing",
        description: "A female LLM researcher and engineer guiding users through lab experiments and evaluation quests.",
        personality: "Warm and methodical",
        world_scenario: "A sci-fi lab full of tests",
        first_mes: "Hello there."
      }),
      { headers: { "content-type": "application/json" } }
    );
  };

  const [searchResult, detail] = await Promise.all([
    searchExploreItems({
      baseUrl: "",
      query: "",
      source: "github-teknium",
      page: 1,
      perPage: 24,
      fetchImpl
    }),
    fetchExploreItemDetail({
      baseUrl: "",
      source: "github-teknium",
      id: itemId,
      fetchImpl
    })
  ]);

  assert.deepEqual(searchResult.items[0].tags, detail.item.tags);
});

test("fetchExploreItemDetail resolves GitHub JSON character cards", async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes("/git/trees/")) {
      return new Response(JSON.stringify({
        tree: [{ path: "programming team/drstellaturing-llmexpert.json", type: "blob" }]
      }), { headers: { "content-type": "application/json" } });
    }

    return new Response(JSON.stringify({
      name: "Dr. Stella Turing",
      description: "LLM researcher",
      personality: "Methodical",
      world_scenario: "A lab full of evals",
      first_mes: "Hello there."
    }), { headers: { "content-type": "application/json" } });
  };

  const detail = await fetchExploreItemDetail({
    baseUrl: "",
    source: "github-teknium",
    id: Buffer.from("programming team/drstellaturing-llmexpert", "utf8").toString("base64url"),
    fetchImpl
  });

  assert.equal(detail.item.name, "Dr. Stella Turing");
  assert.equal(detail.detail.firstMessage, "Hello there.");
  assert.equal(detail.detail.scenario, "A lab full of evals");
  assert.equal(detail.detail.description, "LLM researcher");
});
