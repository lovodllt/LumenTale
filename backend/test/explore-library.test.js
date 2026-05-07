import assert from "node:assert/strict";
import test from "node:test";
import {
  extractBackgroundSummary
} from "../src/explore.js";
import {
  renderExploreDescriptionSections
} from "../src/explore-library.js";

test("renderExploreDescriptionSections outputs fixed Chinese section order and skips empty sections", () => {
  const description = renderExploreDescriptionSections({
    name: "Cipher",
    species: "Amphorean",
    role: "幻影盗贼",
    sections: {
      core: "- 身份一\n- 身份二",
      body: "- 身高：165cm",
      appearance: "她有明显的猫科特征，穿着贴身黑色作战服。",
      personality: "她表面轻快狡黠，实则对信任极为谨慎。",
      background: "她出身于盗贼之城，后来成为行走各地的传奇窃贼。",
      hint: "适合偏冒险、试探与逐步建立信任的互动。"
    }
  });

  assert.match(description, /^## Cipher/m);
  assert.match(description, /\*\*种类：\*\* Amphorean/);
  assert.match(description, /\*\*定位：\*\* 幻影盗贼/);
  assert.ok(description.indexOf("### 核心身份") < description.indexOf("### 身体尺寸"));
  assert.ok(description.indexOf("### 身体尺寸") < description.indexOf("### 外貌描述"));
  assert.ok(description.indexOf("### 外貌描述") < description.indexOf("### 性格特征"));
  assert.ok(description.indexOf("### 性格特征") < description.indexOf("### 背景故事"));
  assert.ok(description.indexOf("### 背景故事") < description.indexOf("### 提示信息"));
  assert.doesNotMatch(description, /### 描述与背景|### 世界观设定|### 使用感受/);
});

test("rewritten description summary can be recalculated from Chinese output", () => {
  const description = renderExploreDescriptionSections({
    name: "01",
    species: "猫娘 / 人类系实验体",
    role: "守卫型实验体",
    sections: {
      background: "01 由创造者制造，长期负责警戒塔区，对创造者具有近乎绝对的忠诚与依附。",
      hint: "适合从戒备盘问逐步过渡到信任与依赖的互动节奏。"
    }
  });

  const summary = extractBackgroundSummary(description, 92);
  assert.match(summary, /01 由创造者制造/);
  assert.doesNotMatch(summary, /\{\{user\}\}/);
});
