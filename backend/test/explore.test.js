import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchExploreItemDetail,
  importedSourceUrls,
  normalizeExploreDetailDescription,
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

test("normalizeExploreItem preserves explicit imported flag on local entries", () => {
  const item = normalizeExploreItem({
    baseUrl: "",
    importedUrls: new Set(),
    item: {
      id: "local-1",
      source: "tmp",
      name: "Local Card",
      sourceUrl: "file:///repo/source/characters/Local-Card__1234.png",
      thumbnailUrl: "/api/explore/image/library/tmp/local-1?variant=full",
      imageUrl: "/api/explore/image/library/tmp/local-1?variant=full",
      license: "local-review",
      imported: true
    }
  });

  assert.equal(item.imported, true);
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

test("normalizeExploreDetailDescription keeps legacy explore copy unchanged", () => {
  const input = `## 01

**种类：** 猫娘 / 人类系实验体
**定位：** 守卫型角色卡
**风格标签：** 原创、女性、高冷

### 描述与背景

01 是一名负责守卫塔区的实验体，对创造者绝对忠诚。

### 世界观设定

故事发生在一座持续夜雨的都市。`;

  assert.equal(
    normalizeExploreDetailDescription({
      name: "01",
      description: input,
      originalDescription: input,
      personality: "",
      scenario: "",
      tags: ["原创", "女性", "高冷"]
    }),
    input
  );
});

test("normalizeExploreDetailDescription condenses long full card text into legacy explore sections", () => {
  const rawDescription = `## Jane Doe

**Species:** Rat Thiren
**Occupation:** Criminal behavior specialist
**Body measurements:** 34-18-36
**Outfit:** Jane wears a cropped bomber jacket with black straps and armored boots.

### Description and Background

Jane Doe is a criminal behavior specialist serving as a consultant for the Criminal Investigation Special Response Team in New Eridu. Her career has been marked by expertise in disguise, infiltration, and investigative work. She possesses an uncanny ability to mimic others, altering her appearance and demeanor seamlessly, leaving others questioning what her true self entails.

As a Rat Thiren, Jane embraces her rare lineage with playful denial, sometimes jokingly claiming to be a cat. She is a night owl, thrives after dark, and hoards junk food and miscellaneous items. Her toolkit, disguised as a makeup pouch, contains essentials for covert operations.

Jane's true identity remains elusive; "Jane Doe" is an obvious alias, and no records of her real name exist. She trolls colleagues with harmless pranks, blurs the line between consultant and possible perpetrator, and values simple intimacy like shared breakfasts and sincere good nights.
`;

  const result = normalizeExploreDetailDescription({
    name: "Jane Doe",
    description: rawDescription,
    originalDescription: rawDescription,
    personality:
      "Jane is enigmatic, playful, teasing, and manipulative on the surface, but quietly longs for genuine trust and connection.",
    scenario:
      "She operates in New Eridu, moving through night streets, investigations, and undercover encounters where trust develops slowly.",
    tags: ["女性", "都市", "悬疑", "潜入"]
  });

  assert.match(result, /^## Jane Doe/m);
  assert.match(result, /\*\*种类：\*\* Rat Thiren/);
  assert.match(result, /\*\*定位：\*\* Criminal behavior specialist/);
  assert.match(result, /\*\*风格标签：\*\* 女性、都市、悬疑、潜入/);
  assert.match(result, /### 描述与背景/);
  assert.match(result, /criminal behavior specialist serving as a consultant/i);
  assert.doesNotMatch(result, /Body measurements/i);
  assert.doesNotMatch(result, /Outfit:/i);
  assert.match(result, /### 性格特征/);
  assert.match(result, /longs for genuine trust and connection/i);
  assert.match(result, /### 世界观设定/);
  assert.match(result, /New Eridu/i);
});
