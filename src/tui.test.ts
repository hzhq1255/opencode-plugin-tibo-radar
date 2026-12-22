import { expect, test } from "bun:test";

import { DISPLAY_POST_LIMIT, parseRadar, visiblePosts } from "./tui";

test("limits the sidebar timeline to the latest ten posts", () => {
  const items = Array.from({ length: 12 }, (_, index) => `
    <li class="reset-tibo-post" data-tibo-post-id="${index}" data-reset-relevance="none">
      <a href="https://example.com/${index}">
        <time datetime="2026-10-${14 - index}T00:00:00Z">10月${14 - index}日</time>
        <span class="reset-tibo-post-translation">消息 ${index}</span>
      </a>
    </li>`).join("");
  const data = parseRadar(`
    <section class="desktop-tibo-radar" id="reset-radar">
      <p>重置雷达，不是 Tibo 动态列表</p>
    </section>
    <section class="desktop-tibo-radar" id="tibo-updates"
      data-tibo-posts-updated-at="2026-11-08T20:47:58+00:00">
      ${items}
    </section>`);

  expect(DISPLAY_POST_LIMIT).toBe(10);
  expect(data.updatedAt).toBe("2026-11-08T20:47:58+00:00");
  expect(data.posts).toHaveLength(12);
  expect(visiblePosts(data.posts).map((post) => post.id)).toEqual(
    Array.from({ length: 10 }, (_, index) => String(index)),
  );
});

test("falls back to the desktop Tibo section that actually contains posts", () => {
  const data = parseRadar(`
    <section class="desktop-tibo-radar" id="reset-radar"></section>
    <section class="desktop-tibo-radar">
      <li class="reset-tibo-post" data-tibo-post-id="latest" data-reset-relevance="none">
        <a href="https://x.com/example/status/latest">
          <time datetime="2026-11-08T20:47:58Z">11月9日 04:47</time>
          <span class="reset-tibo-post-translation">最新消息</span>
        </a>
      </li>
    </section>`);

  expect(data.posts.map((post) => post.id)).toEqual(["latest"]);
});
