// Reused after the first import: a dynamic import resolves the module again on every call.
let dsdiffParser;
export const dsdiffParserLoader = {
    parserType: 'dsdiff',
    extensions: ['.dff'],
    mimeTypes: ['audio/dsf', 'audio/dsd', 'audio/dff'],
    async load() {
        dsdiffParser ??= (await import('./DsdiffParser.js')).DsdiffParser;
        return dsdiffParser;
    }
};
