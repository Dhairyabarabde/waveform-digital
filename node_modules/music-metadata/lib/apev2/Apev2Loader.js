// Reused after the first import: a dynamic import resolves the module again on every call.
let apeParser;
let apeTagParser;
export const apeParserLoader = {
    parserType: 'apev2',
    extensions: ['.ape'],
    mimeTypes: ['audio/ape', 'audio/monkeys-audio'],
    async load() {
        apeParser ??= (await import('./APEv2Parser.js')).APEv2Parser;
        return apeParser;
    }
};
export const apeTagLoader = {
    parserType: 'ape-tag',
    leadingHeader: true,
    extensions: [],
    mimeTypes: [],
    async load() {
        apeTagParser ??= (await import('./APEv2Parser.js')).APEv2TagParser;
        return apeTagParser;
    }
};
