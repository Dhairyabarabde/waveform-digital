// Reused after the first import: a dynamic import resolves the module again on every call.
let aiffParser;
export const aiffParserLoader = {
    parserType: 'aiff',
    extensions: ['.aif', '.aiff', '.aifc'],
    mimeTypes: ['audio/aiff', 'audio/aif', 'audio/aifc', 'application/aiff'],
    async load() {
        aiffParser ??= (await import('./AiffParser.js')).AIFFParser;
        return aiffParser;
    }
};
