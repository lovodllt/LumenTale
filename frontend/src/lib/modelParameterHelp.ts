export const modelParameterHelp = {
  temperature: "控制回复发散程度。越高越有随机性，越低越稳定保守。",
  topP: "控制采样范围。越低越集中在高概率词，越高越开放。",
  maxTokens: "控制单次回复允许生成的最大长度上限。",
  frequencyPenalty: "降低重复用词和重复表达的倾向。",
  presencePenalty: "鼓励引入新内容和新话题，减少原地打转。"
} as const;
