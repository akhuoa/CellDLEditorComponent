import path from 'node:path'

import { playwright } from '@vitest/browser-playwright'
import { defineConfig, mergeConfig } from 'vitest/config'

import { PRIMEVUE_COMPONENTS } from './scripts/primevue.css.plugin.ts'
import viteConfig from './vite.config.ts'

// The built library (`bun run build:lib`) is tested, i.e. what a host gets from the
// package, in which the editor has its own copy of PrimeVue. With `CELLDL_TEST_SOURCE=1`
// the library's source is tested instead. The editor then uses the same PrimeVue modules
// as the test page, as it does in an application that is built with its source, so
// PrimeVue's styles are not isolated (see src/editorElement.ts and the tests' README).

const testDist = !process.env.CELLDL_TEST_SOURCE

// Tests run in real browsers (Vitest Browser Mode, with Playwright as the browser
// provider), since only a browser computes the CSS cascade, layers, and shadow DOM
// styling. Chromium, Firefox, and WebKit (Safari) are all tested.

export default mergeConfig(viteConfig, defineConfig({
    base: '/',
    define: {
        // Whether the built library is tested (see above).
        __CELLDL_TEST_DIST__: JSON.stringify(testDist)
    },
    resolve: {
        alias: testDist
            ? [{ find: /^#root\/index$/, replacement: path.resolve(import.meta.dirname, 'dist/CellDLEditor.es.js') }]
            : []
    },
    optimizeDeps: {
        // Dependencies that are only found once a test runs. Without these, Vite would
        // optimise them, and reload the test, while it runs.
        include: [
            '@primeuix/themes/aura',
            'primevue/config',
            // The PrimeVue components that the editor uses
            ...PRIMEVUE_COMPONENTS.map((component) => `primevue/${component}`),
            'vue-tippy'
        ]
    },
    test: {
        include: ['tests/style-isolation/**/*.test.ts'],
        onUnhandledError(error) {
            // A known bug, which is also on `main` and isn't related to styling: redoing the
            // deletion of a component that has connections throws in the bond graph plugin
            // (`DomainGraph.deleteEdge()` in src/plugins/bondgraph/domainGraph.ts), although
            // the redo itself works. Any other unhandled error still fails the test run.
            if (error.name === 'NotFoundGraphError' && error.message.includes('Graph.dropEdge')) {
                return false
            }
        },
        testTimeout: 60000,
        // Run the test files one after the other. Otherwise, each file has its own page in
        // the same browser, and in Firefox a page's mouse leaves it (`mouseleave`, with no
        // related target) whenever another page's mouse moves, which hides tooltips.
        fileParallelism: false,
        browser: {
            enabled: true,
            headless: true,
            // Fail an action (e.g. a click) after 5s, rather than at the test's timeout
            provider: playwright({ actionTimeout: 5000 }),
            instances: [
                { browser: 'chromium' },
                { browser: 'firefox' },
                { browser: 'webkit' }
            ],
            viewport: { width: 1100, height: 1000 },
            screenshotFailures: false,
            expect: {
                toMatchScreenshot: {
                    comparatorName: 'pixelmatch',
                    comparatorOptions: {
                        // Allow for anti-aliasing differences only
                        threshold: 0.1,
                        allowedMismatchedPixelRatio: 0.001
                    }
                }
            }
        }
    }
}))
