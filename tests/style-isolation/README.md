# Style isolation tests

These tests check that the component and the application hosting it don't affect each other's styles, and that the component works as a user expects whatever its host.

The tests run in real browsers (Chromium, Firefox and WebKit, the engine behind Safari) using [Vitest Browser Mode](https://vitest.dev/guide/browser/), with Playwright as the browser driver. Real browsers are needed because only a browser computes the CSS cascade, CSS layers and shadow DOM styling.

## Running the tests

```sh
bun run test:isolation                                      # all browsers
bun run test:isolation --project chromium                   # one browser
bun run test:isolation tests/style-isolation/functionality.test.ts
```

The first time, install the browsers with `bunx playwright install chromium firefox webkit`.

The tests use the built library, i.e. what a host gets from the package, in which the component has its own copy of PrimeVue. `bun run test:isolation` builds it first. (If you run `bunx vitest run` yourself, run `bun run build:lib` first.)

To test the component's source instead, which is quicker when working on the component:

```sh
CELLDL_TEST_SOURCE=1 bun run test:isolation
```

The component's source uses the same PrimeVue modules as the test page, as it does in an application that is built with it (e.g. the app in `app/`). PrimeVue then writes the base styles of the component's PrimeVue components into the document's head, so the `element styles` and `head styles` checks (see below) are skipped.

## What is tested

Each test mounts the component in a **host**: an application that has its own CSS and, possibly, its own Vue plugins. The hosts are defined in `hosts/index.ts`.

| Host | Stands in for |
|---|---|
| `tailwind-primevue` | The reference host: the component's dev app and the CellDL Editor app (Tailwind with preflight, PrimeVue Aura) |
| `plain` | A host with no CSS |
| `element-plus` | OpenCOR's `test-control` app (Element Plus) |
| `vitepress` | A VitePress documentation page |
| `hostile` | Aggressive, global CSS |

The component is placed in one of two ways:
- **`document`:** in the host's document.
- **`shadow`:** inside a host's shadow root, the way OpenCOR does it. The host also handles event targets for its shadow root as OpenCOR does (`hosts/shadow-host-compat.ts`).

Every test runs in both the light and the dark theme.

### `component-to-parent.test.ts`

This file checks that the component doesn't affect its host. A snapshot of the host is taken before and after the component is mounted, and the two must be identical. Each snapshot is split into checks:

| Check | What is compared |
|---|---|
| `element styles` | The computed styles of the host's own elements: buttons, SVGs, `.hidden`, `.active`, `.error`, PrimeVue elements, tippy elements, and so on |
| `custom properties` | The CSS variables on those elements |
| `html attributes` | The classes and inline style of `<html>` |
| `head styles` | PrimeVue's `<style>` elements in the document's `<head>` |
| `host app` | The plugins, directives and components installed in the host's Vue app |

### `parent-to-component.test.ts`

This file checks that the host doesn't affect the component. Screenshots of the component in several states must match the reference screenshots:
- `diagram`: a diagram is open;
- `tooltip`: a toolbar tooltip is shown;
- `context-menu`: the context menu is open;
- `style-panel` and `properties-panel`: those panels are open;
- `dropdown`: a dropdown in the Properties panel is open.

### `functionality.test.ts`

This file checks that the component still works as a user expects. It covers:
- the status bar;
- tooltips;
- the context menu;
- delete, undo and redo;
- adding a component from the toolbar, by clicking or by dragging;
- the Style panel;
- closing a file;
- overlays (the context menu, a dropdown) staying open when clicked on;
- the component keeping its diagram when its host detaches or moves it (as OpenCOR does), and being removed when it is unmounted.

## Reference screenshots

The component must look the same in every host. So its screenshots in each host and placement are compared with its screenshots in the reference host, in the host's document.

The reference screenshots are not kept in the repository. Each test run (`bun run test:isolation`, see `scripts/test-isolation.sh`) first records them, in `__screenshots__/`, from the code that is being tested, and then runs the tests. This means that:

- the tests can be run on any platform (a browser renders text differently on each platform, so screenshots from one can't be used on another);
- the screenshots are never out of date when the component's look is changed on purpose; and
- the tests don't notice a change that affects the component in the same way in every host. They are about isolation, not about what the component should look like.

When a screenshot doesn't match, the actual image and a diff image are saved in `.vitest/attachments/`.

### Comparing with another version of the component

To check that a change doesn't affect what the component looks like (as was done when the component was first rendered in its own shadow root), use reference screenshots that are recorded from the version to compare with, e.g. `main`:

1. Check out that version in a separate worktree, and copy this directory and `vitest.config.ts` into it (and `package.json` and `bun.lock`, if that version doesn't have these tests' dependencies).
2. In the worktree, record the reference screenshots, from that version's source, with `CELLDL_TEST_SOURCE=1 bunx vitest run --update tests/style-isolation/parent-to-component.test.ts -t "tailwind-primevue.*document"`.
3. Copy the worktree's `tests/style-isolation/__screenshots__/` to this directory.
4. Run the tests with `CELLDL_TEST_KEEP_REFERENCES=1 bun run test:isolation`, so that those screenshots are used.

## Known leaks

`known-leaks.ts` lists leaks that are known but not yet fixed. Their tests are expected to fail (`test.fails`). When a fix makes such a test pass, Vitest reports it as a failure, so that the leak gets removed from the list. That way, every fix shows up as a change in `known-leaks.ts`.

The list is empty at present: the component renders in its own shadow root, with its own Vue app (see `src/editorElement.ts`).

## Known bug (not about styling)

Redoing the deletion of a component that has connections throws `NotFoundGraphError` in the bond graph plugin (`src/plugins/bondgraph/domainGraph.ts`). This also happens on `main`. The redo itself works, so `vitest.config.ts` ignores that one error. Any other unhandled error still fails the test run.
