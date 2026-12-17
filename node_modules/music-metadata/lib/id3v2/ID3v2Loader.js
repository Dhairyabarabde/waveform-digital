// Reused after the first import: a dynamic import resolves the module again on every call.
let id3v2Parser;
export const id3v2TagLoader = {
    parserType: 'id3v2',
    leadingHeader: true,
    extensions: [],
    mimeTypes: [],
    async load() {
        id3v2Parser ??= (await import('./ID3v2Parser.js')).ID3v2Parser;
        return id3v2Parser;
    }
};
export async function parseID3v2(metadata, tokenizer, options) {
    const Parser = await id3v2TagLoader.load();
    await new Parser(metadata, tokenizer, options).parse();
}
