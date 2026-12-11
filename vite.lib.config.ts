import * as primeVueAutoImportResolver from '@primevue/auto-import-resolver'
import tailwindcssPlugin from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import url from 'node:url'
import vuePlugin from '@vitejs/plugin-vue'
import vitePlugin from 'unplugin-vue-components/vite'
import * as vite from 'vite'
import dts from 'vite-plugin-dts'

import { primeVueCssPlugin } from './scripts/primevue.css.plugin.ts'
import {
    EDITOR_COMPONENTS,
    emptyStylesheetPlugin,
    shadowCssPlugin,
    stripIconFontFacePlugin
} from './scripts/shadow.css.plugin.ts'

const _dirname = path.dirname(url.fileURLToPath(import.meta.url))

export default vite.defineConfig({
    define: {
        // The library bundles PrimeVue,
        // so the editor has its own copy of it (see src/editorElement.ts).
        __CELLDL_EDITOR_OWN_PRIMEVUE__: JSON.stringify(true)
    },
    build: {
        lib: {
            entry: './src/index.ts',
            fileName: (format: string) => `CellDLEditor.${format}.js`,
            formats: ['es'],
            name: 'CellDLEditor'
        },
        rollupOptions: {
            external: ['vue'],
            output: {
                dir: 'dist',
                exports: 'named',
                globals: {
                    vue: 'Vue'
                },
                assetFileNames: (assetInfo: { names: string[] }) => {
                    if (assetInfo.names.includes('editor.css')) {
                        return 'CellDLEditor.css'
                    }
                    return assetInfo.names[0] ?? 'default-name'
                }
            }
        },
        sourcemap: true,
        target: 'esnext'
    },
    optimizeDeps: {
        exclude: [
            '*.wasm',
            '*.whl'
        ]
    },
    resolve: {
        alias: {
            'node-fetch': 'isomorphic-fetch',
            '#editor': path.resolve(_dirname, 'src/CellDL'),
            '#root': path.resolve(_dirname, 'src')
        }
    },
    plugins: [
        dts({
            exclude: ['./app/**', './scripts/**', './tests/**', './vite.config.ts', './vite.lib.config.ts', './vitest.config.ts'],
            insertTypesEntry: true
        }),
        tailwindcssPlugin(),
        // The editor renders in a shadow root (see src/editorElement.ts)
        stripIconFontFacePlugin(),
        shadowCssPlugin(),
        primeVueCssPlugin(),
        vuePlugin({
            features: {
                customElement: EDITOR_COMPONENTS
            },
            script: {
                fs: {
                    fileExists: (file: string) => fs.existsSync(file),
                    readFile: (file: string) => fs.readFileSync(file, 'utf-8'),
                    realpath: (file: string) => fs.realpathSync(file)
                }
            }
        }),
        vitePlugin({
            resolvers: [primeVueAutoImportResolver.PrimeVueResolver()]
        }),
        emptyStylesheetPlugin('CellDLEditor.css')
    ]
})
