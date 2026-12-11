# Third-party stylesheets

The stylesheets in these directories are copies of the ones that some host fixtures use (see `../index.ts`). They are copied, rather than imported from their packages, so that the packages (and everything they depend on) don't have to be installed just to get a few CSS files.

| Directory | From | Version | Licence |
|---|---|---|---|
| `element-plus/` | `element-plus/dist/index.css` | 2.14.8 | MIT (see `element-plus/LICENSE`) |
| `vitepress/` | `vitepress/dist/client/theme-default/styles/` (`vars.css`, `base.css`, `utils.css`, `components/vp-doc.css`, `components/custom-block.css`) | 1.6.4 | MIT (see `vitepress/LICENSE`) |

The files are unchanged, and are neither linted nor formatted (see `biome.json`). To update them, copy them again from a newer version of their package.
