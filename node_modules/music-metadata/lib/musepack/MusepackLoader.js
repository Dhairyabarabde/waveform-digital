// Reused after the first import: a dynamic import resolves the module again on every call.
let musepackParser;
export const musepackParserLoader = {
    parserType: 'musepack',
    extensions: ['.mpc'],
    mimeTypes: ['audio/musepack'],
    async load() {
        musepackParser ??= (await import('./MusepackParser.js')).MusepackParser;
        return musepackParser;
    }
};
