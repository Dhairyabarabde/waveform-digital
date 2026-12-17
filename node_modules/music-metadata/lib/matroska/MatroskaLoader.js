// Reused after the first import: a dynamic import resolves the module again on every call.
let matroskaParser;
export const matroskaParserLoader = {
    parserType: 'matroska',
    extensions: ['.mka', '.mkv', '.mk3d', '.mks', '.webm'],
    mimeTypes: ['audio/matroska', 'video/matroska', 'audio/webm', 'video/webm'],
    async load() {
        matroskaParser ??= (await import('./MatroskaParser.js')).MatroskaParser;
        return matroskaParser;
    }
};
