// Reused after the first import: a dynamic import resolves the module again on every call.
let amrParser;
export const amrParserLoader = {
    parserType: 'amr',
    extensions: ['.amr', '.awb'],
    mimeTypes: ['audio/amr', 'audio/amr-wb'],
    async load() {
        amrParser ??= (await import('./AmrParser.js')).AmrParser;
        return amrParser;
    }
};
