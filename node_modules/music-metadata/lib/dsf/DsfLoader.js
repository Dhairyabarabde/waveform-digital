// Reused after the first import: a dynamic import resolves the module again on every call.
let dsfParser;
export const dsfParserLoader = {
    parserType: 'dsf',
    extensions: ['.dsf'],
    mimeTypes: ['audio/dsf'],
    async load() {
        dsfParser ??= (await import('./DsfParser.js')).DsfParser;
        return dsfParser;
    }
};
