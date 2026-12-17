import { InvalidFileError } from './errors.js';
/**
 * Realm-independent Uint8Array check: `instanceof Uint8Array` fails for an array from another realm.
 * Accepts subclasses, such as a Node.js Buffer.
 */
export function isUint8Array(value) {
    return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
}
export class TokenizerSource {
    tokenizer;
    constructor(tokenizer) {
        this.tokenizer = tokenizer;
    }
    get size() {
        return this.tokenizer.fileInfo.size;
    }
    async read(offset, length, target) {
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0) {
            throw new InvalidFileError(`Invalid read range: offset=${offset}, length=${length}`);
        }
        if (offset + length > this.size) {
            throw new InvalidFileError(`Unexpected end of file: need ${length} byte(s) at offset ${offset}, but only ${this.size - offset} available`);
        }
        if (target !== undefined && target.length < length) {
            throw new RangeError(`Read target of ${target.length} byte(s) is smaller than the ${length} byte(s) to read`);
        }
        if (length === 0) {
            return target === undefined ? new Uint8Array(0) : target.subarray(0, 0);
        }
        const result = target === undefined ? new Uint8Array(length) : target.subarray(0, length);
        // Tokenizers complete the requested range or reach EOF, independent of transport fragmentation.
        const bytesRead = await this.tokenizer.readBuffer(result, {
            position: offset,
            length,
            mayBeLess: true
        });
        if (bytesRead !== length) {
            throw new InvalidFileError(`Unexpected end of file while reading at offset ${offset + bytesRead}`);
        }
        return result;
    }
    async close() {
        await this.tokenizer.close();
    }
}
