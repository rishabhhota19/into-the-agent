# Into the Agent (the 3D site) — read the portfolio's CLAUDE.md first

This is the 3D descent at https://rishabh-hota.vercel.app/3d (deployed as https://into-the-agent.vercel.app, Vercel team
rishabh-099b, project `into-the-agent`; a push to `main` deploys).

Everything about the project, its owner, accounts, deploys, how to verify and the open problems is in the portfolio
repo: https://github.com/rishabhhota19/portfolio — `CLAUDE.md`, `docs/handoff/OPEN-PROBLEMS.md`.

- Clone this repo **next to** `portfolio/`: `tools/content.mjs` reads `../portfolio/content` (projects, papers, roles,
  services) and writes `src/content/site.json` before every dev run and build.
- `npm ci`, `npm run dev` (port 5177), `npm run build`, `npm test` (in Node: the scroll's behaviour, the loader's waits,
  the visit report and the project scenes, `tools/*-test.mts`). CI (`.github/workflows/ci.yml`) runs the typecheck, the test and the build on every push. Add `?tier=full`
  (any `tier`) to the URL in tests to skip the speed gate.
- The gate has no button: it measures (a warm pass, one sweep, a predicted rung) and opens by itself; a test waits for
  `#gate.is-off`. Measured 20 Nov 2026 on an M1 Pro: the descent begins ~6 s after navigation on the live site.
- Chambers: `src/world/chapters/` (Gantry = entry with the hero, a professional snapshot and the best work; Well = experience,
  Board = education, Vault = projects, Sight = research, Archive = writing, Dock = services, Timefold = contact). The
  Board has no cards: a chalkboard flies in at its door with his education written on it in chalk (one canvas, drawn
  once from the content), in the free place on screen that Experience measures from the page. Any other section is a
  `Hall` (one lit slab per item: achievements, soft skills) or a `Wall` (cards on a wall:
  skills, certificates). Order comes from `tools/content.mjs` `sections`; this site's own words are in `content/`
  (hero.json, dock.json).
- Moving: the descent always rests on a stop. One swipe, wheel push, key or touch swipe is one step, a glide to the next
  stop; a rail click or a link is a travel through everything between (`src/scroll/VirtualScroll.ts`). Slow wheel
  notches add up (the push fades, it is not reset at a pause); a window pauses the glide; under reduced motion steps
  and travels are cuts. Swipes are heard on the whole window, one finger at a time (a second finger cancels); a touch
  in a field or the chat is theirs, and one that starts on a link or a button is a tap unless it moves past the step,
  when it pages and its click is swallowed. A focused field keeps every key, a keyboard-focused button keeps Space
  only, a focused link keeps none; the wheel, the keys and a touch over a list that scrolls itself scroll the list.
- One phone breakpoint, `src/ui/breakpoint.ts`: the code asks `matchMedia(NARROW)`, style.css writes
  `@media (--narrow)` / `(--wide)` and `vite.config.ts` fills in the same query. WIDE is NARROW's exact complement
  (`not all and …`), so `(--wide)` stands alone in its @media with other conditions nested inside (the build stops
  otherwise). Layouts were checked at 320×568, 375×667, 768×1024, 844×390 and 1456×816.
- Every link inside the descent is an address `Experience.follow` understands: `#project:slug`, `#item:chamber/slug`
  (any item's window), `#skill:slug` (a skill and the projects, papers and roles whose `skills:` front matter lists
  it), `#go:chamber`, `#ask`. Skills come from the portfolio's `content/profile/skills.md`; a skill links to work only
  when an item lists it, so a new project should carry a `skills:` list.
- A written-site path becomes an address both in the content build and when Dumbledore moves the visitor
  (`src/main.ts` `navigate`, which first applies the chat's own SITE_PATH test): `/projects/<slug>` and
  `/publications#<slug>` (papers are anchors on the written site) open the item; an anchor naming a chamber
  (`/experience#education`, `#skills`, `#certifications`, `#achievements`, `#softskills`) lands in that chamber.
- An item from a list in the portfolio's profile files (education, achievements, soft skills) keeps its address when its
  title is reworded only if its line declares one, `<!-- id: best-team-award -->`; without it the address is the
  title's slug, and the content build lists those lines.
- His rule: inside the descent 60 fps and no frame over 50 ms, measured on the live site in real Chrome
  (`tools/perf.py <url>`: it waits for `#gate.is-off` and finds chambers by id). Nothing in a frame allocates;
  CSS animations move only transform and opacity.
- A project's window opens with a scene of its own, by slug (`src/windows/presets.ts`; anything unlisted gets the crystal).
  Each scene is built and drawn once behind the gate and kept. A renamed project needs its line there renamed.
- The visit (`src/analytics.ts`) is one object in sessionStorage, shared with the written pages and with Dumbledore's
  frame: read it from storage and save every change at once. Its pings and report go out only once the tab holds the
  site's visit token, which the written pages or Dumbledore's frame ask for: this page's script policy has no room for
  the bot check. So a visit that begins here and never opens Dumbledore is counted by Umami and Cloudflare only.
- A production build stops when it cannot read the portfolio's content, instead of publishing older words.
- Project pictures: `public/assets/projects/<slug>.(jpg|webp)` + `<slug>.credit.txt` for a licensed picture.
