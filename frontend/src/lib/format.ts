export const formatTime = (value: string) =>
  new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));

export const initials = (name: string) => name.slice(0, 2).toUpperCase();
