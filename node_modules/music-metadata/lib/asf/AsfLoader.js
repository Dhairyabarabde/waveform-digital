// Reused after the first import: a dynamic import resolves the module again on every call.
let asfParser;
export const asfParserLoader = {
    parserType: 'asf',
    extensions: ['.asf', '.wma', '.wmv'],
    mimeTypes: ['audio/ms-wma', 'video/ms-wmv', 'audio/ms-asf', 'video/ms-asf', 'application/vnd.ms-asf'],
    async load() {
        asfParser ??= (await import('./AsfParser.js')).AsfParser;
        return asfParser;
    }
};
