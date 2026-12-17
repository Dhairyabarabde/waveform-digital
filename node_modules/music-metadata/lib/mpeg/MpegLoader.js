// Reused after the first import: a dynamic import resolves the module again on every call.
let mpegParser;
export const mpegParserLoader = {
    parserType: 'mpeg',
    extensions: ['.mp1', '.mp2', '.mp3', '.m2a', '.aac', '.aacp'],
    mimeTypes: ['audio/mpeg', 'audio/mp3', 'audio/aac', 'audio/aacs', 'audio/aacp'],
    async load() {
        mpegParser ??= (await import('./MpegParser.js')).MpegParser;
        return mpegParser;
    }
};
