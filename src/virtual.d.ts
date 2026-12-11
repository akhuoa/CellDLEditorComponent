declare module 'virtual:celldl-editor-primevue-css' {
    /** PrimeVue's CSS for the editor's shadow root */
    export const css: string
    /** The PrimeVue style modules that the CSS was generated from */
    export const styles: { css?: string }[]
}

/**
 * Whether the editor has its own copy of PrimeVue (the library, see vite.lib.config.ts),
 * or uses the same PrimeVue modules as the application it is built with (see vite.config.ts)
 */
declare const __CELLDL_EDITOR_OWN_PRIMEVUE__: boolean
