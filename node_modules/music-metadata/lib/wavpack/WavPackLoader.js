// Reused after the first import: a dynamic import resolves the module again on every call.
let wavPackParser;
export const wavpackParserLoader = {
    parserType: 'wavpack',
    extensions: ['.wv', '.wvp'],
    mimeTypes: ['audio/wavpack'],
    async load() {
        wavPackParser ??= (await import('./WavPackParser.js')).WavPackParser;
        return wavPackParser;
    }
};
