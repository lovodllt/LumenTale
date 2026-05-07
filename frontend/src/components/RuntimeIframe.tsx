import { useEffect, useMemo, useRef } from "react";

type RuntimeIframeProps = {
  src?: string;
  className?: string;
  sandbox?: string;
  payload?: unknown;
  protocol: string;
  title: string;
  fallbackHtml?: string;
};

const defaultRenderShell = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      :root { color-scheme: dark; }
      body {
        margin: 0;
        font-family: Inter, system-ui, sans-serif;
        background: transparent;
        color: #e8f0ec;
      }
      .render-root {
        min-height: 100vh;
        padding: 0;
      }
    </style>
  </head>
  <body>
    <div id="render-root" class="render-root"></div>
    <script>
      const root = document.getElementById("render-root");
      window.addEventListener("message", (event) => {
        const data = event.data || {};
        if (data.protocol !== "render-block-v1") return;
        const payload = data.payload || {};
        root.innerHTML = payload.html || "";
        requestAnimationFrame(() => {
          const height = Math.max(
            document.documentElement.scrollHeight,
            document.body.scrollHeight,
            root.scrollHeight
          );
          parent.postMessage({ protocol: "render-block-v1:height", height }, "*");
        });
      });
    </script>
  </body>
</html>`;

export function RuntimeIframe({
  src,
  className,
  sandbox = "allow-scripts allow-same-origin",
  payload,
  protocol,
  title,
  fallbackHtml
}: RuntimeIframeProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const docSrc = useMemo(
    () => `data:text/html;charset=utf-8,${encodeURIComponent(fallbackHtml ?? defaultRenderShell)}`,
    [fallbackHtml]
  );

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const target = frame.contentWindow;
    if (!target) return;
    target.postMessage({ protocol, payload }, "*");
  }, [payload, protocol, src, docSrc]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const handleMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.protocol !== "render-block-v1:height") return;
      const height = Number(event.data?.height);
      if (!Number.isFinite(height) || height <= 0) return;
      frame.style.height = `${Math.max(220, Math.ceil(height))}px`;
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [src, docSrc]);

  return (
    <iframe
      ref={frameRef}
      className={className}
      title={title}
      sandbox={sandbox}
      src={src || docSrc}
      onLoad={() => {
        const target = frameRef.current?.contentWindow;
        if (!target) return;
        target.postMessage({ protocol, payload }, "*");
      }}
    />
  );
}
