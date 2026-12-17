// Reused after the first import: a dynamic import resolves the module again on every call.
let flacParser;
export const flacParserLoader = {
    parserType: 'flac',
    extensions: ['.flac'],
    mimeTypes: ['audio/flac'],
    async load() {
        flacParser ??= (await import('./FlacParser.js')).FlacParser;
        return flacParser;
    }
};
